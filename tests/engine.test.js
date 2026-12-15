import { describe, it, expect } from "vitest";
import {
  OPTIONS, BRANCH_RULES, parseDate, normalizeArray, normalizeConditions,
  normalizeThresholds, normalizeExemptions, canonicalize, chooseVersion,
  match, toNumberOrNull, evaluateBranchRules, evaluateOne, parseCsv,
  profileToParams, paramsToProfile, buildTimeline, buildDependencyGraph,
  normalizeTextArray, normalizeVerificationLevel, verificationLabel, VERIFICATION_LEVELS
} from "../engine.js";
import {
  DEFAULT_PROFILE, SIMPLE_REG, MULTI_VERSION_REG, THRESHOLD_REG, CSV_SAMPLE
} from "./fixtures.js";

// ── normalizeArray ──
describe("normalizeArray", () => {
  it("returns empty array for null/undefined", () => {
    expect(normalizeArray(null)).toEqual([]);
    expect(normalizeArray(undefined)).toEqual([]);
  });
  it("normalizes array of strings to uppercase", () => {
    expect(normalizeArray(["eu", " uk "])).toEqual(["EU", "UK"]);
  });
  it("wraps single string in array", () => {
    expect(normalizeArray("hello")).toEqual(["HELLO"]);
  });
  it("filters empty strings", () => {
    expect(normalizeArray(["", "us"])).toEqual(["US"]);
  });
});

// ── normalizeConditions ──
describe("normalizeConditions", () => {
  it("returns all fields with empty arrays for null input", () => {
    const c = normalizeConditions(null);
    expect(c.jurisdictions_any).toEqual([]);
    expect(c.markets_any).toEqual([]);
    expect(c.industries_any).toEqual([]);
    expect(c.product_types_any).toEqual([]);
    expect(c.company_sizes_any).toEqual([]);
    expect(c.entity_types_any).toEqual([]);
  });
  it("normalizes provided fields", () => {
    const c = normalizeConditions({ jurisdictions_any: ["eu"], markets_any: "uk" });
    expect(c.jurisdictions_any).toEqual(["EU"]);
    expect(c.markets_any).toEqual(["UK"]);
  });
});

// ── normalizeThresholds ──
describe("normalizeThresholds", () => {
  it("returns all nulls for empty input", () => {
    const t = normalizeThresholds(null);
    expect(t.min_annual_revenue_usd).toBeNull();
    expect(t.max_annual_revenue_usd).toBeNull();
  });
  it("parses numeric values", () => {
    const t = normalizeThresholds({ min_annual_revenue_usd: "1000" });
    expect(t.min_annual_revenue_usd).toBe(1000);
  });
  it("returns null for non-numeric", () => {
    const t = normalizeThresholds({ min_annual_revenue_usd: "abc" });
    expect(t.min_annual_revenue_usd).toBeNull();
  });
});

// ── normalizeExemptions ──
describe("normalizeExemptions", () => {
  it("returns defaults for null", () => {
    const e = normalizeExemptions(null);
    expect(e.company_sizes_any).toEqual([]);
    expect(e.entity_types_any).toEqual([]);
    expect(e.max_annual_revenue_usd).toBeNull();
  });
  it("normalizes exemption fields", () => {
    const e = normalizeExemptions({ company_sizes_any: ["micro"], max_annual_revenue_usd: 5000 });
    expect(e.company_sizes_any).toEqual(["MICRO"]);
    expect(e.max_annual_revenue_usd).toBe(5000);
  });
});

// ── normalizeTextArray ──
describe("normalizeTextArray", () => {
  it("returns empty array for nullish values", () => {
    expect(normalizeTextArray(null)).toEqual([]);
    expect(normalizeTextArray(undefined)).toEqual([]);
  });
  it("trims strings and keeps case", () => {
    expect(normalizeTextArray(["  small business ", "", "Micro"])).toEqual(["small business", "Micro"]);
  });
  it("wraps a single string", () => {
    expect(normalizeTextArray(" carve-out ")).toEqual(["carve-out"]);
  });
});

// ── verification levels ──
describe("verification levels", () => {
  it("accepts the three allowed levels", () => {
    expect(VERIFICATION_LEVELS).toEqual(["deterministic", "threshold", "human_judgment"]);
    expect(normalizeVerificationLevel("threshold")).toBe("threshold");
    expect(normalizeVerificationLevel("Human Judgment")).toBe("human_judgment");
  });
  it("defaults unknown or missing values to human_judgment", () => {
    expect(normalizeVerificationLevel("")).toBe("human_judgment");
    expect(normalizeVerificationLevel("made-up")).toBe("human_judgment");
    expect(normalizeVerificationLevel(undefined)).toBe("human_judgment");
  });
  it("defaults legacy rules with no provenance to needs human review", () => {
    const [reg] = canonicalize([{
      code: "LEGACY", name: "Legacy Rule",
      versions: [{ version: 1, effective_from: "2020-01-01", conditions: {} }]
    }]);
    expect(reg.versions[0].verification_level).toBe("human_judgment");
    expect(verificationLabel(reg.versions[0].verification_level)).toBe("Needs human review");
  });
  it("maps levels to display labels", () => {
    expect(verificationLabel("deterministic")).toBe("Machine-checkable match");
    expect(verificationLabel("threshold")).toBe("Machine-checkable match");
    expect(verificationLabel("human_judgment")).toBe("Needs human review");
  });
});

// ── canonicalize ──
describe("canonicalize", () => {
  it("normalizes a raw regulation object", () => {
    const result = canonicalize([{
      code: " test_code ",
      name: "Test",
      versions: [{ version: 1, effective_from: "2020-01-01", conditions: { jurisdictions_any: ["eu"] } }]
    }]);
    expect(result).toHaveLength(1);
    expect(result[0].code).toBe("TEST_CODE");
    expect(result[0].versions[0].conditions.jurisdictions_any).toEqual(["EU"]);
  });
  it("filters items without code or name", () => {
    const result = canonicalize([{ code: "", name: "Test" }, { code: "X", name: "" }]);
    expect(result).toHaveLength(0);
  });
  it("preserves related_regulations", () => {
    const result = canonicalize([{
      code: "A", name: "A Reg", related_regulations: ["B", "C"],
      versions: [{ version: 1, effective_from: "2020-01-01", conditions: {} }]
    }]);
    expect(result[0].related_regulations).toEqual(["B", "C"]);
  });
  it("creates default version from flat structure", () => {
    const result = canonicalize([{
      code: "FLAT", name: "Flat Reg", effective_from: "2022-03-01", conditions: { jurisdictions_any: ["US"] }
    }]);
    expect(result[0].versions).toHaveLength(1);
    expect(result[0].versions[0].effective_from).toBe("2022-03-01");
  });

  it("normalizes provenance fields on rule versions", () => {
    const result = canonicalize([{
      code: "PROV", name: "Provenance Reg",
      versions: [{
        version: 1, effective_from: "2020-01-01", conditions: {},
        source_citation: " Article 6(1) ",
        source_excerpt: "  Controllers shall keep records.  ",
        retrieved_at: " 2026-12-15 ",
        catalog_version: " 2026-12 ",
        verification_level: "Human-Judgment",
        open_text_notes: " Reasonable effort is undefined. ",
        defeats: ["other_rule"],
        exceptions: [" small business ", ""],
      }]
    }]);
    const v = result[0].versions[0];
    expect(v.source_citation).toBe("Article 6(1)");
    expect(v.source_excerpt).toBe("Controllers shall keep records.");
    expect(v.retrieved_at).toBe("2026-12-15");
    expect(v.catalog_version).toBe("2026-12");
    expect(v.verification_level).toBe("human_judgment");
    expect(v.open_text_notes).toBe("Reasonable effort is undefined.");
    expect(v.defeats).toEqual(["OTHER_RULE"]);
    expect(v.exceptions).toEqual(["small business"]);
  });

  it("defaults provenance fields when missing", () => {
    const result = canonicalize([{
      code: "NO_PROV", name: "No Provenance",
      versions: [{ version: 1, effective_from: "2020-01-01", conditions: {} }]
    }]);
    const v = result[0].versions[0];
    expect(v.source_citation).toBe("");
    expect(v.source_excerpt).toBe("");
    expect(v.retrieved_at).toBeNull();
    expect(v.catalog_version).toBe("");
    expect(v.verification_level).toBe("human_judgment");
    expect(v.open_text_notes).toBe("");
    expect(v.defeats).toEqual([]);
    expect(v.exceptions).toEqual([]);
  });

  it("falls back to item-level provenance for flat records", () => {
    const result = canonicalize([{
      code: "FLAT_PROV", name: "Flat Provenance", effective_from: "2022-03-01", conditions: {},
      source_citation: "Section 4", source_excerpt: "Flat excerpt.", verification_level: "threshold"
    }]);
    const v = result[0].versions[0];
    expect(v.source_citation).toBe("Section 4");
    expect(v.source_excerpt).toBe("Flat excerpt.");
    expect(v.verification_level).toBe("threshold");
  });
});

// ── chooseVersion ──
describe("chooseVersion", () => {
  it("returns the active version for a given date", () => {
    const v = chooseVersion(MULTI_VERSION_REG, "2024-01-01");
    expect(v.version).toBe(2);
  });
  it("returns the older version for a date before repeal", () => {
    const v = chooseVersion(MULTI_VERSION_REG, "2022-01-01");
    expect(v.version).toBe(1);
  });
  it("returns null when no version matches", () => {
    const v = chooseVersion(MULTI_VERSION_REG, "2019-01-01");
    expect(v).toBeNull();
  });
  it("returns latest version number when multiple active", () => {
    const v = chooseVersion(SIMPLE_REG, "2025-01-01");
    expect(v.version).toBe(1);
  });
});

// ── match ──
describe("match", () => {
  it("returns true when allowed is empty", () => {
    expect(match("anything", [])).toBe(true);
  });
  it("returns true when value is in allowed", () => {
    expect(match("EU", ["EU", "UK"])).toBe(true);
  });
  it("returns false when value is not in allowed", () => {
    expect(match("US", ["EU", "UK"])).toBe(false);
  });
});

// ── toNumberOrNull ──
describe("toNumberOrNull", () => {
  it("returns null for null/undefined/empty", () => {
    expect(toNumberOrNull(null)).toBeNull();
    expect(toNumberOrNull(undefined)).toBeNull();
    expect(toNumberOrNull("")).toBeNull();
  });
  it("parses valid numbers", () => {
    expect(toNumberOrNull("42")).toBe(42);
    expect(toNumberOrNull(3.14)).toBe(3.14);
  });
  it("returns null for NaN", () => {
    expect(toNumberOrNull("abc")).toBeNull();
    expect(toNumberOrNull(NaN)).toBeNull();
  });
  it("returns null for Infinity", () => {
    expect(toNumberOrNull(Infinity)).toBeNull();
  });
});

// ── evaluateBranchRules ──
describe("evaluateBranchRules", () => {
  it("returns empty when no rules match", () => {
    const ctx = evaluateBranchRules({ jurisdiction: "AU", industry: "MEDIA", product_type: "SAAS" });
    expect(ctx.forcedCodes.size).toBe(0);
    expect(ctx.explanations).toHaveLength(0);
  });
  it("forces codes when rule matches", () => {
    const ctx = evaluateBranchRules({ jurisdiction: "UK", industry: "FINANCIAL_SERVICES", product_type: "PAYMENTS" });
    expect(ctx.forcedCodes.has("UK_PSR_2017")).toBe(true);
    expect(ctx.forcedCodes.has("UK_CONSUMER_DUTY")).toBe(true);
    expect(ctx.explanations.length).toBeGreaterThan(0);
  });
  it("matches US healthcare to HIPAA", () => {
    const ctx = evaluateBranchRules({ jurisdiction: "US", industry: "HEALTHCARE", product_type: "HEALTH_TECH" });
    expect(ctx.forcedCodes.has("US_HIPAA")).toBe(true);
  });
});

// ── evaluateOne ──
describe("evaluateOne", () => {
  const noForce = { forcedCodes: new Set(), explanations: [] };

  it("marks matching regulation as applicable", () => {
    const v = chooseVersion(SIMPLE_REG, "2025-01-01");
    const result = evaluateOne(DEFAULT_PROFILE, SIMPLE_REG, v, noForce);
    expect(result.applicable).toBe(true);
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.code).toBe("TEST_REG");
  });

  it("marks non-matching jurisdiction as not applicable", () => {
    const profile = { ...DEFAULT_PROFILE, jurisdiction: "JP", markets: ["JP"] };
    const v = chooseVersion(SIMPLE_REG, "2025-01-01");
    const result = evaluateOne(profile, SIMPLE_REG, v, noForce);
    expect(result.applicable).toBe(false);
  });

  it("passes threshold checks within range", () => {
    const v = chooseVersion(THRESHOLD_REG, "2025-01-01");
    const result = evaluateOne(DEFAULT_PROFILE, THRESHOLD_REG, v, noForce);
    const revCheck = result.dimension_explainability.find(d => d.id === "annual_revenue_usd");
    expect(revCheck.status).toBe("pass");
  });

  it("fails threshold below minimum", () => {
    const profile = { ...DEFAULT_PROFILE, annual_revenue_usd: 100 };
    const v = chooseVersion(THRESHOLD_REG, "2025-01-01");
    const result = evaluateOne(profile, THRESHOLD_REG, v, noForce);
    const revCheck = result.dimension_explainability.find(d => d.id === "annual_revenue_usd");
    expect(revCheck.status).toBe("fail");
  });

  it("fails threshold above maximum", () => {
    const profile = { ...DEFAULT_PROFILE, annual_revenue_usd: 999999999 };
    const v = chooseVersion(THRESHOLD_REG, "2025-01-01");
    const result = evaluateOne(profile, THRESHOLD_REG, v, noForce);
    const revCheck = result.dimension_explainability.find(d => d.id === "annual_revenue_usd");
    expect(revCheck.status).toBe("fail");
  });

  it("triggers exemption when criteria met", () => {
    const profile = { ...DEFAULT_PROFILE, company_size: "MICRO" };
    const v = chooseVersion(THRESHOLD_REG, "2025-01-01");
    const result = evaluateOne(profile, THRESHOLD_REG, v, noForce);
    const exemptCheck = result.dimension_explainability.find(d => d.id === "exemptions");
    expect(exemptCheck.status).toBe("fail");
    expect(result.applicable).toBe(false);
  });

  it("force-includes via branch rules", () => {
    const profile = { ...DEFAULT_PROFILE, jurisdiction: "JP", markets: ["JP"] };
    const forceCtx = { forcedCodes: new Set(["TEST_REG"]), explanations: ["Forced for test."] };
    const v = chooseVersion(SIMPLE_REG, "2025-01-01");
    const result = evaluateOne(profile, SIMPLE_REG, v, forceCtx);
    expect(result.applicable).toBe(true);
    expect(result.reason).toContain("conditional branch logic");
  });

  it("includes related_regulations in result", () => {
    const v = chooseVersion(MULTI_VERSION_REG, "2024-01-01");
    const result = evaluateOne(DEFAULT_PROFILE, MULTI_VERSION_REG, v, noForce);
    expect(result.related_regulations).toEqual(["TEST_REG"]);
  });

  it("handles missing threshold profile value as neutral", () => {
    const profile = { ...DEFAULT_PROFILE, monthly_active_users: null };
    const v = chooseVersion(THRESHOLD_REG, "2025-01-01");
    const result = evaluateOne(profile, THRESHOLD_REG, v, noForce);
    const mauCheck = result.dimension_explainability.find(d => d.id === "monthly_active_users");
    expect(mauCheck.status).toBe("neutral");
    expect(mauCheck.detail).toContain("not provided");
  });

  it("returns provenance fields and labels on results and checks", () => {
    const [reg] = canonicalize([{
      code: "PROV_EVAL", name: "Provenance Eval", authority: "Test", summary: "Summary text.",
      versions: [{
        version: 1, effective_from: "2020-01-01", conditions: { jurisdictions_any: ["EU"] },
        source_citation: "Article 6(1)", source_excerpt: "Excerpt text.", retrieved_at: "2026-12-15",
        catalog_version: "2026-12", verification_level: "human_judgment",
        open_text_notes: "Vague term.", defeats: ["OTHER"], exceptions: ["Carve-out"]
      }]
    }]);
    const v = chooseVersion(reg, "2025-01-01");
    const result = evaluateOne(DEFAULT_PROFILE, reg, v, noForce);
    expect(result.source_citation).toBe("Article 6(1)");
    expect(result.source_excerpt).toBe("Excerpt text.");
    expect(result.retrieved_at).toBe("2026-12-15");
    expect(result.catalog_version).toBe("2026-12");
    expect(result.verification_level).toBe("human_judgment");
    expect(result.verification_label).toBe("Needs human review");
    expect(result.open_text_notes).toBe("Vague term.");
    expect(result.defeats).toEqual(["OTHER"]);
    expect(result.exceptions).toEqual(["Carve-out"]);
    expect(result.dimension_explainability.length).toBeGreaterThan(0);
    for (const check of result.dimension_explainability) {
      expect(check.verification_level).toBe("human_judgment");
      expect(check.verification_label).toBe("Needs human review");
      expect(check.source_citation).toBe("Article 6(1)");
    }
  });

  it("labels rules with no verification level as needs human review", () => {
    const v = chooseVersion(SIMPLE_REG, "2025-01-01");
    const result = evaluateOne(DEFAULT_PROFILE, SIMPLE_REG, v, noForce);
    expect(result.verification_level).toBe("human_judgment");
    expect(result.verification_label).toBe("Needs human review");
  });

  it("labels deterministic rules as machine-checkable", () => {
    const [reg] = canonicalize([{
      code: "DET_RULE", name: "Deterministic Rule", authority: "Test", summary: "Summary text.",
      versions: [{
        version: 1, effective_from: "2020-01-01", conditions: { jurisdictions_any: ["EU"] },
        verification_level: "deterministic"
      }]
    }]);
    const v = chooseVersion(reg, "2025-01-01");
    const result = evaluateOne(DEFAULT_PROFILE, reg, v, noForce);
    expect(result.verification_level).toBe("deterministic");
    expect(result.verification_label).toBe("Machine-checkable match");
  });
});

// ── parseCsv ──
describe("parseCsv", () => {
  it("parses CSV into regulation objects", () => {
    const result = parseCsv(CSV_SAMPLE);
    expect(result).toHaveLength(1);
    expect(result[0].code).toBe("CSV_TEST");
    expect(result[0].versions).toHaveLength(1);
    expect(result[0].versions[0].conditions.jurisdictions_any).toEqual(["EU", "UK"]);
  });
  it("returns empty for header-only CSV", () => {
    expect(parseCsv("code,name\n")).toEqual([]);
  });
  it("returns empty for empty string", () => {
    expect(parseCsv("")).toEqual([]);
  });
  it("handles quoted fields containing commas", () => {
    const csv = [
      "code,name,authority,summary,source_url,version,effective_from,status,jurisdictions_any,markets_any,industries_any,product_types_any,company_sizes_any",
      'CSV_QUOTED,"Quoted, Regulation",CSV Auth,"Summary, with comma",https://example.com,1,2021-01-01,ACTIVE,EU,EU,TECHNOLOGY,AI_SAAS,SME'
    ].join("\n");
    const result = parseCsv(csv);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Quoted, Regulation");
    expect(result[0].summary).toBe("Summary, with comma");
    expect(result[0].versions[0].conditions.product_types_any).toEqual(["AI_SAAS"]);
  });
  it("parses optional provenance columns", () => {
    const csv = [
      "code,name,authority,summary,source_url,version,effective_from,status,source_citation,source_excerpt,retrieved_at,catalog_version,verification_level,open_text_notes,defeats,exceptions",
      'CSV_PROV,Prov Reg,Test,Summary text,https://example.com,1,2021-01-01,ACTIVE,Article 6,"Quote, with comma",2026-12-15,2026-12,human_judgment,Vague term,OTHER|THIRD,Small business'
    ].join("\n");
    const result = parseCsv(csv);
    expect(result[0].versions[0].source_citation).toBe("Article 6");
    expect(result[0].versions[0].source_excerpt).toBe("Quote, with comma");
    expect(result[0].versions[0].retrieved_at).toBe("2026-12-15");
    expect(result[0].versions[0].catalog_version).toBe("2026-12");
    expect(result[0].versions[0].verification_level).toBe("human_judgment");
    expect(result[0].versions[0].open_text_notes).toBe("Vague term");
    expect(result[0].versions[0].defeats).toEqual(["OTHER", "THIRD"]);
    expect(result[0].versions[0].exceptions).toEqual(["Small business"]);
    const [canon] = canonicalize(result);
    expect(canon.versions[0].verification_level).toBe("human_judgment");
  });
});

// ── profileToParams / paramsToProfile round-trip ──
describe("profileToParams / paramsToProfile", () => {
  it("round-trips a profile through URL params", () => {
    const params = profileToParams(DEFAULT_PROFILE);
    const restored = paramsToProfile(params);
    expect(restored.jurisdiction).toBe(DEFAULT_PROFILE.jurisdiction);
    expect(restored.industry).toBe(DEFAULT_PROFILE.industry);
    expect(restored.company_size).toBe(DEFAULT_PROFILE.company_size);
    expect(restored.product_type).toBe(DEFAULT_PROFILE.product_type);
    expect(restored.entity_type).toBe(DEFAULT_PROFILE.entity_type);
    expect(restored.annual_revenue_usd).toBe(DEFAULT_PROFILE.annual_revenue_usd);
    expect(restored.monthly_active_users).toBe(DEFAULT_PROFILE.monthly_active_users);
    expect(restored.as_of_date).toBe(DEFAULT_PROFILE.as_of_date);
    expect(restored.markets).toEqual(DEFAULT_PROFILE.markets);
  });
  it("handles empty profile gracefully", () => {
    const params = profileToParams({ jurisdiction: "", markets: [] });
    const restored = paramsToProfile(params);
    expect(restored.jurisdiction).toBe("");
    expect(restored.markets).toEqual([]);
  });
});

// ── buildTimeline ──
describe("buildTimeline", () => {
  it("returns sorted versions with isActive flag", () => {
    const tl = buildTimeline(MULTI_VERSION_REG, "2024-01-01");
    expect(tl).toHaveLength(2);
    expect(tl[0].version).toBe(1);
    expect(tl[0].isActive).toBe(false);
    expect(tl[1].version).toBe(2);
    expect(tl[1].isActive).toBe(true);
  });
  it("shows v1 as active when date is before repeal", () => {
    const tl = buildTimeline(MULTI_VERSION_REG, "2022-01-01");
    expect(tl[0].isActive).toBe(true);
    expect(tl[1].isActive).toBe(false);
  });
});

// ── buildDependencyGraph ──
describe("buildDependencyGraph", () => {
  it("builds nodes and edges from results", () => {
    const results = [
      { code: "A", name: "Reg A", applicable: true, related_regulations: ["B"] },
      { code: "B", name: "Reg B", applicable: false, related_regulations: [] },
    ];
    const graph = buildDependencyGraph(results);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toEqual({ from: "A", to: "B", exists: true });
  });
  it("marks non-existent targets", () => {
    const results = [
      { code: "A", name: "Reg A", applicable: true, related_regulations: ["Z"] },
    ];
    const graph = buildDependencyGraph(results);
    expect(graph.edges[0].exists).toBe(false);
  });
  it("handles empty results", () => {
    const graph = buildDependencyGraph([]);
    expect(graph.nodes).toHaveLength(0);
    expect(graph.edges).toHaveLength(0);
  });
});

// ── Constants ──
describe("OPTIONS", () => {
  it("has all required option groups", () => {
    expect(OPTIONS.jurisdictions.length).toBeGreaterThan(0);
    expect(OPTIONS.industries.length).toBeGreaterThan(0);
    expect(OPTIONS.company_sizes.length).toBeGreaterThan(0);
    expect(OPTIONS.product_types.length).toBeGreaterThan(0);
    expect(OPTIONS.entity_types.length).toBeGreaterThan(0);
  });
});

describe("BRANCH_RULES", () => {
  it("has expected structure", () => {
    expect(BRANCH_RULES.length).toBeGreaterThan(0);
    for (const rule of BRANCH_RULES) {
      expect(rule).toHaveProperty("id");
      expect(rule).toHaveProperty("when");
      expect(rule).toHaveProperty("force_include_codes");
      expect(rule).toHaveProperty("explanation");
    }
  });
});

// ── parseDate ──
describe("parseDate", () => {
  it("parses ISO date string to Date object", () => {
    const d = parseDate("2024-08-01");
    expect(d.getUTCFullYear()).toBe(2024);
    expect(d.getUTCMonth()).toBe(7);
    expect(d.getUTCDate()).toBe(1);
  });
});
