"""NodexPro HTTPS client. No database and no storage credentials on the PC."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_API = os.environ.get("NODEXPRO_API_URL", "https://nodexpro.onrender.com/api/v1").rstrip("/")
SESSION_PATH = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "NodexPro" / "Drive" / "session.json"


class DriveAccessRevoked(RuntimeError):
    pass


def load_session() -> dict:
    if not SESSION_PATH.is_file():
        return {}
    return json.loads(SESSION_PATH.read_text(encoding="utf-8"))


def save_session(payload: dict) -> None:
    SESSION_PATH.parent.mkdir(parents=True, exist_ok=True)
    SESSION_PATH.write_text(json.dumps(payload), encoding="utf-8")
    try:
        os.chmod(SESSION_PATH, 0o600)
    except OSError:
        pass


def clear_session() -> None:
    try:
        SESSION_PATH.unlink()
    except OSError:
        pass


def login(email: str, password: str, api_base: str = DEFAULT_API) -> dict:
    req = urllib.request.Request(
        f"{api_base}/auth/login",
        data=json.dumps({"email": email, "password": password}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        body = json.loads(res.read().decode("utf-8"))
    session = body.get("session") or {}
    challenge = body.get("login_challenge") or {}
    if challenge.get("required"):
        raise RuntimeError("Finish MFA in NodexPro, then open Drive again.")
    if not session.get("access_token"):
        raise RuntimeError("login did not return a session")
    save_session({"api_base": api_base, "session": session, "user": body.get("user")})
    return body


def _headers(token: str, org_id: str | None = None) -> dict[str, str]:
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    }
    if org_id:
        headers["X-Organization-Id"] = org_id
    return headers


def _request(method: str, url: str, headers: dict[str, str], timeout: int = 60) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, res.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read() if exc.fp else b""


def _token_and_base() -> tuple[str, str]:
    stored = load_session()
    token = ((stored.get("session") or {}).get("access_token")) or ""
    api_base = stored.get("api_base") or DEFAULT_API
    if not token:
        raise DriveAccessRevoked("not signed in")
    return token, api_base


def fetch_me(org_id: str | None = None) -> dict:
    token, api_base = _token_and_base()
    status, raw = _request("GET", f"{api_base}/auth/me", _headers(token, org_id))
    if status in (401, 403):
        raise DriveAccessRevoked(f"session status {status}")
    if status >= 400:
        raise RuntimeError(f"session status {status}")
    return json.loads(raw.decode("utf-8"))


def bind_organization(organization_id: str | None = None) -> str:
    me = fetch_me(organization_id)
    orgs = me.get("organizations") or []
    active = organization_id or me.get("activeOrganizationId")
    if not active and len(orgs) == 1:
        active = orgs[0].get("id")
    if not active:
        raise RuntimeError("Select an office in NodexPro, then open Drive.")
    set_organization_id(str(active))
    scoped = fetch_me(str(active))
    perms = scoped.get("permissions") or []
    if "documents:read" not in perms:
        raise DriveAccessRevoked("documents:read required")
    return str(active)


def catalog(org_id: str, since: str | None = None) -> dict:
    token, api_base = _token_and_base()
    query = urllib.parse.urlencode({"since": since} if since else {})
    url = f"{api_base}/organizations/{org_id}/aggregates/drive" + (f"?{query}" if query else "")
    status, raw = _request("GET", url, _headers(token, org_id))
    if status in (401, 403):
        raise DriveAccessRevoked(f"catalog status {status}")
    if status >= 400:
        raise RuntimeError(f"catalog status {status}")
    return json.loads(raw.decode("utf-8"))


def document_bytes(org_id: str, document_id: str) -> bytes:
    token, api_base = _token_and_base()
    url = f"{api_base}/organizations/{org_id}/drive/documents/{document_id}/content"
    headers = _headers(token, org_id)
    headers["Accept"] = "application/octet-stream"
    status, raw = _request("GET", url, headers, timeout=120)
    if status in (401, 403):
        raise DriveAccessRevoked(f"content status {status}")
    if status >= 400:
        raise RuntimeError(f"content status {status}")
    return raw


def session_org_id() -> str | None:
    stored = load_session()
    return stored.get("organization_id")


def set_organization_id(org_id: str) -> None:
    stored = load_session()
    stored["organization_id"] = org_id
    save_session(stored)
