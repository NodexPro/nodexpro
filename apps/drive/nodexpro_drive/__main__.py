from __future__ import annotations

import argparse
import sys

from . import service


def main() -> int:
    argv = sys.argv[1:]
    if not argv:
        from . import win_install

        win_install.install_this_executable()
        return service.run()

    parser = argparse.ArgumentParser(description="NodexPro Drive")
    parser.add_argument("command", choices=["login", "start", "stop", "uninstall", "install"])
    args = parser.parse_args(argv)
    if args.command == "install":
        from . import win_install

        win_install.install_this_executable()
        return service.run()
    if args.command == "login":
        from . import login_ui

        if not login_ui.prompt_login():
            return 1
        return 0
    if args.command == "start":
        return service.run()
    if args.command in ("stop", "uninstall"):
        service.wipe_local_drive("logout")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
