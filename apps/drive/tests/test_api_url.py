import unittest
from pathlib import Path

from nodexpro_drive.api import DEFAULT_API
from nodexpro_drive.policy import PRODUCTION_API


class ProductionApiTests(unittest.TestCase):
    def test_baked_production_api(self):
        self.assertEqual(DEFAULT_API, PRODUCTION_API)
        self.assertEqual(DEFAULT_API, "https://nodexpro.onrender.com/api/v1")

    def test_login_window_has_no_api_field(self):
        login = Path(__file__).resolve().parents[1] / "nodexpro_drive" / "login_ui.py"
        text = login.read_text(encoding="utf-8")
        self.assertNotIn("api_var", text)
        self.assertNotIn("NODEXPRO_API_URL", text)

    def test_installer_does_not_require_python(self):
        install = (Path(__file__).resolve().parents[1] / "install.ps1").read_text(encoding="utf-8")
        self.assertNotIn("python", install.lower())
        self.assertIn("NodexProDrive.exe", install)


if __name__ == "__main__":
    unittest.main()
