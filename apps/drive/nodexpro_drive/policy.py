"""Local Drive policy. Mirrors apps/api drive-catalog.pure — no business meaning beyond deny/cache."""

from __future__ import annotations

from pathlib import Path

DENIED = frozenset({"delete", "rename", "move", "create", "mkdir", "write", "upload", "edit"})
ALLOWED = frozenset({"open", "copy_out", "print", "attach", "email"})

MAX_BYTES = 512 * 1024 * 1024
MAX_FILES = 64
UNUSED_MS = 15 * 60 * 1000
PRODUCTION_API = "https://nodexpro.onrender.com/api/v1"
POLL_SECONDS = 45
DISABLED_POLL_SECONDS = 300


def is_denied(operation: str) -> bool:
    return operation in DENIED


def extra_relative_paths(existing: list[str], allowed: set[str]) -> list[str]:
    live = {item.replace("\\", "/").lower() for item in allowed}
    extra: list[str] = []
    for path in existing:
        key = path.replace("\\", "/").lower()
        if key not in live:
            extra.append(path)
    return extra


def pick_dehydrate(files: list[dict], now_ms: int) -> list[str]:
    eligible = sorted(
        (f for f in files if not f.get("open")),
        key=lambda f: int(f.get("last_used_at") or 0),
    )
    bytes_used = sum(int(f.get("byte_size") or 0) for f in files)
    count = len(files)
    victims: list[str] = []
    for item in eligible:
        stale = now_ms - int(item.get("last_used_at") or 0) >= UNUSED_MS
        if not stale and bytes_used <= MAX_BYTES and count <= MAX_FILES:
            break
        victims.append(str(item["document_id"]))
        bytes_used -= int(item.get("byte_size") or 0)
        count -= 1
    return victims


def classify_http_status(status: int) -> str:
    if status in (401, 403):
        return "revoked"
    if status == 429:
        return "backoff"
    if status == 0 or status >= 500:
        return "transient"
    if 200 <= status < 400:
        return "ok"
    return "error"


def should_wipe_local_state(reason: str) -> bool:
    return reason in {"revoked", "logout", "switch_user"}


def resolve_contained_path(root: Path, relative: str) -> Path | None:
    raw = str(relative or "").replace("\\", "/").strip()
    if not raw or raw.startswith("/") or ":" in raw.split("/", 1)[0]:
        return None
    parts = Path(raw).parts
    if any(part in {".", ".."} for part in parts):
        return None
    root_resolved = root.resolve()
    candidate = (root_resolved / raw).resolve()
    try:
        candidate.relative_to(root_resolved)
    except ValueError:
        return None
    return candidate
