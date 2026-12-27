import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import {
  canonicalize, chooseVersion, evaluateBranchRules, evaluateOne
} from "../engine.js";

// Deterministic golden cases for the regulatory-applicability engine (no network, no LLM).
const fixture = JSON.parse(readFileSync("./evals/cases/applicability-golden.json", "utf8"));
const seed = JSON.parse(readFileSync(`./${fixture.as_of_catalog}`, "utf8"));
const catalog = canonicalize(seed);

function evaluateProfile(profile) {
  const branchContext = evaluateBranchRules(profile);
  const applicable = [];
  const notApplicable = [];
  for (const reg of catalog) {
    const version = chooseVersion(reg, profile.as_of_date);
    if (!version) continue;
    const result = evaluateOne(profile, reg, version, branchContext);
    (result.applicable ? applicable : notApplicable).push(result.code);
  }
  return {
    applicable: applicable.sort(),
    notApplicable: notApplicable.sort(),
    evaluated: applicable.length + notApplicable.length,
  };
}

describe("regulatory applicability golden evals", () => {
  for (const testCase of fixture.cases) {
    it(`${testCase.id}: ${testCase.description}`, () => {
      const got = evaluateProfile(testCase.profile);
      expect(got.evaluated).toBe(testCase.expected_evaluated);
      expect(got.applicable).toEqual(testCase.expected_applicable);
      expect(got.notApplicable).toEqual(testCase.expected_not_applicable);
    });
  }

  it("every fixture case is well-formed", () => {
    for (const testCase of fixture.cases) {
      expect(typeof testCase.id).toBe("string");
      expect(testCase.profile.jurisdiction).toBeTruthy();
      expect(testCase.profile.as_of_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Array.isArray(testCase.expected_applicable)).toBe(true);
      expect(Array.isArray(testCase.expected_not_applicable)).toBe(true);
      const overlap = testCase.expected_applicable.filter((c) => testCase.expected_not_applicable.includes(c));
      expect(overlap).toEqual([]);
    }
  });
});
