from __future__ import annotations

import argparse
import sys

from . import service


def main() -> int:
    parser = argparse.ArgumentParser(description="NodexPro Drive")
    parser.add_argument("command", choices=["login", "start", "stop", "uninstall"])
    args = parser.parse_args()
    if args.command == "login":
        from . import login_ui

        if not login_ui.prompt_login():
            return 1
        print("Signed in. Drive will start with Windows.")
        return 0
    if args.command == "start":
        return service.run()
    if args.command in ("stop", "uninstall"):
        service.wipe_local_drive("logout")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
