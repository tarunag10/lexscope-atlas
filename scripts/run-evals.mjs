#!/usr/bin/env node
// Run / regenerate deterministic applicability golden evals.
//   node scripts/run-evals.mjs            # verify fixture matches engine output
//   node scripts/run-evals.mjs --update   # rewrite expected values from current engine
import { readFileSync, writeFileSync } from "fs";
import {
  canonicalize, chooseVersion, evaluateBranchRules, evaluateOne
} from "../engine.js";

const args = new Set(process.argv.slice(2));
const fixturePath = new URL("../evals/cases/applicability-golden.json", import.meta.url).pathname;
const root = new URL("../", import.meta.url).pathname;
const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
const catalog = canonicalize(JSON.parse(readFileSync(root + fixture.as_of_catalog, "utf8")));

export function evaluateProfile(profile) {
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

let failures = 0;
for (const testCase of fixture.cases) {
  const got = evaluateProfile(testCase.profile);
  if (args.has("--update")) {
    testCase.expected_applicable = got.applicable;
    testCase.expected_not_applicable = got.notApplicable;
    testCase.expected_evaluated = got.evaluated;
    continue;
  }
  const ok = got.evaluated === testCase.expected_evaluated
    && JSON.stringify(got.applicable) === JSON.stringify(testCase.expected_applicable)
    && JSON.stringify(got.notApplicable) === JSON.stringify(testCase.expected_not_applicable);
  if (ok) {
    console.log(`PASS ${testCase.id}`);
  } else {
    failures += 1;
    console.log(`FAIL ${testCase.id}`);
    console.log("  expected:", JSON.stringify(testCase.expected_applicable));
    console.log("  actual:  ", JSON.stringify(got.applicable));
  }
}

if (args.has("--update")) {
  writeFileSync(fixturePath, JSON.stringify(fixture, null, 2) + "\n");
  console.log(`Updated ${fixture.cases.length} golden case(s)`);
} else {
  console.log(`${fixture.cases.length - failures}/${fixture.cases.length} eval cases passed`);
  process.exit(failures ? 1 : 0);
}
