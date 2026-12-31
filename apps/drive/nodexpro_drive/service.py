"""NodexPro Drive service: catalog poll, CFAPI provider, revoke wipe, tray commands."""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

from . import api
from . import cfapi_runtime as cf
from . import login_ui as tray
from .policy import (
    DISABLED_POLL_SECONDS,
    POLL_SECONDS,
    extra_relative_paths,
    pick_dehydrate,
    resolve_contained_path,
    should_wipe_local_state,
)

INDEX_PATH = cf.POC_ROOT / "catalog-index.json"


def wipe_local_drive(reason: str = "revoked") -> None:
    cf.disconnect_sync_root()
    cf.unregister_sync_root()
    if should_wipe_local_state(reason):
        api.wipe_credentials()
    for folder in (cf.CLIENT_DIR, cf.SERVER_DIR, cf.POC_ROOT):
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)
    cf.log("Drive catalog and cache wiped after access loss")


def pause_sync_root() -> None:
    cf.disconnect_sync_root()
    cf.unregister_sync_root()
    for folder in (cf.CLIENT_DIR, cf.SERVER_DIR):
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)
    cf.log("Drive paused")


def load_index() -> dict:
    if not INDEX_PATH.is_file():
        return {"cursor": None, "items": []}
    try:
        return json.loads(INDEX_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"cursor": None, "items": []}


def save_index(cursor: str | None, items: list[dict]) -> None:
    INDEX_PATH.parent.mkdir(parents=True, exist_ok=True)
    INDEX_PATH.write_text(json.dumps({"cursor": cursor, "items": items}), encoding="utf-8")


def _item_path(item: dict) -> Path | None:
    rel = str(item.get("relative_path") or item.get("file_name") or item["document_id"])
    return resolve_contained_path(cf.CLIENT_DIR, rel)


def _replace_item(item: dict) -> None:
    path = _item_path(item)
    cache = cf.SERVER_DIR / str(item["document_id"])
    try:
        cache.unlink()
    except OSError:
        pass
    if path and path.exists():
        cf.ALLOW_DELETE.add(str(item["document_id"]))
        try:
            path.unlink()
        except OSError:
            pass
        finally:
            cf.ALLOW_DELETE.discard(str(item["document_id"]))
    cf.create_placeholders_from_catalog([item])


def _sweep_extras(items: list[dict]) -> None:
    allowed = {str(item.get("relative_path") or "").replace("\\", "/") for item in items if item.get("relative_path")}
    existing: list[str] = []
    for path in cf.CLIENT_DIR.rglob("*"):
        if path.is_file():
            existing.append(str(path.relative_to(cf.CLIENT_DIR)).replace("\\", "/"))
    for rel in extra_relative_paths(existing, allowed):
        victim = resolve_contained_path(cf.CLIENT_DIR, rel)
        if victim is None:
            continue
        cf.ALLOW_DELETE.add(rel)
        try:
            victim.unlink()
        except OSError:
            pass
        finally:
            cf.ALLOW_DELETE.discard(rel)


def _dehydrate_unused() -> None:
    open_ids = cf.open_document_ids()
    files = []
    for cache in cf.SERVER_DIR.glob("*"):
        if not cache.is_file():
            continue
        document_id = cache.name
        files.append(
            {
                "document_id": document_id,
                "byte_size": cache.stat().st_size,
                "last_used_at": int(cache.stat().st_mtime * 1000),
                "open": document_id in open_ids,
            }
        )
    index = load_index()
    by_id = {str(item["document_id"]): item for item in index.get("items") or []}
    now = int(time.time() * 1000)
    for victim in pick_dehydrate(files, now):
        if victim in open_ids:
            continue
        item = by_id.get(victim)
        if item:
            cf.dehydrate_document(victim, str(item.get("relative_path") or ""))
        try:
            (cf.SERVER_DIR / victim).unlink()
        except OSError:
            pass


def restore_existing_session() -> bool:
    stored = api.load_session()
    if not (stored.get("session") or {}).get("refresh_token"):
        return False
    try:
        if not api.restore_tokens():
            return False
        api.bind_organization(api.session_org_id())
        return True
    except api.DriveAccessRevoked:
        wipe_local_drive("revoked")
        return False
    except api.DriveTransientError:
        return True
    except Exception:
        return False


def _prompt_login() -> bool:
    return tray.prompt_login()


def _apply_catalog(org_id: str, items: list[dict], cursor: str | None, since: str | None) -> tuple[list[dict], str | None]:
    payload = api.catalog(org_id, since)
    catalog = payload.get("catalog") or {}
    if since is None:
        items = list(catalog.get("changed") or [])
        cf.create_placeholders_from_catalog(items)
        return items, catalog.get("cursor")
    live_ids = set(catalog.get("current_ids") or [])
    by_id = {str(item["document_id"]): item for item in items}
    for change in catalog.get("changed") or []:
        prev = by_id.get(str(change["document_id"]))
        if not prev:
            cf.create_placeholders_from_catalog([change])
        elif prev.get("version_id") != change.get("version_id") or prev.get("relative_path") != change.get("relative_path"):
            _replace_item(change)
        by_id[str(change["document_id"])] = change
    for gone in [doc_id for doc_id in by_id if doc_id not in live_ids]:
        old = by_id.pop(gone)
        path = _item_path(old)
        cf.ALLOW_DELETE.add(gone)
        try:
            if path and path.exists():
                path.unlink()
        except OSError:
            pass
        finally:
            cf.ALLOW_DELETE.discard(gone)
        try:
            (cf.SERVER_DIR / gone).unlink()
        except OSError:
            pass
    next_items = list(by_id.values())
    _sweep_extras(next_items)
    _dehydrate_unused()
    return next_items, catalog.get("cursor") or cursor


def _sleep(seconds: float, connected: bool) -> str | None:
    end = time.time() + seconds
    while time.time() < end:
        cmd = tray.poll_command(timeout=0.5)
        if cmd:
            return cmd
        remaining = end - time.time()
        if remaining <= 0:
            break
    return None


def _handle_command(cmd: str) -> str:
    if cmd == "logout":
        api.logout_remote()
        wipe_local_drive("logout")
        tray.set_status("", "offline", api.current_locale() == "he")
        return "idle"
    if cmd == "switch":
        api.logout_remote()
        wipe_local_drive("switch_user")
        if _prompt_login():
            return "connect"
        tray.set_status("", "offline", False)
        return "idle"
    if cmd == "login":
        if _prompt_login():
            return "connect"
        return "idle"
    return "live" if connected_state() else "idle"


def connected_state() -> bool:
    return bool(api.session_org_id())


def run() -> int:
    tray.start()
    time.sleep(0.4)
    if restore_existing_session():
        tray.set_status(api.current_user_label(), "online", api.current_locale() == "he")
        mode = "connect"
    else:
        tray.set_status("", "offline", False)
        mode = "idle"
        if not _prompt_login():
            mode = "idle"
        else:
            mode = "connect"

    items: list[dict] = []
    cursor = None
    org_id = None
    try:
        while True:
            if mode == "idle":
                tray.set_status("", "offline", False)
                cmd = _sleep(30, False)
                if cmd:
                    mode = _handle_command(cmd)
                continue
            if mode == "connect":
                org_id = api.session_org_id()
                if not org_id:
                    mode = "idle"
                    continue
                cf.SERVER_DIR.mkdir(parents=True, exist_ok=True)
                cf.CLIENT_DIR.mkdir(parents=True, exist_ok=True)
                cf.register_sync_root()
                index = load_index()
                items = list(index.get("items") or [])
                cursor = index.get("cursor")
                try:
                    items, cursor = _apply_catalog(org_id, items, cursor, None)
                    save_index(cursor, items)
                    cf.connect_sync_root()
                    tray.set_status(api.current_user_label(), "online", api.current_locale() == "he")
                    cf.log("NodexPro Drive is live")
                    mode = "live"
                except api.DriveAccessRevoked:
                    wipe_local_drive("revoked")
                    tray.set_status("", "offline", False)
                    mode = "idle"
                    _prompt_login()
                    mode = "connect" if api.session_org_id() else "idle"
                except api.DriveTemporarilyDisabled:
                    pause_sync_root()
                    tray.set_status(api.current_user_label(), "inactive", api.current_locale() == "he")
                    mode = "disabled"
                except api.DriveTransientError:
                    tray.set_status(api.current_user_label(), "offline", api.current_locale() == "he")
                    cmd = _sleep(15, False)
                    if cmd:
                        mode = _handle_command(cmd)
                    continue
                continue
            if mode == "disabled":
                cmd = _sleep(DISABLED_POLL_SECONDS, False)
                if cmd:
                    mode = _handle_command(cmd)
                    continue
                mode = "connect"
                continue
            cmd = _sleep(POLL_SECONDS, True)
            if cmd:
                next_mode = _handle_command(cmd)
                if next_mode != "live":
                    mode = next_mode
                continue
            try:
                items, cursor = _apply_catalog(org_id or "", items, cursor, cursor)
                save_index(cursor, items)
                tray.set_status(api.current_user_label(), "online", api.current_locale() == "he")
            except api.DriveAccessRevoked:
                wipe_local_drive("revoked")
                tray.set_status("", "offline", False)
                mode = "idle"
                _prompt_login()
                mode = "connect" if api.session_org_id() else "idle"
            except api.DriveTemporarilyDisabled:
                pause_sync_root()
                tray.set_status(api.current_user_label(), "inactive", api.current_locale() == "he")
                mode = "disabled"
            except api.DriveTransientError:
                cf.log("Drive waiting for network")
                continue
    except KeyboardInterrupt:
        cf.log("Stopping")
    finally:
        cf.disconnect_sync_root()
    return 0
