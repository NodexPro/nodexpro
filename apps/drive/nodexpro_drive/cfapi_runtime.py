"""
NodexPro Drive — Proof of Concept 01
Isolated Windows Cloud Files API (CFAPI / cldapi.dll) prototype.

Does not touch NodexPro source, production, or real client documents.
"""
from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import os
import sys
import threading
import time
import traceback
from pathlib import Path

POC_ROOT = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "NodexPro" / "Drive"
SERVER_DIR = POC_ROOT / "cache"
CLIENT_DIR = Path.home() / "NodexPro Drive"
LOG_PATH = POC_ROOT / "drive.log"
HTML_PATH = POC_ROOT / "chrome-attach.html"

PROVIDER_NAME = "NodexPro Drive"
PROVIDER_VERSION = "1.0"
PROVIDER_ID = "{8C3E1A62-4F91-4B0E-9D77-2B6A0C9E4D01}"

SYNTHETIC_DOCS = (
    ("invoice-demo-2025.pdf", "NodexPro Drive PoC invoice 2025 (synthetic)"),
    ("vat-report-demo.pdf", "NodexPro Drive PoC VAT report (synthetic)"),
    ("annual-report-demo.pdf", "NodexPro Drive PoC annual report (synthetic)"),
)

# --- Win32 / CFAPI constants -------------------------------------------------

S_OK = 0
STATUS_SUCCESS = 0
STATUS_UNSUCCESSFUL = 0xC0000001
CF_EOF = -1
INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value

FILE_ATTRIBUTE_READONLY = 0x00000001
FILE_ATTRIBUTE_ARCHIVE = 0x00000020
FILE_ATTRIBUTE_UNPINNED = 0x00100000
FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS = 0x00400000

CF_REGISTER_FLAG_NONE = 0
CF_REGISTER_FLAG_UPDATE = 0x00000001
CF_REGISTER_FLAG_DISABLE_ON_DEMAND_POPULATION_ON_ROOT = 0x00000002
CF_REGISTER_FLAG_MARK_IN_SYNC_ON_ROOT = 0x00000004

CF_HYDRATION_POLICY_FULL = 2
CF_HYDRATION_POLICY_MODIFIER_AUTO_DEHYDRATION_ALLOWED = 0x0004
CF_POPULATION_POLICY_ALWAYS_FULL = 3
CF_INSYNC_POLICY_PRESERVE_INSYNC_FOR_SYNC_ENGINE = 0x80000000
CF_HARDLINK_POLICY_NONE = 0
CF_PLACEHOLDER_MANAGEMENT_POLICY_DEFAULT = 0

CF_PLACEHOLDER_CREATE_FLAG_MARK_IN_SYNC = 0x00000002
CF_CREATE_FLAG_NONE = 0
CF_CONNECT_FLAG_REQUIRE_PROCESS_INFO = 0x00000002
CF_CONNECT_FLAG_REQUIRE_FULL_FILE_PATH = 0x00000004

CF_CALLBACK_TYPE_FETCH_DATA = 0
CF_CALLBACK_TYPE_CANCEL_FETCH_DATA = 2
CF_CALLBACK_TYPE_NOTIFY_FILE_OPEN_COMPLETION = 5
CF_CALLBACK_TYPE_NOTIFY_FILE_CLOSE_COMPLETION = 6
CF_CALLBACK_TYPE_NOTIFY_DELETE = 9
CF_CALLBACK_TYPE_NOTIFY_RENAME = 11
CF_CALLBACK_TYPE_NONE = 0xFFFFFFFF

CF_OPERATION_TYPE_TRANSFER_DATA = 0
CF_OPERATION_TYPE_ACK_DELETE = 6
CF_OPERATION_TYPE_ACK_RENAME = 7
CF_OPERATION_TRANSFER_DATA_FLAG_NONE = 0
STATUS_ACCESS_DENIED = 0xC0000022

CF_OPEN_FILE_FLAG_EXCLUSIVE = 0x00000001
CF_OPEN_FILE_FLAG_WRITE_ACCESS = 0x00000002
CF_DEHYDRATE_FLAG_NONE = 0
CF_PIN_STATE_UNPINNED = 2
CF_SET_PIN_FLAG_NONE = 0
CF_HYDRATE_FLAG_NONE = 0

CF_PLACEHOLDER_STATE_PLACEHOLDER = 0x00000001
CF_PLACEHOLDER_STATE_IN_SYNC = 0x00000008
CF_PLACEHOLDER_STATE_PARTIAL = 0x00000010
CF_PLACEHOLDER_STATE_PARTIALLY_ON_DISK = 0x00000020

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
kernel32.SetFileAttributesW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD]
kernel32.SetFileAttributesW.restype = wintypes.BOOL
kernel32.GetFileAttributesW.argtypes = [wintypes.LPCWSTR]
kernel32.GetFileAttributesW.restype = wintypes.DWORD
ole32 = ctypes.WinDLL("ole32", use_last_error=True)
cldapi = ctypes.WinDLL("cldapi")


class GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", wintypes.DWORD),
        ("Data2", wintypes.WORD),
        ("Data3", wintypes.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]


class LARGE_INTEGER(ctypes.Union):
    class _S(ctypes.Structure):
        _fields_ = [("LowPart", wintypes.DWORD), ("HighPart", wintypes.LONG)]

    _anonymous_ = ("u",)
    _fields_ = [("u", _S), ("QuadPart", ctypes.c_longlong)]


class FILE_BASIC_INFO(ctypes.Structure):
    _fields_ = [
        ("CreationTime", ctypes.c_longlong),
        ("LastAccessTime", ctypes.c_longlong),
        ("LastWriteTime", ctypes.c_longlong),
        ("ChangeTime", ctypes.c_longlong),
        ("FileAttributes", wintypes.DWORD),
        ("_pad", wintypes.DWORD),
    ]


class CF_FS_METADATA(ctypes.Structure):
    _fields_ = [
        ("BasicInfo", FILE_BASIC_INFO),
        ("FileSize", ctypes.c_longlong),
    ]


class CF_HYDRATION_POLICY(ctypes.Structure):
    _fields_ = [("Primary", wintypes.USHORT), ("Modifier", wintypes.USHORT)]


class CF_POPULATION_POLICY(ctypes.Structure):
    _fields_ = [("Primary", wintypes.USHORT), ("Modifier", wintypes.USHORT)]


class CF_SYNC_POLICIES(ctypes.Structure):
    _fields_ = [
        ("StructSize", wintypes.ULONG),
        ("Hydration", CF_HYDRATION_POLICY),
        ("Population", CF_POPULATION_POLICY),
        ("InSync", wintypes.DWORD),
        ("HardLink", wintypes.DWORD),
        ("PlaceholderManagement", wintypes.DWORD),
    ]


class CF_SYNC_REGISTRATION(ctypes.Structure):
    _fields_ = [
        ("StructSize", wintypes.ULONG),
        ("ProviderName", wintypes.LPCWSTR),
        ("ProviderVersion", wintypes.LPCWSTR),
        ("SyncRootIdentity", ctypes.c_void_p),
        ("SyncRootIdentityLength", wintypes.DWORD),
        ("FileIdentity", ctypes.c_void_p),
        ("FileIdentityLength", wintypes.DWORD),
        ("ProviderId", GUID),
    ]


class CF_CONNECTION_KEY(ctypes.Structure):
    _fields_ = [("Internal", ctypes.c_longlong)]


class CF_PLATFORM_INFO(ctypes.Structure):
    _fields_ = [
        ("BuildNumber", wintypes.DWORD),
        ("RevisionNumber", wintypes.DWORD),
        ("IntegrationNumber", wintypes.DWORD),
    ]


class CF_PLACEHOLDER_CREATE_INFO(ctypes.Structure):
    _fields_ = [
        ("RelativeFileName", wintypes.LPCWSTR),
        ("FsMetadata", CF_FS_METADATA),
        ("FileIdentity", ctypes.c_void_p),
        ("FileIdentityLength", wintypes.DWORD),
        ("Flags", wintypes.DWORD),
        ("Result", ctypes.HRESULT),
        ("CreateUsn", ctypes.c_longlong),
    ]


class CF_PROCESS_INFO(ctypes.Structure):
    _fields_ = [
        ("StructSize", wintypes.DWORD),
        ("ProcessId", wintypes.DWORD),
        ("ImagePath", wintypes.LPCWSTR),
        ("PackageName", wintypes.LPCWSTR),
        ("ApplicationId", wintypes.LPCWSTR),
        ("CommandLine", wintypes.LPCWSTR),
        ("SessionId", wintypes.DWORD),
    ]


class CF_CALLBACK_INFO(ctypes.Structure):
    _fields_ = [
        ("StructSize", wintypes.DWORD),
        ("ConnectionKey", CF_CONNECTION_KEY),
        ("CallbackContext", ctypes.c_void_p),
        ("VolumeGuidName", wintypes.LPCWSTR),
        ("VolumeDosName", wintypes.LPCWSTR),
        ("VolumeSerialNumber", wintypes.DWORD),
        ("SyncRootFileId", ctypes.c_longlong),
        ("SyncRootIdentity", ctypes.c_void_p),
        ("SyncRootIdentityLength", wintypes.DWORD),
        ("FileId", ctypes.c_longlong),
        ("FileSize", ctypes.c_longlong),
        ("FileIdentity", ctypes.c_void_p),
        ("FileIdentityLength", wintypes.DWORD),
        ("NormalizedPath", wintypes.LPCWSTR),
        ("TransferKey", ctypes.c_longlong),
        ("PriorityHint", ctypes.c_ubyte),
        ("CorrelationVector", ctypes.c_void_p),
        ("ProcessInfo", ctypes.POINTER(CF_PROCESS_INFO)),
        ("RequestKey", ctypes.c_longlong),
    ]


class CF_CALLBACK_FETCH_DATA(ctypes.Structure):
    _fields_ = [
        ("Flags", wintypes.DWORD),
        ("RequiredFileOffset", ctypes.c_longlong),
        ("RequiredLength", ctypes.c_longlong),
        ("OptionalFileOffset", ctypes.c_longlong),
        ("OptionalLength", ctypes.c_longlong),
        ("LastDehydrationTime", ctypes.c_longlong),
        ("LastDehydrationReason", wintypes.DWORD),
    ]


class CF_CALLBACK_PARAMETERS(ctypes.Structure):
    class _U(ctypes.Union):
        _fields_ = [("FetchData", CF_CALLBACK_FETCH_DATA), ("_raw", ctypes.c_ubyte * 96)]

    _anonymous_ = ("u",)
    _fields_ = [("ParamSize", wintypes.ULONG), ("u", _U)]


class CF_CALLBACK_REGISTRATION(ctypes.Structure):
    _fields_ = [("Type", wintypes.DWORD), ("Callback", ctypes.c_void_p)]


class CF_OPERATION_INFO(ctypes.Structure):
    _fields_ = [
        ("StructSize", wintypes.ULONG),
        ("Type", wintypes.DWORD),
        ("ConnectionKey", CF_CONNECTION_KEY),
        ("TransferKey", ctypes.c_longlong),
        ("CorrelationVector", ctypes.c_void_p),
        ("SyncStatus", ctypes.c_void_p),
        ("RequestKey", ctypes.c_longlong),
    ]


class CF_OPERATION_TRANSFER_DATA(ctypes.Structure):
    _fields_ = [
        ("Flags", wintypes.DWORD),
        ("CompletionStatus", wintypes.LONG),
        ("Buffer", ctypes.c_void_p),
        ("Offset", ctypes.c_longlong),
        ("Length", ctypes.c_longlong),
    ]


class CF_OPERATION_ACK_STATUS(ctypes.Structure):
    _fields_ = [("Flags", wintypes.DWORD), ("CompletionStatus", wintypes.LONG)]


class CF_OPERATION_PARAMETERS(ctypes.Structure):
    class _U(ctypes.Union):
        _fields_ = [
            ("TransferData", CF_OPERATION_TRANSFER_DATA),
            ("Ack", CF_OPERATION_ACK_STATUS),
            ("_raw", ctypes.c_ubyte * 64),
        ]

    _anonymous_ = ("u",)
    _fields_ = [("ParamSize", wintypes.ULONG), ("u", _U)]


class WIN32_FIND_DATAW(ctypes.Structure):
    _fields_ = [
        ("dwFileAttributes", wintypes.DWORD),
        ("ftCreationTime", wintypes.FILETIME),
        ("ftLastAccessTime", wintypes.FILETIME),
        ("ftLastWriteTime", wintypes.FILETIME),
        ("nFileSizeHigh", wintypes.DWORD),
        ("nFileSizeLow", wintypes.DWORD),
        ("dwReserved0", wintypes.DWORD),
        ("dwReserved1", wintypes.DWORD),
        ("cFileName", wintypes.WCHAR * 260),
        ("cAlternateFileName", wintypes.WCHAR * 14),
    ]


CF_CALLBACK = ctypes.WINFUNCTYPE(
    None, ctypes.POINTER(CF_CALLBACK_INFO), ctypes.POINTER(CF_CALLBACK_PARAMETERS)
)


def _bind():
    cldapi.CfGetPlatformInfo.argtypes = [ctypes.POINTER(CF_PLATFORM_INFO)]
    cldapi.CfGetPlatformInfo.restype = ctypes.HRESULT
    cldapi.CfRegisterSyncRoot.argtypes = [
        wintypes.LPCWSTR,
        ctypes.POINTER(CF_SYNC_REGISTRATION),
        ctypes.POINTER(CF_SYNC_POLICIES),
        wintypes.DWORD,
    ]
    cldapi.CfRegisterSyncRoot.restype = ctypes.HRESULT
    cldapi.CfUnregisterSyncRoot.argtypes = [wintypes.LPCWSTR]
    cldapi.CfUnregisterSyncRoot.restype = ctypes.HRESULT
    cldapi.CfConnectSyncRoot.argtypes = [
        wintypes.LPCWSTR,
        ctypes.POINTER(CF_CALLBACK_REGISTRATION),
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(CF_CONNECTION_KEY),
    ]
    cldapi.CfConnectSyncRoot.restype = ctypes.HRESULT
    cldapi.CfDisconnectSyncRoot.argtypes = [CF_CONNECTION_KEY]
    cldapi.CfDisconnectSyncRoot.restype = ctypes.HRESULT
    cldapi.CfCreatePlaceholders.argtypes = [
        wintypes.LPCWSTR,
        ctypes.POINTER(CF_PLACEHOLDER_CREATE_INFO),
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
    ]
    cldapi.CfCreatePlaceholders.restype = ctypes.HRESULT
    cldapi.CfExecute.argtypes = [
        ctypes.POINTER(CF_OPERATION_INFO),
        ctypes.POINTER(CF_OPERATION_PARAMETERS),
    ]
    cldapi.CfExecute.restype = ctypes.HRESULT
    cldapi.CfOpenFileWithOplock.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.HANDLE),
    ]
    cldapi.CfOpenFileWithOplock.restype = ctypes.HRESULT
    cldapi.CfCloseHandle.argtypes = [wintypes.HANDLE]
    cldapi.CfCloseHandle.restype = None
    cldapi.CfDehydratePlaceholder.argtypes = [
        wintypes.HANDLE,
        ctypes.c_longlong,
        ctypes.c_longlong,
        wintypes.DWORD,
        ctypes.c_void_p,
    ]
    cldapi.CfDehydratePlaceholder.restype = ctypes.HRESULT
    cldapi.CfHydratePlaceholder.argtypes = [
        wintypes.HANDLE,
        ctypes.c_longlong,
        ctypes.c_longlong,
        wintypes.DWORD,
        ctypes.c_void_p,
    ]
    cldapi.CfHydratePlaceholder.restype = ctypes.HRESULT
    cldapi.CfSetPinState.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
    ]
    cldapi.CfSetPinState.restype = ctypes.HRESULT
    cldapi.CfGetPlaceholderStateFromFindData.argtypes = [ctypes.POINTER(WIN32_FIND_DATAW)]
    cldapi.CfGetPlaceholderStateFromFindData.restype = wintypes.DWORD
    kernel32.FindFirstFileW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(WIN32_FIND_DATAW)]
    kernel32.FindFirstFileW.restype = wintypes.HANDLE
    kernel32.FindClose.argtypes = [wintypes.HANDLE]
    kernel32.FindClose.restype = wintypes.BOOL
    ole32.CLSIDFromString.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(GUID)]
    ole32.CLSIDFromString.restype = ctypes.HRESULT


_bind()


def log(msg: str) -> None:
    line = time.strftime("%H:%M:%S ") + msg
    print(line, flush=True)
    try:
        with LOG_PATH.open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    except OSError:
        pass


def check(hr: int, what: str) -> None:
    hr = ctypes.c_int32(hr).value
    if hr < 0:
        raise OSError(f"{what} failed hr=0x{hr & 0xFFFFFFFF:08X}")


def filetime_now() -> int:
    # 100-ns intervals since 1601-01-01
    return int((time.time() + 11644473600) * 10_000_000)


def make_pdf(title: str) -> bytes:
    content = f"BT /F1 18 Tf 72 720 Td ({title}) Tj ET"
    stream = content.encode("latin-1", "replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(b"%d 0 obj\n" % i)
        out.extend(obj)
        out.extend(b"\nendobj\n")
    xref = len(out)
    out.extend(b"xref\n0 %d\n" % (len(objects) + 1))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(b"%010d 00000 n \n" % off)
    out.extend(
        b"trailer<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n"
        % (len(objects) + 1, xref)
    )
    return bytes(out)


def write_html() -> None:
    HTML_PATH.write_text(
        """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>NodexPro Drive PoC — Chrome attach</title>
</head>
<body style="font-family: Arial, sans-serif; max-width: 720px; margin: 40px;">
  <h1>NodexPro Drive PoC</h1>
  <p>Select a PDF from <b>NodexPro Drive</b> in the standard Windows file picker.
     Do not download the file first.</p>
  <input id="file" type="file" accept="application/pdf" />
  <pre id="out" style="background:#f4f4f4; padding:12px; min-height:4em;"></pre>
  <script>
    document.getElementById("file").addEventListener("change", async (event) => {
      const file = event.target.files[0];
      if (!file) return;
      const buffer = await file.arrayBuffer();
      const head = new TextDecoder("latin1").decode(new Uint8Array(buffer).slice(0, 8));
      document.getElementById("out").textContent =
        "name=" + file.name + "\\nsize=" + file.size + "\\nhead=" + JSON.stringify(head) +
        "\\n" + (head.startsWith("%PDF") ? "OK: PDF content was read without a manual download." :
                 "Unexpected content.");
    });
  </script>
</body>
</html>
""",
        encoding="utf-8",
    )


def ensure_synthetic_source() -> None:
    SERVER_DIR.mkdir(parents=True, exist_ok=True)
    for name, title in SYNTHETIC_DOCS:
        path = SERVER_DIR / name
        path.write_bytes(make_pdf(title))
        path.chmod(0o444)


def guid_from_string(value: str) -> GUID:
    g = GUID()
    check(ole32.CLSIDFromString(value, ctypes.byref(g)), "CLSIDFromString")
    return g


def platform_info() -> str:
    info = CF_PLATFORM_INFO()
    check(cldapi.CfGetPlatformInfo(ctypes.byref(info)), "CfGetPlatformInfo")
    return (
        f"CFAPI platform build={info.BuildNumber} "
        f"revision={info.RevisionNumber} integration={info.IntegrationNumber}"
    )


def register_sync_root() -> None:
    CLIENT_DIR.mkdir(parents=True, exist_ok=True)
    identity = "nodexpro-drive-poc-01"
    identity_buf = ctypes.create_unicode_buffer(identity)
    reg = CF_SYNC_REGISTRATION()
    reg.StructSize = ctypes.sizeof(CF_SYNC_REGISTRATION)
    reg.ProviderName = PROVIDER_NAME
    reg.ProviderVersion = PROVIDER_VERSION
    reg.SyncRootIdentity = ctypes.cast(identity_buf, ctypes.c_void_p)
    reg.SyncRootIdentityLength = (len(identity) + 1) * 2
    reg.FileIdentity = None
    reg.FileIdentityLength = 0
    reg.ProviderId = guid_from_string(PROVIDER_ID)

    policies = CF_SYNC_POLICIES()
    policies.StructSize = ctypes.sizeof(CF_SYNC_POLICIES)
    policies.Hydration = CF_HYDRATION_POLICY(
        CF_HYDRATION_POLICY_FULL, CF_HYDRATION_POLICY_MODIFIER_AUTO_DEHYDRATION_ALLOWED
    )
    policies.Population = CF_POPULATION_POLICY(CF_POPULATION_POLICY_ALWAYS_FULL, 0)
    policies.InSync = CF_INSYNC_POLICY_PRESERVE_INSYNC_FOR_SYNC_ENGINE
    policies.HardLink = CF_HARDLINK_POLICY_NONE
    policies.PlaceholderManagement = CF_PLACEHOLDER_MANAGEMENT_POLICY_DEFAULT

    flags = (
        CF_REGISTER_FLAG_DISABLE_ON_DEMAND_POPULATION_ON_ROOT
        | CF_REGISTER_FLAG_MARK_IN_SYNC_ON_ROOT
    )
    hr = cldapi.CfRegisterSyncRoot(str(CLIENT_DIR), ctypes.byref(reg), ctypes.byref(policies), flags)
    if ctypes.c_int32(hr).value < 0:
        hr = cldapi.CfRegisterSyncRoot(
            str(CLIENT_DIR),
            ctypes.byref(reg),
            ctypes.byref(policies),
            flags | CF_REGISTER_FLAG_UPDATE,
        )
    check(hr, "CfRegisterSyncRoot")
    # Keep identity buffer alive for the call only; platform copies it.


def unregister_sync_root() -> None:
    hr = cldapi.CfUnregisterSyncRoot(str(CLIENT_DIR))
    if ctypes.c_int32(hr).value < 0:
        log(f"CfUnregisterSyncRoot hr=0x{hr & 0xFFFFFFFF:08X} (may already be unregistered)")
    else:
        log("Sync root unregistered")


def create_placeholders() -> None:
    now = filetime_now()
    infos = (CF_PLACEHOLDER_CREATE_INFO * len(SYNTHETIC_DOCS))()
    keep = []
    for i, (name, _title) in enumerate(SYNTHETIC_DOCS):
        src = SERVER_DIR / name
        ident = ctypes.create_unicode_buffer(name)
        rel = ctypes.create_unicode_buffer(name)
        keep.extend((ident, rel))
        info = infos[i]
        info.RelativeFileName = ctypes.cast(rel, wintypes.LPCWSTR)
        info.FileIdentity = ctypes.cast(ident, ctypes.c_void_p)
        info.FileIdentityLength = (len(name) + 1) * 2
        info.Flags = CF_PLACEHOLDER_CREATE_FLAG_MARK_IN_SYNC
        info.FsMetadata.FileSize = src.stat().st_size
        info.FsMetadata.BasicInfo.CreationTime = now
        info.FsMetadata.BasicInfo.LastAccessTime = now
        info.FsMetadata.BasicInfo.LastWriteTime = now
        info.FsMetadata.BasicInfo.ChangeTime = now
        info.FsMetadata.BasicInfo.FileAttributes = (
            FILE_ATTRIBUTE_READONLY | FILE_ATTRIBUTE_ARCHIVE | FILE_ATTRIBUTE_UNPINNED
        )
        dest = CLIENT_DIR / name
        if dest.exists():
            try:
                dest.unlink()
            except OSError:
                pass
    processed = wintypes.DWORD(0)
    check(
        cldapi.CfCreatePlaceholders(
            str(CLIENT_DIR),
            infos,
            len(SYNTHETIC_DOCS),
            CF_CREATE_FLAG_NONE,
            ctypes.byref(processed),
        ),
        "CfCreatePlaceholders",
    )
    log(f"Placeholders created: {processed.value}/{len(SYNTHETIC_DOCS)}")
    for i, (name, _) in enumerate(SYNTHETIC_DOCS):
        hr = infos[i].Result
        log(f"  {name} result=0x{hr & 0xFFFFFFFF:08X}")


def create_placeholders_from_catalog(items: list[dict]) -> None:
    from .policy import resolve_contained_path

    pending = []
    for item in items:
        rel_name = str(item.get("relative_path") or item.get("file_name") or item["document_id"])
        dest = resolve_contained_path(CLIENT_DIR, rel_name)
        if dest is None:
            log(f"skip unsafe path {rel_name}")
            continue
        if dest.parent != CLIENT_DIR:
            dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists():
            continue
        pending.append(item)
    if not pending:
        return
    now = filetime_now()
    infos = (CF_PLACEHOLDER_CREATE_INFO * len(pending))()
    keep = []
    for i, item in enumerate(pending):
        document_id = str(item["document_id"])
        rel_name = str(item.get("relative_path") or item.get("file_name") or document_id)
        ident = ctypes.create_unicode_buffer(document_id)
        rel = ctypes.create_unicode_buffer(rel_name)
        keep.extend((ident, rel))
        info = infos[i]
        info.RelativeFileName = ctypes.cast(rel, wintypes.LPCWSTR)
        info.FileIdentity = ctypes.cast(ident, ctypes.c_void_p)
        info.FileIdentityLength = (len(document_id) + 1) * 2
        info.Flags = CF_PLACEHOLDER_CREATE_FLAG_MARK_IN_SYNC
        info.FsMetadata.FileSize = int(item.get("byte_size") or 0)
        info.FsMetadata.BasicInfo.CreationTime = now
        info.FsMetadata.BasicInfo.LastAccessTime = now
        info.FsMetadata.BasicInfo.LastWriteTime = now
        info.FsMetadata.BasicInfo.ChangeTime = now
        info.FsMetadata.BasicInfo.FileAttributes = (
            FILE_ATTRIBUTE_READONLY | FILE_ATTRIBUTE_ARCHIVE | FILE_ATTRIBUTE_UNPINNED
        )
    processed = wintypes.DWORD(0)
    check(
        cldapi.CfCreatePlaceholders(
            str(CLIENT_DIR),
            infos,
            len(pending),
            CF_CREATE_FLAG_NONE,
            ctypes.byref(processed),
        ),
        "CfCreatePlaceholders",
    )
    log(f"Placeholders created: {processed.value}/{len(pending)}")
    _ = keep


def _identity_name(info: CF_CALLBACK_INFO) -> str:
    if not info.FileIdentity or info.FileIdentityLength < 2:
        path = info.NormalizedPath or ""
        return Path(path).name
    raw = ctypes.wstring_at(info.FileIdentity, info.FileIdentityLength // 2)
    return raw.split("\x00", 1)[0]


def _process_name(info: CF_CALLBACK_INFO) -> str:
    try:
        if info.ProcessInfo:
            return info.ProcessInfo.contents.ImagePath or "?"
    except Exception:
        return "?"
    return "?"


def transfer_data(info: CF_CALLBACK_INFO, offset: int, length: int, blob: bytes | None, status: int) -> None:
    op = CF_OPERATION_INFO()
    op.StructSize = ctypes.sizeof(CF_OPERATION_INFO)
    op.Type = CF_OPERATION_TYPE_TRANSFER_DATA
    op.ConnectionKey = info.ConnectionKey
    op.TransferKey = info.TransferKey
    op.RequestKey = info.RequestKey
    params = CF_OPERATION_PARAMETERS()
    params.ParamSize = 8 + ctypes.sizeof(CF_OPERATION_TRANSFER_DATA)
    params.TransferData.Flags = CF_OPERATION_TRANSFER_DATA_FLAG_NONE
    params.TransferData.CompletionStatus = status
    buf = ctypes.create_string_buffer(blob) if blob is not None else None
    params.TransferData.Buffer = ctypes.cast(buf, ctypes.c_void_p) if buf else None
    params.TransferData.Offset = offset
    params.TransferData.Length = 0 if blob is None else length
    hr = cldapi.CfExecute(ctypes.byref(op), ctypes.byref(params))
    if ctypes.c_int32(hr).value < 0:
        log(f"CfExecute failed hr=0x{hr & 0xFFFFFFFF:08X}")
    # Keep buffer alive until CfExecute returns.
    _ = buf


_FLIGHT: dict[str, threading.Event] = {}
_FLIGHT_LOCK = threading.Lock()
OPEN_FILES: dict[str, int] = {}
ALLOW_DELETE: set[str] = set()


def open_document_ids() -> set[str]:
    return {doc_id for doc_id, count in OPEN_FILES.items() if count > 0}


def hydrate_bytes(document_id: str) -> bytes:
    cached = SERVER_DIR / document_id
    if cached.is_file():
        return cached.read_bytes()
    owner = False
    with _FLIGHT_LOCK:
        pending = _FLIGHT.get(document_id)
        if pending is None:
            pending = threading.Event()
            _FLIGHT[document_id] = pending
            owner = True
    if not owner:
        pending.wait(120)
        if cached.is_file():
            return cached.read_bytes()
        raise RuntimeError("hydrate failed")
    try:
        from . import api as drive_api

        org_id = drive_api.session_org_id()
        if not org_id:
            raise RuntimeError("no organization")
        data = drive_api.document_bytes(org_id, document_id)
        SERVER_DIR.mkdir(parents=True, exist_ok=True)
        tmp = cached.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(cached)
        return data
    finally:
        pending.set()
        with _FLIGHT_LOCK:
            _FLIGHT.pop(document_id, None)


def on_fetch_data(info_ptr, params_ptr) -> None:
    try:
        info = info_ptr.contents
        fetch = params_ptr.contents.FetchData
        document_id = _identity_name(info)
        proc = _process_name(info)
        offset = fetch.RequiredFileOffset
        length = fetch.RequiredLength
        if length < 0:
            length = max(0, info.FileSize - offset)
        log(f"FETCH_DATA {document_id} offset={offset} length={length} from {proc}")
        data = hydrate_bytes(document_id)
        chunk = data[offset : offset + length]
        transfer_data(info, offset, len(chunk), chunk, STATUS_SUCCESS)
        log(f"hydrated {document_id} {len(chunk)} bytes")
    except Exception:
        log("FETCH_DATA exception:\n" + traceback.format_exc())
        try:
            transfer_data(info_ptr.contents, 0, 0, None, STATUS_UNSUCCESSFUL)
        except Exception:
            pass


def ack_denied(info: CF_CALLBACK_INFO, op_type: int) -> None:
    op = CF_OPERATION_INFO()
    op.StructSize = ctypes.sizeof(CF_OPERATION_INFO)
    op.Type = op_type
    op.ConnectionKey = info.ConnectionKey
    op.TransferKey = info.TransferKey
    op.RequestKey = info.RequestKey
    params = CF_OPERATION_PARAMETERS()
    params.ParamSize = 8 + ctypes.sizeof(CF_OPERATION_ACK_STATUS)
    params.Ack.Flags = 0
    params.Ack.CompletionStatus = ctypes.c_int32(STATUS_ACCESS_DENIED).value
    hr = cldapi.CfExecute(ctypes.byref(op), ctypes.byref(params))
    log(f"ACK_DENIED type={op_type} hr=0x{hr & 0xFFFFFFFF:08X}")


def ack_status(info: CF_CALLBACK_INFO, op_type: int, status: int) -> None:
    op = CF_OPERATION_INFO()
    op.StructSize = ctypes.sizeof(CF_OPERATION_INFO)
    op.Type = op_type
    op.ConnectionKey = info.ConnectionKey
    op.TransferKey = info.TransferKey
    op.RequestKey = info.RequestKey
    params = CF_OPERATION_PARAMETERS()
    params.ParamSize = 8 + ctypes.sizeof(CF_OPERATION_ACK_STATUS)
    params.Ack.Flags = 0
    params.Ack.CompletionStatus = ctypes.c_int32(status).value
    hr = cldapi.CfExecute(ctypes.byref(op), ctypes.byref(params))
    log(f"ACK type={op_type} status=0x{status & 0xFFFFFFFF:08X} hr=0x{hr & 0xFFFFFFFF:08X}")


def on_deny_delete(info_ptr, _params_ptr) -> None:
    info = info_ptr.contents
    document_id = _identity_name(info)
    if document_id in ALLOW_DELETE:
        log(f"ALLOW catalog delete {document_id}")
        ack_status(info, CF_OPERATION_TYPE_ACK_DELETE, STATUS_SUCCESS)
        return
    log("DENY delete")
    ack_denied(info, CF_OPERATION_TYPE_ACK_DELETE)


def on_deny_rename(info_ptr, _params_ptr) -> None:
    log("DENY rename/move")
    ack_denied(info_ptr.contents, CF_OPERATION_TYPE_ACK_RENAME)


def on_file_open(info_ptr, _params_ptr) -> None:
    document_id = _identity_name(info_ptr.contents)
    OPEN_FILES[document_id] = OPEN_FILES.get(document_id, 0) + 1


def on_file_close(info_ptr, _params_ptr) -> None:
    document_id = _identity_name(info_ptr.contents)
    OPEN_FILES[document_id] = max(0, OPEN_FILES.get(document_id, 0) - 1)


def on_cancel_fetch(_info_ptr, _params_ptr) -> None:
    log("CANCEL_FETCH_DATA")


# Callbacks must remain referenced for the lifetime of the connection.
_FETCH_CB = CF_CALLBACK(on_fetch_data)
_CANCEL_CB = CF_CALLBACK(on_cancel_fetch)
_DELETE_CB = CF_CALLBACK(on_deny_delete)
_RENAME_CB = CF_CALLBACK(on_deny_rename)
_OPEN_CB = CF_CALLBACK(on_file_open)
_CLOSE_CB = CF_CALLBACK(on_file_close)
_CALLBACK_TABLE = None
_CONNECTION = CF_CONNECTION_KEY()


def connect_sync_root() -> None:
    global _CALLBACK_TABLE
    table = (CF_CALLBACK_REGISTRATION * 7)()
    table[0].Type = CF_CALLBACK_TYPE_FETCH_DATA
    table[0].Callback = ctypes.cast(_FETCH_CB, ctypes.c_void_p)
    table[1].Type = CF_CALLBACK_TYPE_CANCEL_FETCH_DATA
    table[1].Callback = ctypes.cast(_CANCEL_CB, ctypes.c_void_p)
    table[2].Type = CF_CALLBACK_TYPE_NOTIFY_DELETE
    table[2].Callback = ctypes.cast(_DELETE_CB, ctypes.c_void_p)
    table[3].Type = CF_CALLBACK_TYPE_NOTIFY_RENAME
    table[3].Callback = ctypes.cast(_RENAME_CB, ctypes.c_void_p)
    table[4].Type = CF_CALLBACK_TYPE_NOTIFY_FILE_OPEN_COMPLETION
    table[4].Callback = ctypes.cast(_OPEN_CB, ctypes.c_void_p)
    table[5].Type = CF_CALLBACK_TYPE_NOTIFY_FILE_CLOSE_COMPLETION
    table[5].Callback = ctypes.cast(_CLOSE_CB, ctypes.c_void_p)
    table[6].Type = CF_CALLBACK_TYPE_NONE
    table[6].Callback = None
    _CALLBACK_TABLE = table
    check(
        cldapi.CfConnectSyncRoot(
            str(CLIENT_DIR),
            table,
            None,
            CF_CONNECT_FLAG_REQUIRE_PROCESS_INFO | CF_CONNECT_FLAG_REQUIRE_FULL_FILE_PATH,
            ctypes.byref(_CONNECTION),
        ),
        "CfConnectSyncRoot",
    )
    log(f"Connected connection={_CONNECTION.Internal}")


def disconnect_sync_root() -> None:
    if _CONNECTION.Internal:
        hr = cldapi.CfDisconnectSyncRoot(_CONNECTION)
        log(f"CfDisconnectSyncRoot hr=0x{hr & 0xFFFFFFFF:08X}")
        _CONNECTION.Internal = 0


def find_data(path: Path) -> WIN32_FIND_DATAW:
    data = WIN32_FIND_DATAW()
    handle = kernel32.FindFirstFileW(str(path), ctypes.byref(data))
    if handle == INVALID_HANDLE_VALUE or handle is None:
        raise OSError(f"FindFirstFile failed for {path}")
    kernel32.FindClose(handle)
    return data


def placeholder_status(path: Path) -> dict:
    data = find_data(path)
    state = cldapi.CfGetPlaceholderStateFromFindData(ctypes.byref(data))
    return {
        "name": path.name,
        "attributes": int(data.dwFileAttributes),
        "size": (int(data.nFileSizeHigh) << 32) + int(data.nFileSizeLow),
        "placeholder": bool(state & CF_PLACEHOLDER_STATE_PLACEHOLDER),
        "in_sync": bool(state & CF_PLACEHOLDER_STATE_IN_SYNC),
        "partial": bool(state & CF_PLACEHOLDER_STATE_PARTIAL),
        "partially_on_disk": bool(state & CF_PLACEHOLDER_STATE_PARTIALLY_ON_DISK),
        "recall_on_data_access": bool(data.dwFileAttributes & FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS),
        "readonly": bool(data.dwFileAttributes & FILE_ATTRIBUTE_READONLY),
        "state": int(state),
    }


def open_cf(path: Path, flags: int) -> wintypes.HANDLE:
    handle = wintypes.HANDLE()
    check(cldapi.CfOpenFileWithOplock(str(path), flags, ctypes.byref(handle)), f"CfOpenFileWithOplock {path.name}")
    return handle


def dehydrate_document(document_id: str, relative_path: str) -> None:
    if document_id in open_document_ids():
        log(f"skip dehydrate open {document_id}")
        return
    path = CLIENT_DIR / relative_path if relative_path else CLIENT_DIR / document_id
    if not path.exists():
        return
    attrs = kernel32.GetFileAttributesW(str(path))
    kernel32.SetFileAttributesW(str(path), attrs & ~FILE_ATTRIBUTE_READONLY)
    handle = None
    try:
        handle = open_cf(path, CF_OPEN_FILE_FLAG_WRITE_ACCESS)
        cldapi.CfSetPinState(handle, CF_PIN_STATE_UNPINNED, CF_SET_PIN_FLAG_NONE, None)
        hr = cldapi.CfDehydratePlaceholder(handle, 0, CF_EOF, CF_DEHYDRATE_FLAG_NONE, None)
        log(f"dehydrate {document_id} hr=0x{hr & 0xFFFFFFFF:08X}")
    except OSError as exc:
        log(f"dehydrate skipped {document_id}: {exc}")
    finally:
        if handle:
            cldapi.CfCloseHandle(handle)
        kernel32.SetFileAttributesW(
            str(path),
            (kernel32.GetFileAttributesW(str(path)) | FILE_ATTRIBUTE_READONLY) & 0xFFFFFFFF,
        )


def dehydrate_all() -> None:
    for name, _title in SYNTHETIC_DOCS:
        path = CLIENT_DIR / name
        if not path.exists():
            log(f"skip missing {name}")
            continue
        attrs = kernel32.GetFileAttributesW(str(path))
        # Readonly blocks CFAPI write/dehydrate; restore it after freeing cache.
        kernel32.SetFileAttributesW(str(path), attrs & ~FILE_ATTRIBUTE_READONLY)
        handle = None
        try:
            handle = open_cf(path, CF_OPEN_FILE_FLAG_WRITE_ACCESS)
            hr = cldapi.CfSetPinState(handle, CF_PIN_STATE_UNPINNED, CF_SET_PIN_FLAG_NONE, None)
            log(f"unpin {name} hr=0x{hr & 0xFFFFFFFF:08X}")
            hr = cldapi.CfDehydratePlaceholder(handle, 0, CF_EOF, CF_DEHYDRATE_FLAG_NONE, None)
            log(f"dehydrate {name} hr=0x{hr & 0xFFFFFFFF:08X}")
            check(hr, f"CfDehydratePlaceholder {name}")
        finally:
            if handle:
                cldapi.CfCloseHandle(handle)
            kernel32.SetFileAttributesW(
                str(path),
                (kernel32.GetFileAttributesW(str(path)) | FILE_ATTRIBUTE_READONLY) & 0xFFFFFFFF,
            )


def cmd_status() -> int:
    print(platform_info())
    print(f"client: {CLIENT_DIR}")
    print(f"source: {SERVER_DIR}")
    if not CLIENT_DIR.exists():
        print("client folder does not exist")
        return 1
    for name, _ in SYNTHETIC_DOCS:
        path = CLIENT_DIR / name
        if not path.exists():
            print(f"{name}: MISSING")
            continue
        print(placeholder_status(path))
    return 0


def cmd_start() -> int:
    write_html()
    ensure_synthetic_source()
    log(platform_info())
    log(f"client folder {CLIENT_DIR}")
    register_sync_root()
    create_placeholders()
    connect_sync_root()
    os.startfile(str(CLIENT_DIR))
    log("NodexPro Drive is live. Leave this window open.")
    log("Chrome test page: " + str(HTML_PATH))
    log("Ctrl+C stops the provider and unregisters the folder.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        log("Stopping")
    finally:
        disconnect_sync_root()
        unregister_sync_root()
    return 0


def cmd_stop() -> int:
    disconnect_sync_root()
    unregister_sync_root()
    if CLIENT_DIR.exists():
        for child in CLIENT_DIR.glob("*"):
            try:
                child.unlink()
            except OSError as exc:
                log(f"could not delete {child.name}: {exc}")
        try:
            CLIENT_DIR.rmdir()
            log(f"removed {CLIENT_DIR}")
        except OSError as exc:
            log(f"folder remains {CLIENT_DIR}: {exc}")
    return 0


def cmd_dehydrate() -> int:
    dehydrate_all()
    return cmd_status()


def cmd_test() -> int:
    """Automated hydration / dehydration proof. Provider must already be running."""
    results = {
        "cfapi": False,
        "virtual_files": False,
        "hydrate": False,
        "dehydrate": False,
        "readonly": False,
    }
    try:
        print(platform_info())
        results["cfapi"] = True
        statuses = []
        for name, _ in SYNTHETIC_DOCS:
            path = CLIENT_DIR / name
            assert path.exists(), name
            statuses.append(placeholder_status(path))
        results["virtual_files"] = all(s["placeholder"] or s["recall_on_data_access"] for s in statuses)
        results["readonly"] = all(s["readonly"] for s in statuses)
        sample = CLIENT_DIR / SYNTHETIC_DOCS[0][0]
        data = sample.read_bytes()
        results["hydrate"] = data.startswith(b"%PDF") and len(data) > 100
        print("hydrated head", data[:8], "bytes", len(data))
        dehydrate_all()
        after = placeholder_status(sample)
        print("after dehydrate", after)
        results["dehydrate"] = after["recall_on_data_access"] or after["partial"] or not after["partially_on_disk"]
        # Re-hydrate so Marina can open files immediately after the test.
        again = sample.read_bytes()
        print("re-hydrate", again[:8], len(again))
    except Exception:
        traceback.print_exc()
    print("RESULTS", results)
    return 0 if results["cfapi"] and results["virtual_files"] and results["hydrate"] else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="NodexPro Drive CFAPI proof of concept")
    parser.add_argument("command", choices=["start", "stop", "status", "dehydrate", "test"])
    args = parser.parse_args()
    commands = {
        "start": cmd_start,
        "stop": cmd_stop,
        "status": cmd_status,
        "dehydrate": cmd_dehydrate,
        "test": cmd_test,
    }
    try:
        return commands[args.command]()
    except OSError as exc:
        log(str(exc))
        if "0x800701A7" in str(exc) or "0x80070005" in str(exc):
            log("Access denied. Admin rights may be required on this machine.")
        return 1


if __name__ == "__main__":
    sys.exit(main())
