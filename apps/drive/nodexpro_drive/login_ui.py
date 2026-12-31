"""Sign-in window and tray: current user, connection, Sign in / Switch user / Sign out."""

from __future__ import annotations

import ctypes
import queue
import threading
from ctypes import wintypes

from . import api
from .policy import PRODUCTION_API

ID_LOGIN = 1001
ID_SWITCH = 1002
ID_LOGOUT = 1003
NIM_ADD = 0
NIM_MODIFY = 1
NIM_DELETE = 2
NIF_MESSAGE = 1
NIF_ICON = 2
NIF_TIP = 4
WM_USER = 0x0400
WM_TRAY = WM_USER + 40
WM_RBUTTONUP = 0x0205
WM_LBUTTONUP = 0x0202
WM_DESTROY = 0x0002
IDI_APPLICATION = 32512
WS_OVERLAPPED = 0
MF_STRING = 0
MF_GRAYED = 1
TPM_RIGHTBUTTON = 0x0002
TPM_RETURNCMD = 0x0100

COMMANDS: queue.Queue[str] = queue.Queue()


def prompt_login(organization_id: str | None = None) -> bool:
    try:
        import tkinter as tk
        from tkinter import messagebox
    except ImportError:
        return False

    result = {"ok": False}
    root = tk.Tk()
    root.title("NodexPro Drive")
    root.resizable(False, False)
    pad = {"padx": 10, "pady": 4}

    tk.Label(root, text="NodexPro Drive", font=("Arial", 12, "bold")).grid(row=0, column=0, columnspan=2, **pad)
    tk.Label(root, text="Email / דוא״ל", font=("Arial", 10)).grid(row=1, column=0, sticky="e", **pad)
    email_var = tk.StringVar()
    tk.Entry(root, textvariable=email_var, width=36, font=("Arial", 10)).grid(row=1, column=1, **pad)

    tk.Label(root, text="Password / סיסמה", font=("Arial", 10)).grid(row=2, column=0, sticky="e", **pad)
    password_var = tk.StringVar()
    tk.Entry(root, textvariable=password_var, width=36, show="*", font=("Arial", 10)).grid(row=2, column=1, **pad)

    def submit() -> None:
        try:
            api.login(email_var.get().strip(), password_var.get(), PRODUCTION_API)
            api.bind_organization(organization_id)
            result["ok"] = True
            root.destroy()
        except Exception as exc:
            messagebox.showerror("NodexPro Drive", str(exc))

    tk.Button(root, text="Sign in / כניסה", command=submit, font=("Arial", 10, "bold")).grid(
        row=3, column=0, columnspan=2, pady=10
    )
    root.mainloop()
    return bool(result["ok"])


class NOTIFYICONDATA(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("hWnd", wintypes.HWND),
        ("uID", wintypes.UINT),
        ("uFlags", wintypes.UINT),
        ("uCallbackMessage", wintypes.UINT),
        ("hIcon", wintypes.HANDLE),
        ("szTip", wintypes.WCHAR * 128),
    ]


class POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class WNDCLASS(ctypes.Structure):
    _fields_ = [
        ("style", wintypes.UINT),
        ("lpfnWndProc", ctypes.c_void_p),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", wintypes.HINSTANCE),
        ("hIcon", wintypes.HANDLE),
        ("hCursor", wintypes.HANDLE),
        ("hbrBackground", wintypes.HANDLE),
        ("lpszMenuName", wintypes.LPCWSTR),
        ("lpszClassName", wintypes.LPCWSTR),
    ]


WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

_state = {"user": "", "status": "offline", "he": False, "hwnd": None}
_user32 = ctypes.WinDLL("user32", use_last_error=True)
_shell32 = ctypes.WinDLL("shell32", use_last_error=True)
_kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
_wndproc_ref = None


def _labels() -> dict[str, str]:
    if _state["he"]:
        return {
            "login": "כניסה",
            "switch": "החלפת משתמש",
            "logout": "יציאה",
            "offline": "לא מחובר",
            "online": "מחובר",
            "inactive": "לא פעיל",
        }
    return {
        "login": "Sign in",
        "switch": "Switch user",
        "logout": "Sign out",
        "offline": "Offline",
        "online": "Connected",
        "inactive": "Inactive",
    }


def _tip() -> str:
    labels = _labels()
    status = labels.get(_state["status"], _state["status"])
    user = _state["user"] or labels["offline"]
    return f"NodexPro Drive\n{user}\n{status}"[:127]


def _popup(hwnd) -> None:
    labels = _labels()
    menu = _user32.CreatePopupMenu()
    signed = bool(_state["user"]) and _state["status"] in {"online", "inactive"}
    _user32.AppendMenuW(menu, MF_GRAYED, 0, _tip().replace("\n", " — "))
    if signed:
        _user32.AppendMenuW(menu, MF_STRING, ID_SWITCH, labels["switch"])
        _user32.AppendMenuW(menu, MF_STRING, ID_LOGOUT, labels["logout"])
    else:
        _user32.AppendMenuW(menu, MF_STRING, ID_LOGIN, labels["login"])
    pt = POINT()
    _user32.GetCursorPos(ctypes.byref(pt))
    _user32.SetForegroundWindow(hwnd)
    cmd = _user32.TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD, pt.x, pt.y, 0, hwnd, None)
    _user32.DestroyMenu(menu)
    if cmd == ID_LOGIN:
        COMMANDS.put("login")
    elif cmd == ID_SWITCH:
        COMMANDS.put("switch")
    elif cmd == ID_LOGOUT:
        COMMANDS.put("logout")


def _wndproc(hwnd, msg, wparam, lparam):
    if msg == WM_TRAY and lparam in (WM_RBUTTONUP, WM_LBUTTONUP):
        _popup(hwnd)
        return 0
    if msg == WM_DESTROY:
        _user32.PostQuitMessage(0)
        return 0
    return _user32.DefWindowProcW(hwnd, msg, wparam, lparam)


def set_status(user: str, status: str, he: bool = False) -> None:
    _state["user"] = user
    _state["status"] = status
    _state["he"] = he
    hwnd = _state.get("hwnd")
    if not hwnd:
        return
    data = NOTIFYICONDATA()
    data.cbSize = ctypes.sizeof(NOTIFYICONDATA)
    data.hWnd = hwnd
    data.uID = 1
    data.uFlags = NIF_TIP
    data.szTip = _tip()
    _shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(data))


def start() -> None:
    def loop() -> None:
        global _wndproc_ref
        _wndproc_ref = WNDPROC(_wndproc)
        wc = WNDCLASS()
        wc.lpfnWndProc = ctypes.cast(_wndproc_ref, ctypes.c_void_p)
        wc.hInstance = _kernel32.GetModuleHandleW(None)
        wc.lpszClassName = "NodexProDriveTray"
        atom = _user32.RegisterClassW(ctypes.byref(wc))
        hwnd = _user32.CreateWindowExW(0, atom, "NodexPro Drive", WS_OVERLAPPED, 0, 0, 0, 0, None, None, wc.hInstance, None)
        _state["hwnd"] = hwnd
        icon = _user32.LoadIconW(None, ctypes.c_void_p(IDI_APPLICATION))
        data = NOTIFYICONDATA()
        data.cbSize = ctypes.sizeof(NOTIFYICONDATA)
        data.hWnd = hwnd
        data.uID = 1
        data.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP
        data.uCallbackMessage = WM_TRAY
        data.hIcon = icon
        data.szTip = _tip()
        _shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(data))
        msg = wintypes.MSG()
        while _user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
            _user32.TranslateMessage(ctypes.byref(msg))
            _user32.DispatchMessageW(ctypes.byref(msg))
        _shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(data))

    threading.Thread(target=loop, name="nodexpro-drive-tray", daemon=True).start()


def poll_command(timeout: float = 0.0) -> str | None:
    try:
        return COMMANDS.get(timeout=timeout)
    except queue.Empty:
        return None
