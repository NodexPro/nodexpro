from __future__ import annotations

import argparse
import getpass
import sys

from . import api
from . import service


def _ensure_session(email: str | None, organization_id: str | None, api_base: str) -> bool:
    if api.session_org_id() and api.load_session().get("session"):
        try:
            api.bind_organization(organization_id or api.session_org_id())
            return True
        except api.DriveAccessRevoked:
            api.clear_session()
        except Exception:
            pass
    if email:
        password = getpass.getpass("Password: ")
        api.login(email, password, api_base)
        api.bind_organization(organization_id)
        return True
    from . import login_ui

    if login_ui.prompt_login(api_base, organization_id):
        return True
    if sys.stdin.isatty():
        typed = input("Email: ").strip()
        password = getpass.getpass("Password: ")
        api.login(typed, password, api_base)
        api.bind_organization(organization_id)
        return True
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="NodexPro Drive")
    parser.add_argument("command", choices=["login", "start", "stop", "uninstall"])
    parser.add_argument("--email")
    parser.add_argument("--organization-id")
    parser.add_argument("--api", default=api.DEFAULT_API)
    args = parser.parse_args()
    if args.command == "login":
        if not _ensure_session(args.email, args.organization_id, args.api):
            return 1
        print("Signed in. Drive will start with Windows.")
        return 0
    if args.command == "start":
        if not _ensure_session(args.email, args.organization_id, args.api):
            return 1
        return service.run()
    if args.command in ("stop", "uninstall"):
        service.wipe_local_drive()
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
