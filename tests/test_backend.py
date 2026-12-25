import csv
import http.client
import io
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend import server  # noqa: E402

CSV_HEADER = (
    "code,name,authority,summary,source_url,version,effective_from,repealed_on,"
    "status,notes,jurisdictions_any,markets_any,industries_any,product_types_any,company_sizes_any"
)


def make_item(code="AI_ACT", versions=None):
    return {
        "code": code,
        "name": "AI Act",
        "authority": "European Commission",
        "summary": "Rules for AI systems.",
        "source_url": "https://example.com/ai-act",
        "versions": versions
        or [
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


class DatabaseTestCase(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        self.db_path = Path(self.tmpdir.name) / "regulations.db"
        self.patcher = mock.patch.object(server, "DB_PATH", self.db_path)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def connect(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        server._create_tables(conn)
        return conn

    def seed(self, items):
        conn = self.connect()
        try:
            server.import_regulations(conn, items)
            conn.commit()
        finally:
            conn.close()


class ParseHelpersTest(unittest.TestCase):
    def test_parse_date_accepts_iso_dates(self):
        self.assertEqual(server.parse_date("2024-02-29"), date(2024, 2, 29))

    def test_parse_date_rejects_bad_format(self):
        with self.assertRaises(ValueError):
            server.parse_date("29/02/2024")

    def test_normalize_conditions_lists_strings_and_none(self):
        result = server.normalize_conditions(
            {
                "jurisdictions_any": [" eu ", "uk", "", "  "],
                "markets_any": "us",
                "industries_any": None,
            }
        )
        self.assertEqual(result["jurisdictions_any"], ["EU", "UK"])
        self.assertEqual(result["markets_any"], ["US"])
        self.assertEqual(result["industries_any"], [])
        self.assertEqual(result["product_types_any"], [])
        self.assertEqual(result["company_sizes_any"], [])

    def test_canonical_item_normalizes_fields_and_defaults(self):
        item = server.canonical_item(
            {
                "code": " ai_act ",
                "name": " AI Act ",
                "authority": "EC ",
                "summary": " Summary ",
                "source_url": " https://example.com ",
                "conditions": {"jurisdictions_any": ["eu"]},
            }
        )
        self.assertEqual(item["code"], "AI_ACT")
        self.assertEqual(item["name"], "AI Act")
        self.assertEqual(item["source_url"], "https://example.com")
        self.assertEqual(len(item["versions"]), 1)
        version = item["versions"][0]
        self.assertEqual(version["version"], 1)
        self.assertEqual(version["effective_from"], "2020-01-01")
        self.assertEqual(version["status"], "ACTIVE")
        self.assertIsNone(version["repealed_on"])
        self.assertEqual(version["conditions"]["jurisdictions_any"], ["EU"])

    def test_canonical_item_multiple_versions_and_status_upper(self):
        item = server.canonical_item(
            make_item(
                versions=[
                    {
                        "version": 1,
                        "effective_from": "2020-01-01",
                        "repealed_on": "2022-01-01",
                        "status": "repealed",
                        "notes": " old ",
                        "conditions": {"markets_any": ["eu"]},
                    },
                    {
                        "version": 2,
                        "effective_from": "2022-01-01",
                        "status": "active",
                        "conditions": {},
                    },
                ]
            )
        )
        self.assertEqual([v["version"] for v in item["versions"]], [1, 2])
        self.assertEqual(item["versions"][0]["status"], "REPEALED")
        self.assertEqual(item["versions"][0]["notes"], "old")
        self.assertEqual(item["versions"][0]["repealed_on"], "2022-01-01")
        self.assertEqual(item["versions"][1]["status"], "ACTIVE")
        self.assertIsNone(item["versions"][1]["repealed_on"])

    def test_canonical_item_validates_dates(self):
        with self.assertRaises(ValueError):
            server.canonical_item(
                make_item(
                    versions=[
                        {
                            "version": 1,
                            "effective_from": "not-a-date",
                            "conditions": {},
                        }
                    ]
                )
            )
        with self.assertRaises(ValueError):
            server.canonical_item(
                make_item(
                    versions=[
                        {
                            "version": 1,
                            "effective_from": "2020-01-01",
                            "repealed_on": "2021-13-01",
                            "conditions": {},
                        }
                    ]
                )
            )


class ParseCsvImportTest(unittest.TestCase):
    def build_csv(self, rows):
        stream = io.StringIO()
        writer = csv.DictWriter(stream, fieldnames=CSV_HEADER.split(","))
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
        return stream.getvalue()

    def test_groups_versions_and_splits_multi_values(self):
        text = self.build_csv(
            [
                {
                    "code": "ai_act",
                    "name": "AI Act",
                    "authority": "EC",
                    "summary": "Scope, incl. high-risk systems",
                    "source_url": "https://example.com/ai",
                    "version": "1",
                    "effective_from": "2020-01-01",
                    "repealed_on": "",
                    "status": "active",
                    "notes": "Initial",
                    "jurisdictions_any": "EU|UK",
                    "markets_any": "EU, UK",
                    "industries_any": "FINANCIAL_SERVICES",
                    "product_types_any": "AI_SAAS|AI_MODEL",
                    "company_sizes_any": "",
                },
                {
                    "code": "AI_ACT",
                    "name": "AI Act",
                    "authority": "EC",
                    "summary": "Amended",
                    "source_url": "https://example.com/ai",
                    "version": "2",
                    "effective_from": "2022-01-01",
                    "repealed_on": "",
                    "status": "",
                    "notes": "",
                    "jurisdictions_any": "EU",
                    "markets_any": "",
                    "industries_any": "",
                    "product_types_any": "",
                    "company_sizes_any": "SME",
                },
                {
                    "code": "  ",
                    "name": "Ignored",
                    "authority": "EC",
                    "summary": "",
                    "source_url": "",
                    "version": "1",
                    "effective_from": "2020-01-01",
                    "repealed_on": "",
                    "status": "ACTIVE",
                    "notes": "",
                    "jurisdictions_any": "",
                    "markets_any": "",
                    "industries_any": "",
                    "product_types_any": "",
                    "company_sizes_any": "",
                },
            ]
        )

        items = server.parse_csv_import(text)

        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["code"], "AI_ACT")
        self.assertEqual(item["summary"], "Scope, incl. high-risk systems")
        self.assertEqual(len(item["versions"]), 2)
        v1, v2 = item["versions"]
        self.assertEqual(v1["version"], 1)
        self.assertEqual(v1["status"], "ACTIVE")
        self.assertEqual(v1["conditions"]["jurisdictions_any"], ["EU", "UK"])
        self.assertEqual(v1["conditions"]["markets_any"], ["EU", "UK"])
        self.assertEqual(v1["conditions"]["product_types_any"], ["AI_SAAS", "AI_MODEL"])
        self.assertEqual(v1["conditions"]["company_sizes_any"], [])
        self.assertEqual(v2["version"], 2)
        self.assertEqual(v2["effective_from"], "2022-01-01")
        self.assertEqual(v2["status"], "ACTIVE")
        self.assertEqual(v2["conditions"]["company_sizes_any"], ["SME"])
        self.assertIsNone(v2["repealed_on"])

    def test_malformed_rows_use_defaults_or_are_skipped(self):
        text = (
            "code,name,authority,summary,source_url,version,effective_from,repealed_on,status,notes\n"
            ",Missing code,EC,s,s,1,2020-01-01,,ACTIVE,\n"
            "GDPR,GDPR,EDPB,Summary,https://example.com,,,,,,\n"
        )

        items = server.parse_csv_import(text)

        self.assertEqual([i["code"] for i in items], ["GDPR"])
        version = items[0]["versions"][0]
        self.assertEqual(version["version"], 1)
        self.assertEqual(version["effective_from"], "2020-01-01")
        self.assertEqual(version["status"], "ACTIVE")
        self.assertEqual(version["conditions"]["jurisdictions_any"], [])

    def test_import_payload_json_csv_and_errors(self):
        payload_items = [make_item()]
        items, fmt = server.parse_import_payload(
            {"format": "json", "data": json.dumps({"items": payload_items})}
        )
        self.assertEqual(fmt, "json")
        self.assertEqual(items[0]["code"], "AI_ACT")

        items, fmt = server.parse_import_payload(
            {"format": "json", "data": json.dumps(payload_items)}
        )
        self.assertEqual(fmt, "json")
        self.assertEqual(len(items), 1)

        items, fmt = server.parse_import_payload(
            {"format": "csv", "data": CSV_HEADER + "\n"}
        )
        self.assertEqual(fmt, "csv")
        self.assertEqual(items, [])

        with self.assertRaises(ValueError):
            server.parse_import_payload({"format": "json", "data": 123})
        with self.assertRaises(ValueError):
            server.parse_import_payload({"format": "xml", "data": "[]"})
        with self.assertRaises(ValueError):
            server.parse_import_payload({"format": "json", "data": "123"})


class ImportRegulationsTest(DatabaseTestCase):
    def fetch_counts(self):
        conn = sqlite3.connect(self.db_path)
        try:
            regs = conn.execute("SELECT COUNT(*) FROM regulations").fetchone()[0]
            versions = conn.execute("SELECT COUNT(*) FROM regulation_versions").fetchone()[0]
        finally:
            conn.close()
        return regs, versions

    def test_insert_then_idempotent_reimport_counts(self):
        conn = self.connect()
        try:
            first = server.import_regulations(conn, [make_item()])
            conn.commit()
            self.assertEqual(
                first,
                {
                    "regulations_inserted": 1,
                    "regulations_updated": 0,
                    "versions_upserted": 1,
                },
            )

            second = server.import_regulations(conn, [make_item()])
            conn.commit()
            self.assertEqual(
                second,
                {
                    "regulations_inserted": 0,
                    "regulations_updated": 1,
                    "versions_upserted": 1,
                },
            )
        finally:
            conn.close()
        self.assertEqual(self.fetch_counts(), (1, 1))

    def test_creates_multiple_versions_and_updates_fields(self):
        item = make_item(
            versions=[
                {
                    "version": 1,
                    "effective_from": "2020-01-01",
                    "repealed_on": "2022-01-01",
                    "status": "REPEALED",
                    "conditions": {"jurisdictions_any": ["EU"]},
                },
                {
                    "version": 2,
                    "effective_from": "2022-01-01",
                    "status": "ACTIVE",
                    "conditions": {"jurisdictions_any": ["EU"]},
                },
            ]
        )
        self.seed([item])
        self.assertEqual(self.fetch_counts(), (1, 2))

        item["name"] = "AI Act (amended)"
        conn = self.connect()
        try:
            stats = server.import_regulations(conn, [item])
            conn.commit()
            row = conn.execute("SELECT name FROM regulations WHERE code = 'AI_ACT'").fetchone()
        finally:
            conn.close()
        self.assertEqual(stats["versions_upserted"], 2)
        self.assertEqual(row["name"], "AI Act (amended)")
        self.assertEqual(self.fetch_counts(), (1, 2))


class ListRegulationVersionsTest(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        self.seed(
            [
                make_item(
                    "AI_ACT",
                    versions=[
                        {
                            "version": 1,
                            "effective_from": "2020-01-01",
                            "repealed_on": "2022-01-01",
                            "status": "REPEALED",
                            "conditions": {"jurisdictions_any": ["EU"]},
                        },
                        {
                            "version": 2,
                            "effective_from": "2022-01-01",
                            "status": "ACTIVE",
                            "conditions": {"jurisdictions_any": ["EU"]},
                        },
                    ],
                ),
                make_item(
                    "GDPR",
                    versions=[
                        {
                            "version": 1,
                            "effective_from": "2018-05-25",
                            "status": "ACTIVE",
                            "conditions": {"jurisdictions_any": ["EU"]},
                        }
                    ],
                ),
            ]
        )

    def codes_with_versions(self, as_of):
        rows = server.list_regulation_versions(as_of)
        return {r["code"]: r["version"] for r in rows}

    def test_effective_from_is_inclusive_and_repealed_on_is_exclusive(self):
        self.assertEqual(self.codes_with_versions("2018-05-24"), {})
        self.assertEqual(self.codes_with_versions("2018-05-25"), {"GDPR": 1})
        self.assertEqual(self.codes_with_versions("2020-01-01"), {"AI_ACT": 1, "GDPR": 1})
        self.assertEqual(self.codes_with_versions("2021-12-31"), {"AI_ACT": 1, "GDPR": 1})
        self.assertEqual(self.codes_with_versions("2022-01-01"), {"AI_ACT": 2, "GDPR": 1})
        self.assertEqual(self.codes_with_versions("2022-01-02"), {"AI_ACT": 2, "GDPR": 1})

    def test_selects_latest_effective_version_and_sorts_by_name(self):
        rows = server.list_regulation_versions("2024-01-01")
        self.assertEqual([r["code"] for r in rows], ["AI_ACT", "GDPR"])
        self.assertEqual(rows[0]["version"], 2)
        self.assertEqual(
            rows[0]["conditions"],
            {
                "jurisdictions_any": ["EU"],
                "markets_any": [],
                "industries_any": [],
                "product_types_any": [],
                "company_sizes_any": [],
            },
        )

    def test_defaults_to_today(self):
        rows = server.list_regulation_versions()
        self.assertEqual({r["code"] for r in rows}, {"AI_ACT", "GDPR"})
        self.assertEqual(
            {r["code"]: r["version"] for r in rows}.get("AI_ACT"),
            server.list_regulation_versions(date.today().isoformat())[0]["version"],
        )

    def test_repealed_regulation_disappears_on_and_after_repeal_date(self):
        self.seed(
            [
                make_item(
                    "OLD_ACT",
                    versions=[
                        {
                            "version": 1,
                            "effective_from": "2010-01-01",
                            "repealed_on": "2020-01-01",
                            "conditions": {},
                        }
                    ],
                )
            ]
        )
        self.assertIn("OLD_ACT", self.codes_with_versions("2019-12-31"))
        self.assertNotIn("OLD_ACT", self.codes_with_versions("2020-01-01"))
        self.assertNotIn("OLD_ACT", self.codes_with_versions("2024-01-01"))


class EvaluateAndValidateTest(unittest.TestCase):
    def build_regulation(self, conditions, version=1, effective_from="2020-01-01"):
        return {
            "code": "AI_ACT",
            "name": "AI Act",
            "authority": "EC",
            "summary": "Summary",
            "source_url": "https://example.com",
            "version": version,
            "effective_from": effective_from,
            "repealed_on": None,
            "notes": "",
            "conditions": conditions,
        }

    def test_applicable_when_all_dimensions_match(self):
        profile = make_profile()
        regulation = self.build_regulation(
            {
                "jurisdictions_any": ["EU"],
                "markets_any": ["EU"],
                "industries_any": ["FINANCIAL_SERVICES"],
                "product_types_any": ["AI_SAAS", "AI_MODEL"],
                "company_sizes_any": ["SME", "MID"],
            }
        )
        result = server.evaluate_regulation(profile, regulation)
        self.assertTrue(result["applicable"])
        self.assertEqual(result["confidence"], 1.0)
        self.assertIn("In scope under v1", result["reason"])
        self.assertEqual(result["version"], 1)
        self.assertEqual(result["code"], "AI_ACT")

    def test_empty_conditions_apply_to_every_possible_market(self):
        profile = make_profile(markets=[])
        result = server.evaluate_regulation(profile, self.build_regulation({}))
        self.assertTrue(result["applicable"])
        self.assertEqual(result["confidence"], 1.0)

    def test_not_applicable_when_dimensions_miss(self):
        profile = make_profile(jurisdiction="US", markets=["US"], company_size="LARGE")
        regulation = self.build_regulation(
            {
                "jurisdictions_any": ["EU"],
                "markets_any": ["EU"],
                "industries_any": [],
                "product_types_any": [],
                "company_sizes_any": ["SME"],
            }
        )
        result = server.evaluate_regulation(profile, regulation)
        self.assertFalse(result["applicable"])
        self.assertEqual(result["confidence"], 0.4)
        self.assertIn("failed on jurisdiction, market, company_size", result["reason"])

    def test_markets_requires_at_least_one_overlap(self):
        profile = make_profile(markets=["EU", "US"])
        result = server.evaluate_regulation(
            profile, self.build_regulation({"markets_any": ["UK"]})
        )
        self.assertFalse(result["applicable"])
        self.assertFalse(result["applicable"] and result["confidence"] == 1.0)

    def test_validate_profile_accepts_valid_profile(self):
        self.assertEqual(server.validate_profile(make_profile()), [])

    def test_validate_profile_reports_missing_fields(self):
        errors = server.validate_profile({})
        self.assertEqual(
            errors,
            [
                "Missing required field: jurisdiction",
                "Missing required field: industry",
                "Missing required field: company_size",
                "Missing required field: product_type",
            ],
        )

    def test_validate_profile_reports_invalid_options(self):
        errors = server.validate_profile(
            make_profile(
                jurisdiction="MARS",
                industry="SPACE",
                company_size="TINY",
                product_type="ROCKET",
            )
        )
        self.assertIn("Invalid jurisdiction", errors)
        self.assertIn("Invalid industry", errors)
        self.assertIn("Invalid company size", errors)
        self.assertIn("Invalid product type", errors)

    def test_validate_profile_markets_and_date(self):
        self.assertEqual(
            server.validate_profile(make_profile(markets="EU")),
            ["Markets must be an array"],
        )
        self.assertEqual(
            server.validate_profile(make_profile(markets=["EU", "MARS"])),
            ["Invalid markets: MARS"],
        )
        self.assertEqual(
            server.validate_profile(make_profile(as_of_date="2024/01/01")),
            ["Invalid as_of_date format. Use YYYY-MM-DD"],
        )
        self.assertEqual(server.validate_profile(make_profile(as_of_date="")), [])

    def test_validate_profile_exemption_threshold_options(self):
        # Every company size and product type advertised in OPTIONS validates.
        for size in server.OPTIONS["company_sizes"]:
            for product_type in server.OPTIONS["product_types"]:
                self.assertEqual(
                    server.validate_profile(
                        make_profile(company_size=size["value"], product_type=product_type["value"])
                    ),
                    [],
                )


class AppHandlerHttpTest(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        self.seed(
            [
                make_item(
                    "AI_ACT",
                    versions=[
                        {
                            "version": 1,
                            "effective_from": "2020-01-01",
                            "repealed_on": "2022-01-01",
                            "status": "REPEALED",
                            "conditions": {"jurisdictions_any": ["EU"]},
                        },
                        {
                            "version": 2,
                            "effective_from": "2022-01-01",
                            "status": "ACTIVE",
                            "conditions": {
                                "jurisdictions_any": ["EU"],
                                "industries_any": ["FINANCIAL_SERVICES"],
                            },
                        },
                    ],
                )
            ]
        )
        parent = self

        class QuietHandler(server.AppHandler):
            def log_message(self, format, *args):  # noqa: A002
                parent.assertIsNotNone(format)

        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop_server)

    def stop_server(self):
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
        finally:
            conn.close()
        try:
            data = json.loads(raw.decode("utf-8")) if raw else None
        except json.JSONDecodeError:
            data = raw.decode("utf-8")
        return response.status, data

    def test_get_regulations(self):
        status, data = self.request("GET", "/api/regulations")
        self.assertEqual(status, 200)
        self.assertEqual(data["count"], 1)
        self.assertEqual(data["items"][0]["code"], "AI_ACT")
        self.assertEqual(data["items"][0]["version"], 2)
        self.assertEqual(data["items"][0]["effective_from"], "2022-01-01")

    def test_get_meta(self):
        status, data = self.request("GET", "/api/meta")
        self.assertEqual(status, 200)
        self.assertEqual(data["app_name"], "LexScope Global")
        self.assertEqual(data["supported_regulations"], 1)
        self.assertEqual(data["today"], date.today().isoformat())
        self.assertIn("jurisdictions", data["options"])

    def test_post_check_valid_and_invalid_profiles(self):
        status, data = self.request("POST", "/api/check", make_profile())
        self.assertEqual(status, 200)
        self.assertEqual(data["totals"], {
            "regulations_evaluated": 1,
            "applicable": 1,
            "not_applicable": 0,
        })
        self.assertEqual(data["applicable"][0]["code"], "AI_ACT")

        status, data = self.request("POST", "/api/check", {"jurisdiction": "EU"})
        self.assertEqual(status, 400)
        self.assertIn("Missing required field: industry", data["errors"])

        status, data = self.request(
            "POST", "/api/check", make_profile(jurisdiction="MARS")
        )
        self.assertEqual(status, 400)
        self.assertIn("Invalid jurisdiction", data["errors"])

    def test_post_check_as_of_date_selects_version(self):
        status, data = self.request(
            "POST", "/api/check", make_profile(as_of_date="2021-01-01", industry="MEDIA")
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["applicable"][0]["version"], 1)

        status, data = self.request(
            "POST", "/api/check", make_profile(as_of_date="2021-01-01")
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["totals"]["applicable"], 1)

    def test_post_admin_import_json_and_csv(self):
        item = make_item("GDPR")
        status, data = self.request(
            "POST",
            "/api/admin/import",
            {"format": "json", "data": json.dumps({"items": [item]})},
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["format"], "json")
        self.assertEqual(data["stats"], {
            "regulations_inserted": 1,
            "regulations_updated": 0,
            "versions_upserted": 1,
        })

        status, data = self.request("GET", "/api/regulations")
        self.assertEqual(data["count"], 2)

        csv_text = (
            CSV_HEADER
            + "\nGDPR,GDPR,EDPB,Summary,https://example.com,1,2018-05-25,,ACTIVE,,EU,,,,\n"
        )
        status, data = self.request(
            "POST", "/api/admin/import", {"format": "csv", "data": csv_text}
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["format"], "csv")
        self.assertEqual(data["stats"]["regulations_updated"], 1)
        self.assertEqual(data["stats"]["versions_upserted"], 1)

    def test_post_admin_import_bad_payload_returns_400(self):
        status, data = self.request(
            "POST", "/api/admin/import", {"format": "json", "data": "not-json"}
        )
        self.assertEqual(status, 400)
        self.assertIn("error", data)

        status, data = self.request(
            "POST", "/api/admin/import", {"format": "xml", "data": "[]"}
        )
        self.assertEqual(status, 400)
        self.assertIn("Unsupported import format", data["error"])

        status, data = self.request("POST", "/api/admin/import", {"format": "json"})
        self.assertEqual(status, 400)
        self.assertIn("data", data["error"])

    def test_invalid_json_body_and_unknown_routes(self):
        status, data = self.request(
            "POST", "/api/check", b"{", headers={"Content-Type": "application/json"}
        )
        self.assertEqual(status, 400)
        self.assertEqual(data, {"error": "Invalid JSON payload"})

        status, data = self.request("POST", "/api/does-not-exist", {})
        self.assertEqual(status, 404)
        self.assertEqual(data, {"error": "Not found"})

        status, data = self.request("GET", "/api/does-not-exist")
        self.assertNotIn(status, (500,))


if __name__ == "__main__":
    unittest.main()
