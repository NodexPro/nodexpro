"""Per-user Windows install: copy the app into LocalAppData and register autostart.

No admin, no Defender changes, no Python on the accountant PC.
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_NAME = "NodexProDrive"
EXE_NAME = "NodexProDrive.exe"


def install_dir() -> Path:
    local = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    return Path(local) / "NodexPro" / "Drive" / "app"


def installed_exe() -> Path:
    return install_dir() / EXE_NAME


def is_frozen() -> bool:
    return bool(getattr(sys, "frozen", False))


def current_executable() -> Path:
    if is_frozen():
        return Path(sys.executable).resolve()
    return Path(sys.argv[0]).resolve()


def _set_autostart(exe: Path) -> None:
    import winreg

    key = winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY)
    try:
        winreg.SetValueEx(key, RUN_NAME, 0, winreg.REG_SZ, f'"{exe}" start')
    finally:
        winreg.CloseKey(key)


def install_this_executable() -> Path:
    dest_dir = install_dir()
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / EXE_NAME
    src = current_executable()
    if is_frozen() and src.resolve() != dest.resolve():
        shutil.copy2(src, dest)
    _set_autostart(dest if dest.exists() else src)
    uninstall_src = src.parent / "uninstall.ps1"
    if uninstall_src.is_file():
        shutil.copy2(uninstall_src, dest_dir / "uninstall.ps1")
    return dest if dest.exists() else src
