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

  it("compare view shows the Needs review state", () => {
    const compare = read("./compare.html");
    expect(compare).toContain("Needs review");
    expect(compare).toContain("cell-review");
    expect(compare).toContain("needs_review");
  });

  it("result details show the source and review trail", () => {
    const index = read("./index.html");
    expect(index).toContain("Source and review trail");
    expect(index).toContain("Source clause");
    expect(index).toContain("Source quote");
    expect(index).toContain("Last verified");
    expect(index).toContain("Reviewer");
    expect(index).toContain("r.source_clause");
    expect(index).toContain("r.source_quote");
    expect(index).toContain("r.last_verified");
    expect(index).toContain("r.reviewer");
    expect(index).toContain("Not recorded");
  });

  it("main evaluator shows a Needs Review bucket", () => {
    const index = read("./index.html");
    expect(index).toContain("r.needs_review");
    expect(index).toContain("Needs Review");
    expect(index).toContain('data-panel="review"');
  });
});
