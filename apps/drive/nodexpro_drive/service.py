"""NodexPro Drive service: catalog poll, CFAPI provider, revoke wipe."""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

from . import api
from . import cfapi_runtime as cf
from .policy import extra_relative_paths, pick_dehydrate

POLL_SECONDS = 30
INDEX_PATH = cf.POC_ROOT / "catalog-index.json"


def wipe_local_drive() -> None:
    cf.disconnect_sync_root()
    cf.unregister_sync_root()
    api.clear_session()
    for folder in (cf.CLIENT_DIR, cf.SERVER_DIR, cf.POC_ROOT):
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)
    cf.log("Drive catalog and cache wiped after access loss")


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


def _item_path(item: dict) -> Path:
    rel = str(item.get("relative_path") or item.get("file_name") or item["document_id"])
    return cf.CLIENT_DIR / rel


def _replace_item(item: dict) -> None:
    path = _item_path(item)
    cache = cf.SERVER_DIR / str(item["document_id"])
    try:
        cache.unlink()
    except OSError:
        pass
    if path.exists():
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
        victim = cf.CLIENT_DIR / rel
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


def run() -> int:
    org_id = api.session_org_id()
    if not org_id:
        cf.log("Sign in first")
        return 1
    cf.SERVER_DIR.mkdir(parents=True, exist_ok=True)
    cf.CLIENT_DIR.mkdir(parents=True, exist_ok=True)
    cf.register_sync_root()
    index = load_index()
    items = list(index.get("items") or [])
    cursor = index.get("cursor")
    try:
        payload = api.catalog(org_id, None)
        catalog = payload.get("catalog") or {}
        items = list(catalog.get("changed") or [])
        cursor = catalog.get("cursor")
        cf.create_placeholders_from_catalog(items)
        save_index(cursor, items)
        cf.connect_sync_root()
        cf.log("NodexPro Drive is live")
        while True:
            time.sleep(POLL_SECONDS)
            try:
                payload = api.catalog(org_id, cursor)
            except api.DriveAccessRevoked:
                wipe_local_drive()
                return 2
            catalog = payload.get("catalog") or {}
            live_ids = set(catalog.get("current_ids") or [])
            by_id = {str(item["document_id"]): item for item in items}
            for change in catalog.get("changed") or []:
                prev = by_id.get(str(change["document_id"]))
                if not prev:
                    cf.create_placeholders_from_catalog([change])
                elif prev.get("version_id") != change.get("version_id") or prev.get("relative_path") != change.get(
                    "relative_path"
                ):
                    _replace_item(change)
                by_id[str(change["document_id"])] = change
            for gone in [doc_id for doc_id in by_id if doc_id not in live_ids]:
                old = by_id.pop(gone)
                path = _item_path(old)
                cf.ALLOW_DELETE.add(gone)
                try:
                    if path.exists():
                        path.unlink()
                except OSError:
                    pass
                finally:
                    cf.ALLOW_DELETE.discard(gone)
                try:
                    (cf.SERVER_DIR / gone).unlink()
                except OSError:
                    pass
            items = list(by_id.values())
            cursor = catalog.get("cursor") or cursor
            save_index(cursor, items)
            _sweep_extras(items)
            _dehydrate_unused()
    except KeyboardInterrupt:
        cf.log("Stopping")
    finally:
        cf.disconnect_sync_root()
    return 0
