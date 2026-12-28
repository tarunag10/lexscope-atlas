import http.client
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend import server  # noqa: E402


def make_profile(**overrides):
    profile = {
        "jurisdiction": "EU",
        "industry": "FINANCIAL_SERVICES",
        "company_size": "SME",
        "product_type": "AI_SAAS",
        "markets": ["EU"],
        "as_of_date": "2024-01-01",
    }
    profile.update(overrides)
    return profile


def make_item(code="AI_ACT", **overrides):
    item = {
        "code": code,
        "name": "AI Act",
        "authority": "EC",
        "summary": "Summary",
        "source_url": "https://example.com",
        "versions": [
            {
                "version": 1,
                "effective_from": "2020-01-01",
                "repealed_on": None,
                "status": "ACTIVE",
                "notes": "",
                "conditions": {"jurisdictions_any": ["EU"]},
            }
        ],
    }
    item.update(overrides)
    return item


class ServerHardeningTest(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        self.db_path = Path(self.tmpdir.name) / "regulations.db"
        patcher = mock.patch.object(server, "DB_PATH", self.db_path)
        patcher.start()
        self.addCleanup(patcher.stop)

        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        server._create_tables(conn)
        server.import_regulations(conn, [make_item()])
        conn.commit()
        conn.close()

        class QuietHandler(server.AppHandler):
            def log_message(self, format, *args):  # noqa: A002
                return None

        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self._stop)

    def _stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            payload = body
            if isinstance(body, (dict, list)):
                payload = json.dumps(body).encode("utf-8")
                headers = {"Content-Type": "application/json", **(headers or {})}
            conn.request(method, path, body=payload, headers=headers or {})
            response = conn.getresponse()
            raw = response.read()
            response_headers = dict(response.getheaders())
        finally:
            conn.close()
        try:
            data = json.loads(raw.decode("utf-8")) if raw else None
        except (json.JSONDecodeError, UnicodeDecodeError):
            data = raw.decode("utf-8", errors="replace")
        return response.status, data, response_headers

    def test_security_headers_present_on_api_and_static(self):
        _, _, headers = self.request("GET", "/api/meta")
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertIn("Content-Security-Policy", headers)

    def test_unknown_api_get_returns_json_404(self):
        status, data, _ = self.request("GET", "/api/nope")
        self.assertEqual(status, 404)
        self.assertEqual(data, {"error": "Not found"})

    def test_non_object_json_body_is_rejected(self):
        status, data, _ = self.request("POST", "/api/check", body=b"[]", headers={"Content-Type": "application/json"})
        self.assertEqual(status, 400)
        self.assertEqual(data["error"], "JSON payload must be an object")

    def test_oversized_body_is_rejected_with_413(self):
        # Send only the headers: the server must reject the declared size
        # before reading the body. Sending the full oversized payload races
        # the server's early response and socket close (BrokenPipeError).
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.putrequest("POST", "/api/admin/import")
            conn.putheader("Content-Type", "application/json")
            conn.putheader("Content-Length", str(server.MAX_BODY_BYTES + 1))
            conn.endheaders()
            response = conn.getresponse()
            self.assertEqual(response.status, 413)
            data = json.loads(response.read().decode("utf-8"))
            self.assertIn("exceeds", data["error"])
        finally:
            conn.close()

    def test_invalid_content_length_is_400(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.putrequest("POST", "/api/check")
            conn.putheader("Content-Length", "not-a-number")
            conn.endheaders()
            response = conn.getresponse()
            status = response.status
            response.read()
        finally:
            conn.close()
        self.assertEqual(status, 400)

    def test_check_accepts_numeric_thresholds_and_entity_type(self):
        status, data, _ = self.request(
            "POST",
            "/api/check",
            make_profile(annual_revenue_usd=5000000, entity_type="PRIVATE_COMPANY"),
        )
        self.assertEqual(status, 200, data)
        self.assertEqual(data["profile"]["annual_revenue_usd"], 5000000)
        self.assertEqual(data["profile"]["entity_type"], "PRIVATE_COMPANY")
        self.assertIn("disclaimer", data)

    def test_check_rejects_bad_numeric_and_entity_types(self):
        status, data, _ = self.request(
            "POST", "/api/check", make_profile(annual_revenue_usd=-5, entity_type="ALIEN")
        )
        self.assertEqual(status, 400)
        self.assertTrue(any("annual_revenue_usd" in e for e in data["errors"]))
        self.assertTrue(any("Invalid entity type" in e for e in data["errors"]))

    def test_admin_import_missing_fields_returns_400_not_500(self):
        bad = [{"code": "BROKEN", "name": "Broken"}]
        status, data, _ = self.request(
            "POST", "/api/admin/import", {"format": "json", "data": json.dumps(bad)}
        )
        self.assertEqual(status, 400, data)
        self.assertIn("missing required field", data["error"])

    def test_admin_import_non_object_item_returns_400(self):
        status, data, _ = self.request(
            "POST", "/api/admin/import", {"format": "json", "data": json.dumps(["nope"])}
        )
        self.assertEqual(status, 400, data)
        self.assertIn("must be a JSON object", data["error"])

    def test_admin_import_partial_failure_rolls_back(self):
        items = [make_item("GOOD"), {"code": "BROKEN2"}]
        status, data, _ = self.request(
            "POST", "/api/admin/import", {"format": "json", "data": json.dumps(items)}
        )
        self.assertEqual(status, 400)
        status, data, _ = self.request("GET", "/api/regulations")
        codes = {item["code"] for item in data["items"]}
        self.assertNotIn("GOOD", codes)


class BackendEvaluationParityTest(unittest.TestCase):
    """Backend must be able to evaluate the real seed catalog."""

    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        self.db_path = Path(self.tmpdir.name) / "regulations.db"
        patcher = mock.patch.object(server, "DB_PATH", self.db_path)
        patcher.start()
        self.addCleanup(patcher.stop)

        seed = json.loads((ROOT / "data" / "regulations.seed.json").read_text(encoding="utf-8"))
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        server._create_tables(conn)
        server.import_regulations(conn, seed)
        conn.commit()
        conn.close()

    def test_seed_catalog_imports_with_modifiers(self):
        rows = server.list_regulation_versions("2025-06-01")
        self.assertGreater(len(rows), 30)
        uk_psr = next(r for r in rows if r["code"] == "UK_PSR_2017")
        self.assertIn("exemptions", uk_psr["conditions"])
        self.assertEqual(uk_psr["conditions"]["exemptions"]["company_sizes_any"], ["MICRO"])

    def test_branch_rule_forces_hippa(self):
        profile = {
            "jurisdiction": "US",
            "industry": "HEALTHCARE",
            "company_size": "MID",
            "product_type": "HEALTH_TECH",
            "entity_type": "PRIVATE_COMPANY",
            "markets": ["US"],
        }
        forced = server.branch_forced_codes(profile)
        self.assertIn("US_HIPAA", forced)

    def test_extraterritorial_privacy_applies(self):
        profile = {
            "jurisdiction": "IN",
            "industry": "TECHNOLOGY",
            "company_size": "ENTERPRISE",
            "product_type": "AI_SAAS",
            "entity_type": "PRIVATE_COMPANY",
            "markets": ["IN", "EU", "UK", "US"],
            "annual_revenue_usd": 50000000,
            "monthly_active_users": 500000,
        }
        rows = server.list_regulation_versions("2025-06-01")
        forced = server.branch_forced_codes(profile)
        decisions = {r["code"]: server.evaluate_regulation(profile, r, forced) for r in rows}
        self.assertTrue(decisions["EU_GDPR"]["applicable"])
        self.assertTrue(decisions["EU_AI_ACT"]["applicable"])
        self.assertFalse(decisions["US_HIPAA"]["applicable"])


if __name__ == "__main__":
    unittest.main()
