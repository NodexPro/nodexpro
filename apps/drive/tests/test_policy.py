import unittest
from pathlib import Path

from nodexpro_drive.api import DEFAULT_API
from nodexpro_drive.policy import (
    PRODUCTION_API,
    classify_http_status,
    extra_relative_paths,
    is_denied,
    pick_dehydrate,
    resolve_contained_path,
    should_wipe_local_state,
)


class PolicyTests(unittest.TestCase):
    def test_deny_mutations(self):
        for op in ("delete", "rename", "move", "create", "mkdir", "write", "upload", "edit"):
            self.assertTrue(is_denied(op))
        self.assertFalse(is_denied("open"))
        self.assertFalse(is_denied("print"))
        self.assertFalse(is_denied("attach"))

    def test_open_file_not_dehydrated(self):
        victims = pick_dehydrate(
            [
                {"document_id": "open", "byte_size": 9_999_999, "last_used_at": 0, "open": True},
                {"document_id": "old", "byte_size": 9_999_999, "last_used_at": 0, "open": False},
            ],
            10_000_000,
        )
        self.assertEqual(victims, ["old"])

    def test_local_creates_are_swept(self):
        extra = extra_relative_paths(
            ["Client/a.abc.pdf", "Client/sneaky.txt"],
            {"Client/a.abc.pdf"},
        )
        self.assertEqual(extra, ["Client/sneaky.txt"])

    def test_path_stays_inside_managed_root(self):
        root = Path("C:/Users/test/NodexPro Drive")
        self.assertIsNotNone(resolve_contained_path(root, "Client/a.pdf"))
        self.assertIsNone(resolve_contained_path(root, "../outside.pdf"))
        self.assertIsNone(resolve_contained_path(root, "Client/../../Windows/system32/x.dll"))
        self.assertIsNone(resolve_contained_path(root, "C:/Windows/x.pdf"))

    def test_http_classes_and_wipe_reasons(self):
        self.assertEqual(classify_http_status(401), "revoked")
        self.assertEqual(classify_http_status(403), "revoked")
        self.assertEqual(classify_http_status(503), "transient")
        self.assertEqual(classify_http_status(0), "transient")
        self.assertTrue(should_wipe_local_state("revoked"))
        self.assertTrue(should_wipe_local_state("switch_user"))
        self.assertFalse(should_wipe_local_state("disabled"))
        self.assertEqual(PRODUCTION_API, "https://nodexpro.onrender.com/api/v1")
        self.assertEqual(DEFAULT_API, PRODUCTION_API)
        login = Path(__file__).resolve().parents[1] / "nodexpro_drive" / "login_ui.py"
        text = login.read_text(encoding="utf-8")
        self.assertNotIn("api_var", text)
        self.assertNotIn("NODEXPRO_API_URL", text)
        install = (Path(__file__).resolve().parents[1] / "install.ps1").read_text(encoding="utf-8")
        self.assertNotIn("python", install.lower())
        self.assertIn("NodexProDrive.exe", install)
        self.assertNotIn("payload", install.lower())
        cmd = (Path(__file__).resolve().parents[1] / "install.cmd").read_text(encoding="utf-8")
        self.assertIn("NodexProDrive.exe", cmd)
        self.assertNotIn("python", cmd.lower())


if __name__ == "__main__":
    unittest.main()
