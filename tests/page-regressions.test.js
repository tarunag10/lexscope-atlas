import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";

const read = (file) => readFileSync(file, "utf8");

describe("page regression checks", () => {
  it("dashboard heatmap reads engine check ids", () => {
    const dashboard = read("./dashboard.html");
    expect(dashboard).toContain("dims.indexOf(d.id)");
    expect(dashboard).not.toContain("dims.indexOf(d.dimension)");
  });

  it("jurisdiction comparison preserves the base served markets", () => {
    const compare = read("./compare.html");
    expect(compare).toContain("markets: Array.from(new Set([...(baseProfile.markets || []), jurCode]))");
    expect(compare).not.toContain("markets: [jurCode]");
  });

  it("main evaluator does not render inline event handlers", () => {
    const index = read("./index.html");
    expect(index).not.toContain("onclick=");
    expect(index).toContain("bindResultCardActions");
  });

  it("AI summary, checklist, and chat pages use the local citation checker", () => {
    expect(read("./index.html")).toContain("markUnverifiedQuotes");
    expect(read("./checklist.html")).toContain("markUnverifiedQuotes");
    expect(read("./chat.html")).toContain("markUnverifiedQuotes");
  });

  it("rule generation prompt requires provenance fields", () => {
    const prompt = read("./prompts/regulation_generation_prompt.md");
    for (const field of ["source_citation", "source_excerpt", "retrieved_at", "catalog_version", "verification_level", "open_text_notes", "defeats", "exceptions"]) {
      expect(prompt).toContain(field);
    }
  });
});
