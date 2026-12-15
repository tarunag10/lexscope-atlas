import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { canonicalize, verificationLabel } from "../engine.js";

const seed = JSON.parse(readFileSync("./data/regulations.seed.json", "utf8"));
const catalog = canonicalize(seed);

const checkedCodes = [
  "EU_MIFID_II",
  "EU_SOLVENCY_II",
  "US_GLBA",
  "US_FTC_ACT",
  "UK_CONSUMER_DUTY",
  "EU_DSA",
  "UK_ONLINE_SAFETY_ACT",
  "NIS2",
  "CRA",
  "US_CCPA_CPRA",
];

describe("seed regulation provenance", () => {
  it("marks checked regulations with source citations and retrieval dates", () => {
    for (const code of checkedCodes) {
      const reg = catalog.find((r) => r.code === code);
      expect(reg, `missing ${code}`).toBeDefined();
      for (const v of reg.versions) {
        expect(v.source_citation).not.toBe("");
        expect(v.source_excerpt).not.toBe("");
        expect(v.retrieved_at).not.toBeNull();
        expect(v.catalog_version).not.toBe("");
      }
    }
  });

  it("shows Machine-checkable match for verified rules", () => {
    const levels = new Set();
    for (const code of checkedCodes) {
      const reg = catalog.find((r) => r.code === code);
      for (const v of reg.versions) {
        levels.add(v.verification_level);
        expect(verificationLabel(v.verification_level)).toBe("Machine-checkable match");
      }
    }
    expect(levels.has("deterministic")).toBe(true);
    expect(levels.has("threshold")).toBe(true);
  });

  it("keeps unchecked regulations as Needs human review", () => {
    const unchecked = catalog.filter((r) => !checkedCodes.includes(r.code));
    expect(unchecked.length).toBeGreaterThan(0);
    for (const reg of unchecked) {
      for (const v of reg.versions) {
        expect(v.verification_level).toBe("human_judgment");
        expect(verificationLabel(v.verification_level)).toBe("Needs human review");
        expect(v.source_citation).toBe("");
      }
    }
  });

  it("assigns threshold level to rules with numeric thresholds", () => {
    const dsa = catalog.find((r) => r.code === "EU_DSA");
    expect(dsa.versions[0].verification_level).toBe("threshold");
    const osa = catalog.find((r) => r.code === "UK_ONLINE_SAFETY_ACT");
    expect(osa.versions[0].verification_level).toBe("threshold");
  });
});