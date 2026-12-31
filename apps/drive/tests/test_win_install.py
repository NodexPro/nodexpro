import os
import unittest
from pathlib import Path

from nodexpro_drive.win_install import EXE_NAME, install_dir, is_frozen


class WinInstallTests(unittest.TestCase):
    def test_install_dir_is_per_user(self):
        previous = os.environ.get("LOCALAPPDATA")
        os.environ["LOCALAPPDATA"] = r"C:\Users\test\AppData\Local"
        try:
            path = install_dir()
            self.assertEqual(path.name, "app")
            self.assertIn("NodexPro", path.parts)
            self.assertEqual((path / EXE_NAME).name, "NodexProDrive.exe")
        finally:
            if previous is None:
                os.environ.pop("LOCALAPPDATA", None)
            else:
                os.environ["LOCALAPPDATA"] = previous

    def test_source_is_not_frozen_in_tests(self):
        self.assertFalse(is_frozen())
        main = Path(__file__).resolve().parents[1] / "nodexpro_drive" / "__main__.py"
        text = main.read_text(encoding="utf-8")
        self.assertIn("install_this_executable", text)
        self.assertIn('if not argv', text)


if __name__ == "__main__":
    unittest.main()
