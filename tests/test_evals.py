import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
for path in (ROOT, ROOT / "scripts"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import sync_regulations  # noqa: E402
from backend import server  # noqa: E402


class SyncSafetyTest(unittest.TestCase):
    def test_remote_sources_must_not_target_private_hosts(self):
        for url in (
            "http://127.0.0.1:8080/regs.json",
            "http://localhost/regs.json",
            "http://10.0.0.5/regs.json",
            "http://169.254.169.254/latest/meta-data",
            "file:///etc/passwd",
            "ftp://example.com/regs.json",
        ):
            with self.subTest(url=url):
                with self.assertRaises(ValueError):
                    sync_regulations.read_text(url)

    def test_sync_canonicalize_skips_non_object_items(self):
        items = sync_regulations.canonicalize(["bad", None, {"code": "OK", "name": "Okay"}])
        self.assertEqual([i["code"] for i in items], ["OK"])


class GoldenEvalParityTest(unittest.TestCase):
    """Python API evaluator must agree with the committed JS golden fixture."""

    @classmethod
    def setUpClass(cls):
        cls.fixture = json.loads(
            (ROOT / "evals" / "cases" / "applicability-golden.json").read_text(encoding="utf-8")
        )
        cls.tmpdir = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls.tmpdir.name) / "regulations.db"
        cls.patcher = mock.patch.object(server, "DB_PATH", cls.db_path)
        cls.patcher.start()
        seed = json.loads((ROOT / "data" / "regulations.seed.json").read_text(encoding="utf-8"))
        conn = sqlite3.connect(cls.db_path)
        conn.row_factory = sqlite3.Row
        server._create_tables(conn)
        server.import_regulations(conn, seed)
        conn.commit()
        conn.close()

    @classmethod
    def tearDownClass(cls):
        cls.patcher.stop()
        cls.tmpdir.cleanup()

    def test_backend_matches_golden_cases(self):
        for case in self.fixture["cases"]:
            with self.subTest(case=case["id"]):
                profile = dict(case["profile"])
                rows = server.list_regulation_versions(profile["as_of_date"])
                forced = server.branch_forced_codes(profile)
                decisions = [server.evaluate_regulation(profile, row, forced) for row in rows]
                applicable = sorted(d["code"] for d in decisions if d["applicable"])
                not_applicable = sorted(d["code"] for d in decisions if not d["applicable"])
                self.assertEqual(applicable, case["expected_applicable"])
                self.assertEqual(not_applicable, case["expected_not_applicable"])


if __name__ == "__main__":
    unittest.main()
