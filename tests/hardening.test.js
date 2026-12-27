import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import {
  canonicalize, chooseVersion, evaluateBranchRules, evaluateOne,
  parseDate, isValidIsoDate, parseCsv, paramsToProfile,
} from "../engine.js";
import { safeJsonParse, readJsonStorage } from "../shared.js";

const seed = JSON.parse(readFileSync("./data/regulations.seed.json", "utf8"));
const catalog = canonicalize(seed);
const noForce = { forcedCodes: new Set(), explanations: [] };

function evalOne(code, profile) {
  const reg = catalog.find((r) => r.code === code);
  const version = chooseVersion(reg, profile.as_of_date);
  const ctx = evaluateBranchRules(profile);
  return evaluateOne(profile, reg, version, ctx);
}

describe("parseDate hardening", () => {
  it("rejects malformed and rolled-over dates instead of silently shifting", () => {
    expect(Number.isNaN(parseDate("2024-02-31").getTime())).toBe(true);
    expect(Number.isNaN(parseDate("2024-13-01").getTime())).toBe(true);
    expect(Number.isNaN(parseDate("not-a-date").getTime())).toBe(true);
    expect(Number.isNaN(parseDate("").getTime())).toBe(true);
    expect(Number.isNaN(parseDate(null).getTime())).toBe(true);
  });

  it("accepts valid ISO dates", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2023-02-29")).toBe(false);
    expect(isValidIsoDate("2025-06-01")).toBe(true);
  });

  it("chooseVersion returns null for an invalid as-of date", () => {
    expect(chooseVersion(catalog[0], "2024-02-31")).toBeNull();
    expect(chooseVersion(catalog[0], "garbage")).toBeNull();
  });

  it("chooseVersion ignores versions with invalid effective dates", () => {
    const reg = {
      versions: [
        { version: 1, effective_from: "2024-02-31", conditions: {} },
        { version: 2, effective_from: "2020-01-01", conditions: {} },
      ],
    };
    expect(chooseVersion(reg, "2025-01-01").version).toBe(2);
  });
});

describe("paramsToProfile hardening", () => {
  it("normalizes codes, drops invalid dates and bad markets", () => {
    const params = new URLSearchParams("j=eu&ind=technology&cs=sme&pt=ai_saas&et=private_company&date=2024-02-31&mk=eu, uk ,,m@rket");
    const profile = paramsToProfile(params);
    expect(profile.jurisdiction).toBe("EU");
    expect(profile.industry).toBe("TECHNOLOGY");
    expect(profile.as_of_date).toBe("");
    expect(profile.markets).toEqual(["EU", "UK", "M@RKET"]);
  });
});

describe("evaluateOne robustness", () => {
  it("does not throw when profile.markets is missing", () => {
    const reg = catalog.find((r) => r.code === "EU_GDPR");
    const version = chooseVersion(reg, "2025-06-01");
    const profile = { ...defaultProfile(), markets: undefined };
    expect(() => evaluateOne(profile, reg, version, noForce)).not.toThrow();
  });

  it("treats non-numeric threshold strings as no threshold", () => {
    const reg = {
      code: "T",
      name: "T",
      authority: "A",
      summary: "S",
      source_url: "",
      versions: [{
        version: 1,
        effective_from: "2020-01-01",
        conditions: { markets_any: [] },
        thresholds: { min_annual_revenue_usd: "abc" },
      }],
    };
    const profile = { ...defaultProfile(), annual_revenue_usd: null };
    const result = evaluateOne(profile, reg, reg.versions[0], noForce);
    const check = result.dimension_explainability.find((d) => d.id === "annual_revenue_usd");
    expect(check.status).toBe("neutral");
  });
});

describe("entity_types_any from conditions is honoured", () => {
  it("fails entity check when condition restricts entity types", () => {
    const reg = {
      code: "ET",
      name: "Entity Type Reg",
      authority: "A",
      summary: "S",
      source_url: "",
      versions: [{
        version: 1,
        effective_from: "2020-01-01",
        conditions: { markets_any: [], jurisdictions_any: ["EU"], entity_types_any: ["BANK"] },
        entity_types_any: [],
      }],
    };
    const profile = { ...defaultProfile(), jurisdiction: "EU", markets: ["EU"], entity_type: "STARTUP" };
    const result = evaluateOne(profile, reg, reg.versions[0], noForce);
    const check = result.dimension_explainability.find((d) => d.id === "entity_type");
    expect(check.status).toBe("fail");
    expect(result.applicable).toBe(false);
  });
});

describe("parseCsv prototype-safety", () => {
  it("handles a code named constructor without prototype collision", () => {
    const csv = "code,name,authority,summary,source_url,version,effective_from,status,jurisdictions_any\n"
      + "constructor,Constructor Reg,Auth,Summary,,1,2020-01-01,ACTIVE,EU\n"
      + "CONSTRUCTOR,Constructor Reg,Auth,Summary,,1,2020-01-01,ACTIVE,EU";
    const items = parseCsv(csv);
    expect(items).toHaveLength(1);
    expect(items[0].code).toBe("CONSTRUCTOR");
    expect(items[0].versions).toHaveLength(2);
  });
});

describe("canonicalize hardening", () => {
  it("returns [] for non-array input", () => {
    expect(canonicalize(null)).toEqual([]);
    expect(canonicalize({ cod: "x" })).toEqual([]);
  });

  it("ignores null and array entries", () => {
    const result = canonicalize([
      null,
      ["bad"],
      { code: "OK", name: "Okay", versions: [{ version: 1, effective_from: "2020-01-01", conditions: {} }] },
    ]);
    expect(result.map((r) => r.code)).toEqual(["OK"]);
  });
});

describe("backend parity: branch rules and exemptions", () => {
  it("US healthcare triggers HIPAA via branch logic on the real catalog", () => {
    const profile = { ...defaultProfile(), jurisdiction: "US", markets: ["US"], industry: "HEALTHCARE", product_type: "HEALTH_TECH", entity_type: "PRIVATE_COMPANY", company_size: "MID", annual_revenue_usd: 20000000, monthly_active_users: 100000 };
    const result = evalOne("US_HIPAA", profile);
    expect(result.applicable).toBe(true);
  });

  it("UK micro payment institution triggers UK_PSR_2017 branch screening", () => {
    const profile = { ...defaultProfile(), jurisdiction: "UK", markets: ["UK"], industry: "FINANCIAL_SERVICES", product_type: "PAYMENTS", entity_type: "PAYMENT_INSTITUTION", company_size: "MICRO", annual_revenue_usd: 100000, annual_turnover_usd: 150000, monthly_active_users: 500 };
    const result = evalOne("UK_PSR_2017", profile);
    expect(result.applicable).toBe(true);
    expect(result.dimension_explainability.some((d) => d.id === "branching" && d.status === "pass")).toBe(true);
  });
});

describe("safeJsonParse / readJsonStorage", () => {
  it("returns fallback for malformed JSON instead of throwing", () => {
    expect(safeJsonParse("{bad json", { ok: true })).toEqual({ ok: true });
    expect(safeJsonParse("", [])).toEqual([]);
    expect(safeJsonParse('{"a":1}')).toEqual({ a: 1 });
  });

  it("readJsonStorage tolerates corrupt storage and wrong types", () => {
    const store = {
      getItem: (k) => (k === "bad" ? "{oops" : k === "num" ? "5" : null),
    };
    expect(readJsonStorage(store, "bad", {})).toEqual({});
    expect(readJsonStorage(store, "num", {})).toEqual({});
    expect(readJsonStorage(store, "missing", [])).toEqual([]);
    const throwing = { getItem: () => { throw new Error("denied"); } };
    expect(readJsonStorage(throwing, "x", {})).toEqual({});
  });
});

function defaultProfile() {
  return {
    jurisdiction: "EU",
    markets: ["EU"],
    industry: "TECHNOLOGY",
    company_size: "SME",
    product_type: "AI_SAAS",
    entity_type: "PRIVATE_COMPANY",
    annual_revenue_usd: 5000000,
    annual_turnover_usd: 5000000,
    monthly_active_users: 1000,
    as_of_date: "2025-06-01",
  };
}
