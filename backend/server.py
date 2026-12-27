#!/usr/bin/env python3
import csv
import io
import json
import os
import sqlite3
from datetime import date, datetime
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
FRONTEND_DIR = ROOT / "frontend"
DB_PATH = DATA_DIR / "regulations.db"
SEED_PATH = DATA_DIR / "regulations.seed.json"

# Request hardening limits.
MAX_BODY_BYTES = int(os.environ.get("LEXSCOPE_MAX_BODY_BYTES", 1_000_000))
MAX_IMPORT_ITEMS = int(os.environ.get("LEXSCOPE_MAX_IMPORT_ITEMS", 5_000))

OPTIONS = {
    "jurisdictions": [
        {"value": "EU", "label": "European Union"},
        {"value": "UK", "label": "United Kingdom"},
        {"value": "US", "label": "United States"},
        {"value": "SG", "label": "Singapore"},
        {"value": "UAE", "label": "United Arab Emirates"},
        {"value": "IN", "label": "India"},
        {"value": "CA", "label": "Canada"},
        {"value": "AU", "label": "Australia"},
        {"value": "JP", "label": "Japan"},
        {"value": "BR", "label": "Brazil"},
        {"value": "SA", "label": "Saudi Arabia"},
    ],
    "industries": [
        {"value": "TECHNOLOGY", "label": "Technology"},
        {"value": "ECOMMERCE", "label": "E-commerce / Marketplace"},
        {"value": "FINANCIAL_SERVICES", "label": "Financial Services"},
        {"value": "INSURANCE", "label": "Insurance"},
        {"value": "HEALTHCARE", "label": "Healthcare"},
        {"value": "MEDIA", "label": "Media"},
        {"value": "MANUFACTURING", "label": "Manufacturing"},
        {"value": "ENERGY", "label": "Energy"},
        {"value": "TELECOM", "label": "Telecommunications"},
        {"value": "EDTECH", "label": "Education Technology"},
        {"value": "PUBLIC_SECTOR", "label": "Public Sector"},
        {"value": "GAMING", "label": "Gaming"},
    ],
    "entity_types": [
        {"value": "PRIVATE_COMPANY", "label": "Private company"},
        {"value": "PUBLIC_COMPANY", "label": "Public company"},
        {"value": "STARTUP", "label": "Startup"},
        {"value": "BANK", "label": "Bank"},
        {"value": "INSURER", "label": "Insurer"},
        {"value": "PAYMENT_INSTITUTION", "label": "Payment institution"},
        {"value": "VASP", "label": "Virtual asset service provider"},
        {"value": "MARKETPLACE_OPERATOR", "label": "Marketplace operator"},
    ],
    "company_sizes": [
        {"value": "MICRO", "label": "Micro (<10 employees)"},
        {"value": "SME", "label": "SME (10-249 employees)"},
        {"value": "MID", "label": "Mid-Market (250-999 employees)"},
        {"value": "LARGE", "label": "Large (1,000-4,999 employees)"},
        {"value": "ENTERPRISE", "label": "Enterprise (5,000+ employees)"},
    ],
    "product_types": [
        {"value": "AI_MODEL", "label": "AI foundation model"},
        {"value": "AI_SAAS", "label": "AI SaaS application"},
        {"value": "AI_EMBEDDED", "label": "AI-enabled physical product"},
        {"value": "DIGITAL_PLATFORM", "label": "Digital platform"},
        {"value": "SOCIAL_PLATFORM", "label": "Social platform"},
        {"value": "SEARCH_SERVICE", "label": "Search service"},
        {"value": "MARKETPLACE", "label": "Marketplace"},
        {"value": "SAAS", "label": "General SaaS"},
        {"value": "MOBILE_APP", "label": "Mobile app"},
        {"value": "IOT_DEVICE", "label": "IoT device"},
        {"value": "FINANCIAL_SERVICE", "label": "Financial service"},
        {"value": "INVESTMENT_PRODUCT", "label": "Investment product"},
        {"value": "INSURANCE_PRODUCT", "label": "Insurance product"},
        {"value": "HEALTH_TECH", "label": "Health-tech solution"},
        {"value": "PAYMENTS", "label": "Payments service"},
        {"value": "CRYPTO_ASSET", "label": "Crypto-asset service"},
    ],
}


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _table_columns(conn: sqlite3.Connection, table: str) -> List[str]:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return [row["name"] for row in rows]


def _migrate_legacy_if_needed(conn: sqlite3.Connection) -> None:
    cols = _table_columns(conn, "regulations")
    if not cols or "conditions_json" not in cols:
        return

    legacy_rows = conn.execute(
        "SELECT code, name, authority, summary, source_url, conditions_json, created_at, updated_at FROM regulations"
    ).fetchall()

    conn.execute("ALTER TABLE regulations RENAME TO regulations_legacy")
    _create_tables(conn)

    for row in legacy_rows:
        conn.execute(
            """
            INSERT OR REPLACE INTO regulations (code, name, authority, summary, source_url, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
            """,
            (
                row["code"],
                row["name"],
                row["authority"],
                row["summary"],
                row["source_url"],
                row["created_at"],
                row["updated_at"],
            ),
        )
        conn.execute(
            """
            INSERT OR REPLACE INTO regulation_versions
            (code, version, effective_from, repealed_on, status, conditions_json, notes)
            VALUES (?, 1, '2020-01-01', NULL, 'ACTIVE', ?, 'Migrated from legacy schema')
            """,
            (row["code"], row["conditions_json"]),
        )


def _create_tables(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS regulations (
            code TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            authority TEXT NOT NULL,
            summary TEXT NOT NULL,
            source_url TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS regulation_versions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL,
            version INTEGER NOT NULL,
            effective_from TEXT NOT NULL,
            repealed_on TEXT,
            status TEXT NOT NULL DEFAULT 'ACTIVE',
            conditions_json TEXT NOT NULL,
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(code, version),
            FOREIGN KEY(code) REFERENCES regulations(code)
        )
        """
    )


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = _connect()
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS regulations (
                code TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                authority TEXT NOT NULL,
                summary TEXT NOT NULL,
                source_url TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        _migrate_legacy_if_needed(conn)
        _create_tables(conn)

        seed_data = json.loads(SEED_PATH.read_text(encoding="utf-8"))
        import_regulations(conn, seed_data)

        conn.commit()
    finally:
        conn.close()


def parse_date(value: Any) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return datetime.strptime(str(value), "%Y-%m-%d").date()


def normalize_conditions(conditions: Dict[str, Any]) -> Dict[str, List[str]]:
    keys = [
        "jurisdictions_any",
        "markets_any",
        "industries_any",
        "product_types_any",
        "company_sizes_any",
    ]
    normalized: Dict[str, List[str]] = {}
    for key in keys:
        raw = conditions.get(key, [])
        if raw is None:
            normalized[key] = []
        elif isinstance(raw, list):
            normalized[key] = [str(v).strip().upper() for v in raw if str(v).strip()]
        else:
            normalized[key] = [str(raw).strip().upper()] if str(raw).strip() else []
    # Preserve optional rule modifiers when present (thresholds / exemptions /
    # entity-type scope) so the API evaluator matches the browser engine.
    if "thresholds" in conditions:
        normalized["thresholds"] = _normalize_thresholds(conditions.get("thresholds"))
    if "exemptions" in conditions:
        normalized["exemptions"] = _normalize_exemptions(conditions.get("exemptions"))
    if "entity_types_any" in conditions:
        normalized["entity_types_any"] = normalize_conditions_list(conditions.get("entity_types_any"))
    return normalized


def normalize_conditions_list(raw: Any) -> List[str]:
    if raw is None:
        return []
    if isinstance(raw, list):
        return [str(v).strip().upper() for v in raw if str(v).strip()]
    return [str(raw).strip().upper()] if str(raw).strip() else []


def _normalize_thresholds(raw: Any) -> Dict[str, Optional[float]]:
    raw = raw if isinstance(raw, dict) else {}
    keys = (
        "min_annual_revenue_usd",
        "max_annual_revenue_usd",
        "min_annual_turnover_usd",
        "max_annual_turnover_usd",
        "min_monthly_active_users",
        "max_monthly_active_users",
    )
    out: Dict[str, Optional[float]] = {}
    for key in keys:
        value = raw.get(key)
        if value is None or value == "":
            out[key] = None
            continue
        try:
            out[key] = float(value) if "." in str(value) else int(value)
        except (TypeError, ValueError):
            out[key] = None
    return out


def _normalize_exemptions(raw: Any) -> Dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    thresholds = _normalize_thresholds(raw)
    return {
        "company_sizes_any": normalize_conditions_list(raw.get("company_sizes_any")),
        "entity_types_any": normalize_conditions_list(raw.get("entity_types_any")),
        "max_annual_revenue_usd": thresholds["max_annual_revenue_usd"],
        "max_annual_turnover_usd": thresholds["max_annual_turnover_usd"],
        "max_monthly_active_users": thresholds["max_monthly_active_users"],
    }


# Mirrors BRANCH_RULES in engine.js so the Python API and the browser engine
# agree on forced-inclusion screening rules.
BRANCH_RULES = [
    {
        "id": "UK_FINANCIAL_PAYMENTS_FORCE_PSR",
        "when": {"jurisdiction": "UK", "industry": "FINANCIAL_SERVICES", "product_type": "PAYMENTS"},
        "force_include_codes": ["UK_PSR_2017"],
        "explanation": "UK payments activity in financial services triggers explicit Payment Services Regulations screening.",
    },
    {
        "id": "EU_FINANCIAL_FORCE_MIFID",
        "when": {"jurisdiction": "EU", "industry": "FINANCIAL_SERVICES"},
        "force_include_codes": ["EU_MIFID_II"],
        "explanation": "EU financial services entities must be screened against MiFID II investment regulation.",
    },
    {
        "id": "US_HEALTHCARE_FORCE_HIPAA",
        "when": {"jurisdiction": "US", "industry": "HEALTHCARE"},
        "force_include_codes": ["US_HIPAA"],
        "explanation": "US healthcare entities must comply with HIPAA patient data protection rules.",
    },
    {
        "id": "US_FINANCIAL_PAYMENTS_FORCE_GLBA",
        "when": {"jurisdiction": "US", "industry": "FINANCIAL_SERVICES", "product_type": "PAYMENTS"},
        "force_include_codes": ["US_GLBA"],
        "explanation": "US financial services with payments activity triggers Gramm-Leach-Bliley Act screening.",
    },
    {
        "id": "EU_INSURANCE_FORCE_SOLVENCY",
        "when": {"jurisdiction": "EU", "industry": "INSURANCE"},
        "force_include_codes": ["EU_SOLVENCY_II"],
        "explanation": "EU insurance entities must be screened against Solvency II prudential requirements.",
    },
    {
        "id": "IN_FINANCIAL_PAYMENTS_FORCE_PSS",
        "when": {"jurisdiction": "IN", "industry": "FINANCIAL_SERVICES", "product_type": "PAYMENTS"},
        "force_include_codes": ["IN_PSS_ACT"],
        "explanation": "Indian financial services with payments activity triggers Payment and Settlement Systems Act screening.",
    },
    {
        "id": "UK_FINANCIAL_FORCE_CONSUMER_DUTY",
        "when": {"jurisdiction": "UK", "industry": "FINANCIAL_SERVICES"},
        "force_include_codes": ["UK_CONSUMER_DUTY"],
        "explanation": "UK financial services entities must be screened against FCA Consumer Duty requirements.",
    },
]

REQUIRED_ITEM_FIELDS = ("code", "name", "authority", "summary", "source_url")


def _conditions_with_modifiers(version: Dict[str, Any]) -> Dict[str, Any]:
    conditions = dict(version.get("conditions") or {})
    for key in ("thresholds", "exemptions", "entity_types_any"):
        if version.get(key) is not None:
            conditions[key] = version.get(key)
    return normalize_conditions(conditions)


def canonical_item(raw: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raise ValueError("Each import item must be a JSON object")
    missing = [field for field in REQUIRED_ITEM_FIELDS if field not in raw]
    if missing:
        raise ValueError(f"Import item missing required field(s): {', '.join(missing)}")

    base = {
        "code": str(raw["code"]).strip().upper(),
        "name": str(raw["name"]).strip(),
        "authority": str(raw["authority"]).strip(),
        "summary": str(raw["summary"]).strip(),
        "source_url": str(raw["source_url"]).strip(),
    }
    if not base["code"]:
        raise ValueError("Import item 'code' must not be empty")
    if not base["name"]:
        raise ValueError(f"Import item {base['code']} 'name' must not be empty")

    versions = raw.get("versions")
    if versions is None:
        versions = [
            {
                "version": int(raw.get("version", 1)),
                "effective_from": str(raw.get("effective_from", "2020-01-01")),
                "repealed_on": raw.get("repealed_on"),
                "status": str(raw.get("status", "ACTIVE")).upper(),
                "notes": raw.get("notes", ""),
                "conditions": raw.get("conditions", {}),
            }
        ]

    if not isinstance(versions, list) or not versions:
        raise ValueError(f"Regulation {base['code']} must define at least one version")

    cleaned_versions = []
    for version in versions:
        if not isinstance(version, dict):
            raise ValueError(f"Regulation {base['code']} version entries must be objects")
        effective_from = str(version.get("effective_from", "2020-01-01"))
        parse_date(effective_from)

        repealed_on = version.get("repealed_on")
        if repealed_on:
            parse_date(str(repealed_on))

        cleaned_versions.append(
            {
                "version": int(version.get("version", 1)),
                "effective_from": effective_from,
                "repealed_on": str(repealed_on) if repealed_on else None,
                "status": str(version.get("status", "ACTIVE")).upper(),
                "notes": str(version.get("notes", "")).strip(),
                "conditions": _conditions_with_modifiers(version),
            }
        )

    base["versions"] = cleaned_versions
    return base


def parse_csv_import(text: str) -> List[Dict[str, Any]]:
    if not isinstance(text, str):
        raise ValueError("CSV import data must be a string")
    reader = csv.DictReader(io.StringIO(text))
    buckets: Dict[str, Dict[str, Any]] = {}

    for row in reader:
        code = str(row.get("code", "")).strip().upper()
        if not code:
            continue

        item = buckets.get(code)
        if item is None:
            item = {
                "code": code,
                "name": str(row.get("name", "")).strip(),
                "authority": str(row.get("authority", "")).strip(),
                "summary": str(row.get("summary", "")).strip(),
                "source_url": str(row.get("source_url", "")).strip(),
                "versions": [],
            }
            buckets[code] = item

        def split_multi(raw: str) -> List[str]:
            text_value = str(raw or "").replace("|", ",")
            return [part.strip().upper() for part in text_value.split(",") if part.strip()]

        try:
            version_number = int(str(row.get("version", "1") or 1).strip())
        except ValueError as err:
            raise ValueError(f"Invalid version number for {code}: {row.get('version')!r}") from err

        item["versions"].append(
            {
                "version": version_number,
                "effective_from": str(row.get("effective_from", "2020-01-01") or "2020-01-01"),
                "repealed_on": str(row.get("repealed_on", "") or "").strip() or None,
                "status": str(row.get("status", "ACTIVE") or "ACTIVE").upper(),
                "notes": str(row.get("notes", "") or "").strip(),
                "conditions": {
                    "jurisdictions_any": split_multi(row.get("jurisdictions_any", "")),
                    "markets_any": split_multi(row.get("markets_any", "")),
                    "industries_any": split_multi(row.get("industries_any", "")),
                    "product_types_any": split_multi(row.get("product_types_any", "")),
                    "company_sizes_any": split_multi(row.get("company_sizes_any", "")),
                },
            }
        )

    return list(buckets.values())


def import_regulations(conn: sqlite3.Connection, raw_items: List[Dict[str, Any]]) -> Dict[str, int]:
    inserted = 0
    updated = 0
    versions_upserted = 0

    for raw in raw_items:
        item = canonical_item(raw)

        exists = conn.execute("SELECT code FROM regulations WHERE code = ?", (item["code"],)).fetchone()

        conn.execute(
            """
            INSERT INTO regulations (code, name, authority, summary, source_url)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(code) DO UPDATE SET
                name = excluded.name,
                authority = excluded.authority,
                summary = excluded.summary,
                source_url = excluded.source_url,
                updated_at = CURRENT_TIMESTAMP
            """,
            (
                item["code"],
                item["name"],
                item["authority"],
                item["summary"],
                item["source_url"],
            ),
        )
        if exists:
            updated += 1
        else:
            inserted += 1

        for version in item["versions"]:
            conn.execute(
                """
                INSERT INTO regulation_versions
                (code, version, effective_from, repealed_on, status, conditions_json, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(code, version) DO UPDATE SET
                    effective_from = excluded.effective_from,
                    repealed_on = excluded.repealed_on,
                    status = excluded.status,
                    conditions_json = excluded.conditions_json,
                    notes = excluded.notes,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (
                    item["code"],
                    version["version"],
                    version["effective_from"],
                    version["repealed_on"],
                    version["status"],
                    json.dumps(version["conditions"]),
                    version["notes"],
                ),
            )
            versions_upserted += 1

    return {
        "regulations_inserted": inserted,
        "regulations_updated": updated,
        "versions_upserted": versions_upserted,
    }


def _load_conditions(raw: Any) -> Dict[str, List[str]]:
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, json.JSONDecodeError):
        parsed = {}
    if not isinstance(parsed, dict):
        parsed = {}
    return normalize_conditions(parsed)


def list_regulation_versions(as_of_date: Optional[str] = None) -> List[Dict[str, Any]]:
    conn = _connect()
    try:
        sql = (
            """
            SELECT
                r.code,
                r.name,
                r.authority,
                r.summary,
                r.source_url,
                rv.version,
                rv.effective_from,
                rv.repealed_on,
                rv.status,
                rv.notes,
                rv.conditions_json
            FROM regulations r
            JOIN regulation_versions rv ON rv.code = r.code
            """
        )

        rows = conn.execute(sql).fetchall()
        by_code: Dict[str, List[sqlite3.Row]] = {}
        for row in rows:
            by_code.setdefault(row["code"], []).append(row)

        selected = []
        cutoff = parse_date(as_of_date) if as_of_date else date.today()

        for code_rows in by_code.values():
            candidates = []
            for row in code_rows:
                start = parse_date(row["effective_from"])
                end = parse_date(row["repealed_on"]) if row["repealed_on"] else None
                if start <= cutoff and (end is None or cutoff < end):
                    candidates.append(row)

            if not candidates:
                continue

            row = sorted(candidates, key=lambda r: r["version"], reverse=True)[0]
            selected.append(
                {
                    "code": row["code"],
                    "name": row["name"],
                    "authority": row["authority"],
                    "summary": row["summary"],
                    "source_url": row["source_url"],
                    "version": row["version"],
                    "effective_from": row["effective_from"],
                    "repealed_on": row["repealed_on"],
                    "status": row["status"],
                    "notes": row["notes"],
                    "conditions": _load_conditions(row["conditions_json"]),
                }
            )

        return sorted(selected, key=lambda item: item["name"])
    finally:
        conn.close()


def parse_import_payload(payload: Dict[str, Any]) -> Tuple[List[Dict[str, Any]], str]:
    fmt = str(payload.get("format", "json")).lower()
    raw_data = payload.get("data")

    if not isinstance(raw_data, str):
        raise ValueError("Import payload requires string field 'data'")

    if fmt == "json":
        decoded = json.loads(raw_data)
        if isinstance(decoded, dict):
            decoded = decoded.get("items", [])
        if not isinstance(decoded, list):
            raise ValueError("JSON import must be a list or {items:[...]}")
        if len(decoded) > MAX_IMPORT_ITEMS:
            raise ValueError(f"Import exceeds the maximum of {MAX_IMPORT_ITEMS} items")
        return decoded, "json"

    if fmt == "csv":
        items = parse_csv_import(raw_data)
        if len(items) > MAX_IMPORT_ITEMS:
            raise ValueError(f"Import exceeds the maximum of {MAX_IMPORT_ITEMS} items")
        return items, "csv"

    raise ValueError("Unsupported import format. Use 'json' or 'csv'.")


def matches_rule(value: str, allowed: List[str]) -> bool:
    return not allowed or value in allowed


def branch_forced_codes(profile: Dict[str, Any]) -> Dict[str, str]:
    """Return {code: explanation} for branch rules matching the profile."""
    forced: Dict[str, str] = {}
    for rule in BRANCH_RULES:
        if all(profile.get(key) == value for key, value in rule["when"].items()):
            for code in rule["force_include_codes"]:
                forced[code] = rule["explanation"]
    return forced


def evaluate_regulation(
    profile: Dict[str, Any],
    regulation: Dict[str, Any],
    forced_codes: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    c = regulation["conditions"]
    version = regulation

    # Market-based regulations apply via served markets even when the home
    # jurisdiction differs (extraterritorial reach), matching the JS engine.
    home_jur_match = matches_rule(profile["jurisdiction"], c.get("jurisdictions_any", []))
    markets_any = c.get("markets_any", [])
    markets_overlap = bool(markets_any) and any(m in markets_any for m in profile.get("markets", []))
    jurisdiction_in_scope = home_jur_match or (bool(markets_any) and markets_overlap)

    checks = {
        "jurisdiction": jurisdiction_in_scope,
        "market": markets_overlap if markets_any else True,
        "industry": matches_rule(profile["industry"], c.get("industries_any", [])),
        "product_type": matches_rule(profile["product_type"], c.get("product_types_any", [])),
        "company_size": matches_rule(profile["company_size"], c.get("company_sizes_any", [])),
    }

    entity_types = c.get("entity_types_any") or version.get("entity_types_any") or []
    if entity_types:
        checks["entity_type"] = profile.get("entity_type") in entity_types

    thresholds = c.get("thresholds") or version.get("thresholds") or {}
    threshold_fields = (
        ("annual_revenue_usd", "min_annual_revenue_usd", "max_annual_revenue_usd"),
        ("annual_turnover_usd", "min_annual_turnover_usd", "max_annual_turnover_usd"),
        ("monthly_active_users", "min_monthly_active_users", "max_monthly_active_users"),
    )
    for field, min_key, max_key in threshold_fields:
        minimum = thresholds.get(min_key)
        maximum = thresholds.get(max_key)
        if minimum is None and maximum is None:
            continue
        value = profile.get(field)
        if value is None:
            continue
        if (minimum is not None and value < minimum) or (maximum is not None and value > maximum):
            checks[field] = False
        else:
            checks[field] = True

    exemptions = c.get("exemptions") or version.get("exemptions") or {}
    exempted = False
    exemption_rules = []
    if exemptions.get("company_sizes_any"):
        exemption_rules.append(profile["company_size"] in exemptions["company_sizes_any"])
    if exemptions.get("entity_types_any"):
        exemption_rules.append(profile.get("entity_type") in exemptions["entity_types_any"])
    for field, max_key in (
        ("annual_revenue_usd", "max_annual_revenue_usd"),
        ("annual_turnover_usd", "max_annual_turnover_usd"),
        ("monthly_active_users", "max_monthly_active_users"),
    ):
        limit = exemptions.get(max_key)
        if limit is not None:
            value = profile.get(field)
            exemption_rules.append(value is not None and value <= limit)
    # Only treat as exempt when the regulation configures an exemption and all
    # configured criteria are met (mirrors engine.js).
    has_exemption_criteria = bool(
        exemptions.get("company_sizes_any")
        or exemptions.get("entity_types_any")
        or any(exemptions.get(k) is not None for k in (
            "max_annual_revenue_usd", "max_annual_turnover_usd", "max_monthly_active_users"))
    )
    if has_exemption_criteria and exemption_rules and all(exemption_rules):
        exempted = True

    applicable = all(checks.values()) and not exempted
    branch_applied = False
    if not applicable and forced_codes and regulation["code"] in forced_codes:
        applicable = True
        branch_applied = True
    met = [k for k, v in checks.items() if v]
    not_met = [k for k, v in checks.items() if not v]

    if branch_applied:
        reason = (
            f"In scope via conditional branch logic (v{regulation['version']}): "
            f"{forced_codes[regulation['code']]}"
        )
    elif exempted:
        reason = (
            f"Not in scope under v{regulation['version']} (effective {regulation['effective_from']}): "
            f"an exemption carve-out was triggered for this profile."
        )
    elif applicable:
        reason = (
            f"In scope under v{regulation['version']} (effective {regulation['effective_from']}). "
            f"Matched dimensions: {', '.join(met)}."
        )
    else:
        reason = (
            f"Not in scope under v{regulation['version']} (effective {regulation['effective_from']}): failed on {', '.join(not_met)}. "
            f"Matched dimensions: {', '.join(met)}."
        )

    return {
        "code": regulation["code"],
        "name": regulation["name"],
        "authority": regulation["authority"],
        "summary": regulation["summary"],
        "source_url": regulation["source_url"],
        "applicable": applicable,
        "reason": reason,
        "confidence": round(len(met) / len(checks), 2) if checks else 1.0,
        "version": regulation["version"],
        "effective_from": regulation["effective_from"],
        "repealed_on": regulation["repealed_on"],
        "notes": regulation.get("notes", ""),
    }


def validate_profile(profile: Dict[str, Any]) -> List[str]:
    errors = []

    def valid(option_name: str, value: str) -> bool:
        values = {item["value"] for item in OPTIONS[option_name]}
        return value in values

    for key in ["jurisdiction", "industry", "company_size", "product_type"]:
        if not profile.get(key):
            errors.append(f"Missing required field: {key}")
        elif not isinstance(profile.get(key), str):
            errors.append(f"Field {key} must be a string")
        elif not valid({"jurisdiction": "jurisdictions", "industry": "industries",
                        "company_size": "company_sizes", "product_type": "product_types"}[key],
                       profile[key]):
            errors.append({
                "jurisdiction": "Invalid jurisdiction",
                "industry": "Invalid industry",
                "company_size": "Invalid company size",
                "product_type": "Invalid product type",
            }[key])


    markets = profile.get("markets") or []
    if not isinstance(markets, list):
        errors.append("Markets must be an array")
    else:
        valid_markets = {item["value"] for item in OPTIONS["jurisdictions"]}
        bad = [str(m) for m in markets if not isinstance(m, str) or m not in valid_markets]
        if bad:
            errors.append(f"Invalid markets: {', '.join(bad)}")

    for numeric_key in ("annual_revenue_usd", "annual_turnover_usd", "monthly_active_users", "entity_type"):
        value = profile.get(numeric_key)
        if value is None or value == "":
            continue
        if numeric_key == "entity_type":
            allowed_entity_types = {item["value"] for item in OPTIONS["entity_types"]}
            if not isinstance(value, str) or value not in allowed_entity_types:
                errors.append(f"Invalid entity type: {value}")
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
            errors.append(f"Field {numeric_key} must be a non-negative number")

    as_of_date = profile.get("as_of_date")
    if as_of_date:
        if not isinstance(as_of_date, str):
            errors.append("Invalid as_of_date format. Use YYYY-MM-DD")
        else:
            try:
                parse_date(as_of_date)
            except ValueError:
                errors.append("Invalid as_of_date format. Use YYYY-MM-DD")

    return errors


class AppHandler(SimpleHTTPRequestHandler):
    """Static frontend + JSON API handler.

    Only JSON APIs are exposed; static files are confined to FRONTEND_DIR by
    SimpleHTTPRequestHandler.translate_path, and responses carry hardening
    headers. The server binds to 127.0.0.1 (local use only).
    """

    server_version = "LexScope"
    sys_version = ""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(FRONTEND_DIR), **kwargs)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; "
            "script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
        )
        super().end_headers()

    def _json_response(self, status: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _request_path(self) -> str:
        return urlsplit(self.path).path

    def do_GET(self):  # noqa: N802
        path = self._request_path()

        if path == "/api/meta":
            regulations = list_regulation_versions()
            return self._json_response(
                HTTPStatus.OK,
                {
                    "app_name": "LexScope Global",
                    "supported_regulations": len(regulations),
                    "options": OPTIONS,
                    "today": date.today().isoformat(),
                },
            )

        if path == "/api/regulations":
            regulations = list_regulation_versions()
            return self._json_response(
                HTTPStatus.OK,
                {
                    "count": len(regulations),
                    "items": [
                        {
                            "code": r["code"],
                            "name": r["name"],
                            "authority": r["authority"],
                            "summary": r["summary"],
                            "source_url": r["source_url"],
                            "version": r["version"],
                            "effective_from": r["effective_from"],
                            "repealed_on": r["repealed_on"],
                        }
                        for r in regulations
                    ],
                },
            )

        if path.startswith("/api/"):
            return self._json_response(HTTPStatus.NOT_FOUND, {"error": "Not found"})

        return super().do_GET()

    def _read_json_body(self) -> Optional[Tuple[Optional[Dict[str, Any]], Optional[Tuple[int, Dict[str, Any]]]]]:
        raw_length = self.headers.get("Content-Length", "0")
        try:
            content_len = int(raw_length)
        except (TypeError, ValueError):
            return None, (HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length header"})
        if content_len < 0:
            return None, (HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length header"})
        if content_len > MAX_BODY_BYTES:
            return None, (
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                {"error": f"Request body exceeds {MAX_BODY_BYTES} bytes"},
            )
        body = self.rfile.read(content_len) if content_len else b""

        try:
            payload = json.loads(body or b"{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            return None, (HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON payload"})
        if not isinstance(payload, dict):
            return None, (HTTPStatus.BAD_REQUEST, {"error": "JSON payload must be an object"})
        return payload, None

    def do_POST(self):  # noqa: N802
        path = self._request_path()
        payload, error_response = self._read_json_body()
        if error_response is not None:
            return self._json_response(error_response[0], error_response[1])

        if path == "/api/check":
            profile = {
                "jurisdiction": payload.get("jurisdiction"),
                "industry": payload.get("industry"),
                "company_size": payload.get("company_size"),
                "product_type": payload.get("product_type"),
                "markets": payload.get("markets") or [payload.get("jurisdiction")],
                "as_of_date": payload.get("as_of_date") or date.today().isoformat(),
            }
            for numeric_key in ("annual_revenue_usd", "annual_turnover_usd", "monthly_active_users", "entity_type"):
                if numeric_key in payload:
                    profile[numeric_key] = payload.get(numeric_key)

            errors = validate_profile(profile)
            if errors:
                return self._json_response(HTTPStatus.BAD_REQUEST, {"errors": errors})

            regulations = list_regulation_versions(profile["as_of_date"])
            forced = branch_forced_codes(profile)
            decisions = [evaluate_regulation(profile, regulation, forced) for regulation in regulations]

            applicable = sorted(
                [d for d in decisions if d["applicable"]],
                key=lambda item: item["confidence"],
                reverse=True,
            )
            not_applicable = sorted(
                [d for d in decisions if not d["applicable"]],
                key=lambda item: item["confidence"],
                reverse=True,
            )

            return self._json_response(
                HTTPStatus.OK,
                {
                    "profile": profile,
                    "totals": {
                        "regulations_evaluated": len(decisions),
                        "applicable": len(applicable),
                        "not_applicable": len(not_applicable),
                    },
                    "applicable": applicable,
                    "not_applicable": not_applicable,
                    "disclaimer": "Scope triage only. Not legal advice; human practitioner review is required.",
                },
            )

        if path == "/api/admin/import":
            try:
                items, parsed_format = parse_import_payload(payload)
            except (ValueError, json.JSONDecodeError) as err:
                return self._json_response(HTTPStatus.BAD_REQUEST, {"error": str(err)})

            conn = _connect()
            try:
                stats = import_regulations(conn, items)
                conn.commit()
            except ValueError as err:
                conn.rollback()
                return self._json_response(HTTPStatus.BAD_REQUEST, {"error": str(err)})
            finally:
                conn.close()

            return self._json_response(
                HTTPStatus.OK,
                {
                    "message": "Import complete",
                    "format": parsed_format,
                    "stats": stats,
                },
            )

        return self._json_response(HTTPStatus.NOT_FOUND, {"error": "Not found"})


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="LexScope Global local API server")
    parser.add_argument("--host", default=os.environ.get("LEXSCOPE_HOST", "127.0.0.1"),
                        help="Bind host (default 127.0.0.1; keep loopback for local use)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("LEXSCOPE_PORT", "8080")),
                        help="Bind port (default 8080)")
    args = parser.parse_args()

    init_db()
    server = ThreadingHTTPServer((args.host, args.port), AppHandler)
    print(f"LexScope Global running at http://{args.host}:{args.port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
