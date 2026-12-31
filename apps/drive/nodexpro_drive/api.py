"""NodexPro HTTPS client. No database and no storage credentials on the PC."""

from __future__ import annotations

import ctypes
import json
import threading
import urllib.error
import urllib.parse
import urllib.request
from ctypes import wintypes

from .policy import PRODUCTION_API, classify_http_status

_CRED_TARGET = "NodexPro/Drive/session"
_CRED_TYPE_GENERIC = 1
_CRED_PERSIST_LOCAL_MACHINE = 2
_CRED_NOT_FOUND = 1168


class _CREDENTIAL(ctypes.Structure):
    _fields_ = [
        ("Flags", wintypes.DWORD),
        ("Type", wintypes.DWORD),
        ("TargetName", wintypes.LPWSTR),
        ("Comment", wintypes.LPWSTR),
        ("LastWritten", wintypes.FILETIME),
        ("CredentialBlobSize", wintypes.DWORD),
        ("CredentialBlob", ctypes.POINTER(ctypes.c_byte)),
        ("Persist", wintypes.DWORD),
        ("AttributeCount", wintypes.DWORD),
        ("Attributes", ctypes.c_void_p),
        ("TargetAlias", wintypes.LPWSTR),
        ("UserName", wintypes.LPWSTR),
    ]


def _advapi32():
    dll = ctypes.WinDLL("advapi32", use_last_error=True)
    dll.CredWriteW.argtypes = [ctypes.POINTER(_CREDENTIAL), wintypes.DWORD]
    dll.CredWriteW.restype = wintypes.BOOL
    dll.CredReadW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.POINTER(_CREDENTIAL)),
    ]
    dll.CredReadW.restype = wintypes.BOOL
    dll.CredFree.argtypes = [ctypes.c_void_p]
    dll.CredFree.restype = None
    dll.CredDeleteW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD]
    dll.CredDeleteW.restype = wintypes.BOOL
    return dll


def save_session(payload: dict) -> None:
    blob = json.dumps(payload).encode("utf-8")
    buf = (ctypes.c_byte * len(blob)).from_buffer_copy(blob)
    cred = _CREDENTIAL()
    cred.Type = _CRED_TYPE_GENERIC
    cred.TargetName = _CRED_TARGET
    cred.CredentialBlobSize = len(blob)
    cred.CredentialBlob = ctypes.cast(buf, ctypes.POINTER(ctypes.c_byte))
    cred.Persist = _CRED_PERSIST_LOCAL_MACHINE
    cred.UserName = str((payload.get("user") or {}).get("email") or "NodexPro Drive")
    if not _advapi32().CredWriteW(ctypes.byref(cred), 0):
        raise OSError("Could not store Drive credentials")


def load_session() -> dict:
    ptr = ctypes.POINTER(_CREDENTIAL)()
    dll = _advapi32()
    if not dll.CredReadW(_CRED_TARGET, _CRED_TYPE_GENERIC, 0, ctypes.byref(ptr)):
        return {}
    try:
        cred = ptr.contents
        raw = ctypes.string_at(cred.CredentialBlob, cred.CredentialBlobSize)
        return json.loads(raw.decode("utf-8"))
    except (OSError, json.JSONDecodeError, UnicodeError, ValueError):
        return {}
    finally:
        dll.CredFree(ptr)


def clear_session() -> None:
    _advapi32().CredDeleteW(_CRED_TARGET, _CRED_TYPE_GENERIC, 0)

DEFAULT_API = PRODUCTION_API


class DriveAccessRevoked(RuntimeError):
    pass


class DriveTemporarilyDisabled(RuntimeError):
    pass


class DriveTransientError(RuntimeError):
    pass


_REFRESH_LOCK = threading.Lock()


def _error_code(raw: bytes) -> str:
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError):
        return ""
    return str(payload.get("code") or "")


def _request(method: str, url: str, headers: dict[str, str], body: bytes | None = None, timeout: int = 60) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, res.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read() if exc.fp else b""
    except urllib.error.URLError as exc:
        raise DriveTransientError(str(exc.reason) if getattr(exc, "reason", None) else "network") from exc


def _headers(token: str | None, org_id: str | None = None) -> dict[str, str]:
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if org_id:
        headers["X-Organization-Id"] = org_id
    return headers


def _stored() -> dict:
    return load_session()


def api_base() -> str:
    return str(_stored().get("api_base") or DEFAULT_API).rstrip("/")


def _token() -> str:
    return str((_stored().get("session") or {}).get("access_token") or "")


def session_org_id() -> str | None:
    value = _stored().get("organization_id")
    return str(value) if value else None


def current_user_label() -> str:
    user = _stored().get("user") or {}
    return str(user.get("email") or user.get("fullName") or "")


def current_locale() -> str:
    user = _stored().get("user") or {}
    lang = str(user.get("uiLanguage") or user.get("ui_language") or "")
    return "he" if lang.lower().startswith("he") else "en"


def persist_session(payload: dict) -> None:
    save_session(payload)


def wipe_credentials() -> None:
    clear_session()


def login(email: str, password: str, api_host: str = DEFAULT_API) -> dict:
    host = (api_host or DEFAULT_API).rstrip("/")
    status, raw = _request(
        "POST",
        f"{host}/auth/login",
        _headers(None),
        json.dumps({"email": email, "password": password}).encode("utf-8"),
        timeout=30,
    )
    kind = classify_http_status(status)
    if kind == "transient":
        raise DriveTransientError(f"login status {status}")
    if status >= 400:
        raise RuntimeError("Sign-in failed")
    body = json.loads(raw.decode("utf-8"))
    session = body.get("session") or {}
    challenge = body.get("login_challenge") or {}
    if challenge.get("required"):
        raise RuntimeError("Finish MFA in NodexPro, then open Drive again.")
    if not session.get("access_token") or not session.get("refresh_token"):
        raise RuntimeError("login did not return a session")
    user = body.get("user") or {}
    persist_session({"api_base": host, "session": session, "user": user})
    return body


def restore_tokens() -> bool:
    stored = _stored()
    refresh = str((stored.get("session") or {}).get("refresh_token") or "")
    host = str(stored.get("api_base") or DEFAULT_API).rstrip("/")
    if not refresh:
        return False
    with _REFRESH_LOCK:
        latest = _stored()
        if str((latest.get("session") or {}).get("refresh_token") or "") != refresh:
            return bool((latest.get("session") or {}).get("access_token"))
        status, raw = _request(
            "POST",
            f"{host}/auth/commands/restore_session",
            _headers(None),
            json.dumps({"refresh_token": refresh}).encode("utf-8"),
            timeout=30,
        )
        kind = classify_http_status(status)
        if kind == "ok":
            body = json.loads(raw.decode("utf-8"))
            access = body.get("access_token")
            next_refresh = body.get("refresh_token")
            if not access or not next_refresh:
                return False
            latest["session"] = {"access_token": access, "refresh_token": next_refresh}
            persist_session(latest)
            return True
        if kind == "revoked":
            return False
        raise DriveTransientError(f"restore status {status}")


def logout_remote() -> None:
    token = _token()
    host = api_base()
    if not token:
        return
    try:
        _request("POST", f"{host}/auth/logout", _headers(token), timeout=15)
    except DriveTransientError:
        pass


def _authed(method: str, url: str, headers: dict[str, str], timeout: int = 60) -> tuple[int, bytes]:
    status, raw = _request(method, url, headers, timeout=timeout)
    kind = classify_http_status(status)
    if kind != "revoked":
        return status, raw
    if not restore_tokens():
        raise DriveAccessRevoked(f"session status {status}")
    headers["Authorization"] = f"Bearer {_token()}"
    status, raw = _request(method, url, headers, timeout=timeout)
    if classify_http_status(status) == "revoked":
        raise DriveAccessRevoked(f"session status {status}")
    return status, raw


def fetch_me(org_id: str | None = None) -> dict:
    token = _token()
    if not token:
        raise DriveAccessRevoked("not signed in")
    status, raw = _authed("GET", f"{api_base()}/auth/me", _headers(token, org_id))
    kind = classify_http_status(status)
    if kind == "transient":
        raise DriveTransientError(f"session status {status}")
    if status >= 400:
        raise RuntimeError(f"session status {status}")
    body = json.loads(raw.decode("utf-8"))
    stored = _stored()
    user = body.get("user") or stored.get("user") or {}
    stored["user"] = user
    persist_session(stored)
    return body


def bind_organization(organization_id: str | None = None) -> str:
    me = fetch_me(organization_id)
    orgs = me.get("organizations") or []
    active = organization_id or me.get("activeOrganizationId")
    if not active and len(orgs) == 1:
        active = orgs[0].get("id")
    if not active:
        raise RuntimeError("Select an office in NodexPro, then open Drive.")
    stored = _stored()
    stored["organization_id"] = str(active)
    persist_session(stored)
    scoped = fetch_me(str(active))
    perms = scoped.get("permissions") or []
    if "documents:read" not in perms:
        raise DriveAccessRevoked("documents:read required")
    return str(active)


def catalog(org_id: str, since: str | None = None) -> dict:
    token = _token()
    if not token:
        raise DriveAccessRevoked("not signed in")
    query = urllib.parse.urlencode({"since": since} if since else {})
    url = f"{api_base()}/organizations/{org_id}/aggregates/drive" + (f"?{query}" if query else "")
    status, raw = _authed("GET", url, _headers(token, org_id))
    if status == 503 and _error_code(raw) == "DRIVE_DISABLED":
        raise DriveTemporarilyDisabled("DRIVE_DISABLED")
    kind = classify_http_status(status)
    if kind == "transient":
        raise DriveTransientError(f"catalog status {status}")
    if status >= 400:
        raise RuntimeError(f"catalog status {status}")
    return json.loads(raw.decode("utf-8"))


def document_bytes(org_id: str, document_id: str) -> bytes:
    token = _token()
    if not token:
        raise DriveAccessRevoked("not signed in")
    url = f"{api_base()}/organizations/{org_id}/drive/documents/{document_id}/content"
    headers = _headers(token, org_id)
    headers["Accept"] = "application/octet-stream"
    status, raw = _authed("GET", url, headers, timeout=120)
    if status == 503 and _error_code(raw) == "DRIVE_DISABLED":
        raise DriveTemporarilyDisabled("DRIVE_DISABLED")
    kind = classify_http_status(status)
    if kind == "transient":
        raise DriveTransientError(f"content status {status}")
    if status >= 400:
        raise RuntimeError(f"content status {status}")
    return raw
