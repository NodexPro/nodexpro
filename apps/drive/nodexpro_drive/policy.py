"""Local Drive policy. Mirrors apps/api drive-catalog.pure — no business meaning beyond deny/cache."""

DENIED = frozenset({"delete", "rename", "move", "create", "mkdir", "write", "upload", "edit"})
ALLOWED = frozenset({"open", "copy_out", "print", "attach", "email"})

MAX_BYTES = 512 * 1024 * 1024
MAX_FILES = 64
UNUSED_MS = 15 * 60 * 1000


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
