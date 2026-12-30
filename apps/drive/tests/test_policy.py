import unittest
from nodexpro_drive.policy import extra_relative_paths, is_denied, pick_dehydrate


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


if __name__ == "__main__":
    unittest.main()
