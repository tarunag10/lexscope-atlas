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
});

describe("XSS hardening checks", () => {
  it("chat page imports the shared escapeHtml instead of a local incomplete copy", () => {
    const chat = read("./chat.html");
    expect(chat).toContain("escapeHtml");
    expect(chat).toContain('from "./shared.js"');
    expect(chat).not.toContain("function escapeHtml(str)");
  });

  it("dashboard escapes stored profile values before rendering", () => {
    const dashboard = read("./dashboard.html");
    expect(dashboard).toContain("escapeHtml(profile.as_of_date)");
    expect(dashboard).toContain("escapeHtml(profile.jurisdiction)");
    expect(dashboard).not.toContain("`As of ${profile.as_of_date}");
  });

  it("server-rendered API frontend escapes regulation fields", () => {
    const fe = read("./frontend/index.html");
    expect(fe).toContain("escapeHtml(r.name)");
    expect(fe).toContain("escapeHtml(r.reason)");
    expect(fe).not.toContain("${r.name}");
    expect(fe).toContain("safeUrl(r.source_url)");
  });

  it("chat input is labelled and results/status regions are announced", () => {
    const chat = read("./chat.html");
    expect(chat).toContain('<label for="chatInput"');
    expect(chat).toContain('role="status"');
    for (const page of ["index.html", "dashboard.html", "compare.html", "news.html", "settings.html"]) {
      expect(read(`./${page}`)).toContain('aria-label="Toggle dark mode"');
    }
  });

  it("CSV export uses the shared formula-injection-safe field helper", () => {
    const index = read("./index.html");
    expect(index).toContain("csvField");
    expect(index).toContain("readJsonStorage");
    const shared = read("./shared.js");
    expect(shared).toContain("export function csvField");
  });

  it("index guards malformed stored JSON instead of bare JSON.parse", () => {
    const index = read("./index.html");
    expect(index).not.toContain('JSON.parse(localStorage.getItem(PROFILES_KEY) || "{}")');
    expect(index).not.toContain('JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]")');
  });
});

describe("repo hygiene checks", () => {
  it("has license, security, contributing and conduct docs", () => {
    for (const file of ["LICENSE", "SECURITY.md", "CONTRIBUTING.md", "CODE_OF_CONDUCT.md"]) {
      expect(read(`./${file}`).length).toBeGreaterThan(50);
    }
  });

  it("does not commit API keys or secrets", () => {
    const candidates = ["shared.js", "settings.html", "backend/server.py"];
    for (const file of candidates) {
      const src = read(`./${file}`);
      expect(src).not.toMatch(/sk-[A-Za-z0-9]{20,}/);
      expect(src).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    }
  });
});
