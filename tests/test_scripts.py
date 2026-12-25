import contextlib
import csv
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT / "scripts"
for path in (ROOT, SCRIPTS_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import export_current_catalog  # noqa: E402
import sync_regulations  # noqa: E402

CSV_HEADER = (
    "code,name,authority,summary,source_url,version,effective_from,repealed_on,"
    "status,notes,jurisdictions_any,markets_any,industries_any,product_types_any,company_sizes_any"
)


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
                "conditions": {"jurisdictions_any": ["eu"]},
            }
        ],
    }
    item.update(overrides)
    return item


def build_csv(rows):
    stream = io.StringIO()
    writer = csv.DictWriter(stream, fieldnames=CSV_HEADER.split(","))
    writer.writeheader()
    for row in rows:
        writer.writerow(row)
    return stream.getvalue()


class SyncRegulationsTest(unittest.TestCase):
    def test_parse_csv_records_groups_versions_and_splits_values(self):
        text = build_csv(
            [
                {
                    "code": "ai_act",
                    "name": "AI Act",
                    "authority": "EC",
                    "summary": "Scope, incl. high-risk",
                    "source_url": "https://example.com/ai",
                    "version": "1",
                    "effective_from": "2020-01-01",
                    "repealed_on": "",
                    "status": "active",
                    "notes": "Initial",
                    "jurisdictions_any": "EU|UK",
                    "markets_any": "eu, uk",
                    "industries_any": "",
                    "product_types_any": "AI_SAAS",
                    "company_sizes_any": "SME|MID",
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
                    "company_sizes_any": "",
                },
                {
                    "code": "",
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

        items = sync_regulations.parse_csv_records(text)

        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["code"], "AI_ACT")
        self.assertEqual(item["summary"], "Scope, incl. high-risk")
        self.assertEqual(len(item["versions"]), 2)
        v1, v2 = item["versions"]
        self.assertEqual(v1["status"], "ACTIVE")
        self.assertEqual(v1["conditions"]["jurisdictions_any"], ["EU", "UK"])
        self.assertEqual(v1["conditions"]["markets_any"], ["EU", "UK"])
        self.assertEqual(v1["conditions"]["company_sizes_any"], ["SME", "MID"])
        self.assertEqual(v2["version"], 2)
        self.assertEqual(v2["status"], "ACTIVE")
        self.assertIsNone(v2["repealed_on"])

    def test_parse_items_json_and_errors(self):
        self.assertEqual(sync_regulations.parse_items('[{"code":"A"}]', "json"), [{"code": "A"}])
        self.assertEqual(
            sync_regulations.parse_items('{"items":[{"code":"A"}]}', "json"), [{"code": "A"}]
        )
        with self.assertRaises(ValueError):
            sync_regulations.parse_items('"nope"', "json")
        with self.assertRaises(ValueError):
            sync_regulations.parse_items("", "yaml")

    def test_canonicalize_normalizes_conditions_and_skips_blank_codes(self):
        canon = sync_regulations.canonicalize(
            [
                make_item(code=" ai_act "),
                {"code": " ", "name": "Ignored"},
                make_item(
                    code="GDPR",
                    versions=[
                        {
                            "version": "2",
                            "effective_from": "2022-01-01",
                            "repealed_on": "2024-01-01",
                            "status": "repealed",
                            "notes": "old",
                            "conditions": {"markets_any": [" eu"]},
                        }
                    ],
                ),
            ]
        )
        self.assertEqual([c["code"] for c in canon], ["AI_ACT", "GDPR"])
        self.assertEqual(canon[0]["versions"][0]["conditions"]["jurisdictions_any"], ["EU"])
        self.assertEqual(canon[1]["versions"][0]["status"], "REPEALED")
        self.assertEqual(canon[1]["versions"][0]["conditions"]["markets_any"], ["EU"])
        self.assertEqual(canon[1]["versions"][0]["repealed_on"], "2024-01-01")

    def test_sync_merges_enabled_sources_and_ignores_disabled(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            json_source = tmp_path / "source.json"
            json_source.write_text(
                json.dumps({"items": [make_item("ZETA")]}), encoding="utf-8"
            )
            csv_source = tmp_path / "source.csv"
            csv_source.write_text(
                build_csv(
                    [
                        {
                            "code": "ALPHA",
                            "name": "Alpha",
                            "authority": "Reg",
                            "summary": "s",
                            "source_url": "https://example.com",
                            "version": "1",
                            "effective_from": "2020-01-01",
                            "repealed_on": "",
                            "status": "ACTIVE",
                            "notes": "",
                            "jurisdictions_any": "EU",
                            "markets_any": "",
                            "industries_any": "",
                            "product_types_any": "",
                            "company_sizes_any": "",
                        }
                    ]
                ),
                encoding="utf-8",
            )
            disabled_source = tmp_path / "disabled.json"
            disabled_source.write_text(
                json.dumps([make_item("DISABLED")]), encoding="utf-8"
            )

            registry = tmp_path / "sources.json"
            registry.write_text(
                json.dumps(
                    [
                        {"name": "json", "format": "json", "location": str(json_source)},
                        {"name": "csv", "format": "csv", "location": str(csv_source)},
                        {
                            "name": "off",
                            "format": "json",
                            "location": str(disabled_source),
                            "enabled": False,
                        },
                        {"name": "empty-location", "format": "json", "location": ""},
                    ]
                ),
                encoding="utf-8",
            )
            output = tmp_path / "out.json"

            stats = sync_regulations.sync(registry, output)

            self.assertEqual(stats["sources_processed"], 2)
            self.assertEqual(stats["regulations_written"], 2)
            payload = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(payload["source_count"], 2)
            self.assertEqual(payload["source_registry"], str(registry))
            self.assertTrue(payload["generated_at"].endswith("Z"))
            self.assertEqual([r["code"] for r in payload["regulations"]], ["ALPHA", "ZETA"])

    def test_sync_later_source_overrides_same_code(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            first = tmp_path / "first.json"
            second = tmp_path / "second.json"
            first.write_text(json.dumps([make_item("AI_ACT", name="Original")]), encoding="utf-8")
            second.write_text(json.dumps([make_item("AI_ACT", name="Override")]), encoding="utf-8")
            registry = tmp_path / "sources.json"
            registry.write_text(
                json.dumps(
                    [
                        {"format": "json", "location": str(first)},
                        {"format": "json", "location": str(second)},
                    ]
                ),
                encoding="utf-8",
            )
            output = tmp_path / "out.json"

            sync_regulations.sync(registry, output)

            payload = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(len(payload["regulations"]), 1)
            self.assertEqual(payload["regulations"][0]["name"], "Override")

    def test_load_sources_requires_array(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sources.json"
            path.write_text("{}", encoding="utf-8")
            with self.assertRaises(ValueError):
                sync_regulations.load_sources(path)


class ExportCurrentCatalogTest(unittest.TestCase):
    def test_normalize_list(self):
        self.assertEqual(export_current_catalog.normalize_list(None), [])
        self.assertEqual(export_current_catalog.normalize_list([" eu ", "", "uk"]), ["EU", "UK"])
        self.assertEqual(export_current_catalog.normalize_list(" us "), ["US"])

    def test_normalize_conditions(self):
        result = export_current_catalog.normalize_conditions(
            {"jurisdictions_any": ["eu"], "markets_any": " uk ", "industries_any": None}
        )
        self.assertEqual(result["jurisdictions_any"], ["EU"])
        self.assertEqual(result["markets_any"], ["UK"])
        self.assertEqual(result["industries_any"], [])
        self.assertEqual(result["product_types_any"], [])
        self.assertEqual(result["company_sizes_any"], [])

    def test_canonicalize_builds_versions_and_skips_blank_codes(self):
        canon = export_current_catalog.canonicalize(
            [
                make_item("ai_act"),
                {"code": ""},
                {
                    "code": "legacy",
                    "name": "Legacy",
                    "authority": "Auth",
                    "summary": "s",
                    "source_url": "u",
                    "version": 3,
                    "effective_from": "2021-01-01",
                    "repealed_on": "2023-01-01",
                    "status": "repealed",
                    "conditions": {"jurisdictions_any": " eu "},
                },
            ]
        )
        self.assertEqual([c["code"] for c in canon], ["AI_ACT", "LEGACY"])
        legacy = canon[1]
        self.assertEqual(legacy["versions"][0]["version"], 3)
        self.assertEqual(legacy["versions"][0]["status"], "REPEALED")
        self.assertEqual(legacy["versions"][0]["repealed_on"], "2023-01-01")
        self.assertEqual(legacy["versions"][0]["conditions"]["jurisdictions_any"], ["EU"])

    def test_main_merges_seed_and_auto_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            seed = tmp_path / "seed.json"
            auto = tmp_path / "auto.json"
            out = tmp_path / "master.json"
            seed.write_text(
                json.dumps(
                    [
                        make_item("AI_ACT", name="Seed"),
                        make_item("GDPR", name="GDPR"),
                    ]
                ),
                encoding="utf-8",
            )
            auto.write_text(
                json.dumps({"regulations": [make_item("AI_ACT", name="Auto"), make_item("DSA")]}),
                encoding="utf-8",
            )

            with mock.patch.object(export_current_catalog, "SEED", seed), mock.patch.object(
                export_current_catalog, "AUTO", auto
            ), mock.patch.object(export_current_catalog, "OUT", out), contextlib.redirect_stdout(
                io.StringIO()
            ):
                export_current_catalog.main()

            payload = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(payload["regulation_count"], 3)
            self.assertEqual(
                [item["code"] for item in payload["items"]], ["AI_ACT", "DSA", "GDPR"]
            )
            self.assertEqual(
                {item["code"]: item["name"] for item in payload["items"]}["AI_ACT"], "Auto"
            )

    def test_main_handles_missing_auto_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            seed = tmp_path / "seed.json"
            out = tmp_path / "master.json"
            seed.write_text(json.dumps([make_item("SOLO")]), encoding="utf-8")

            with mock.patch.object(export_current_catalog, "SEED", seed), mock.patch.object(
                export_current_catalog, "AUTO", tmp_path / "missing.json"
            ), mock.patch.object(export_current_catalog, "OUT", out), contextlib.redirect_stdout(
                io.StringIO()
            ):
                export_current_catalog.main()

            payload = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(payload["regulation_count"], 1)
            self.assertEqual(payload["items"][0]["code"], "SOLO")


class CaptureConfigTest(unittest.TestCase):
    def test_capture_config_is_valid(self):
        config = json.loads((ROOT / "capture-config.json").read_text(encoding="utf-8"))
        self.assertTrue(config["baseUrl"].startswith("http"))
        crawl_enabled = bool(config.get("crawl", {}).get("enabled"))
        scenarios_ok = isinstance(config.get("scenarios"), list) and len(config["scenarios"]) > 0
        self.assertTrue(crawl_enabled or scenarios_ok)


if __name__ == "__main__":
    unittest.main()
