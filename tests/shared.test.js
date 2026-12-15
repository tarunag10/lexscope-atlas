import { describe, expect, it } from "vitest";
import {
  escapeHtml, safeUrl, normalizeCitationText, verifyCitation, extractQuotedClaims,
  checkCitations, citationStatusText, markUnverifiedQuotes, ruleSourceText
} from "../shared.js";

describe("escapeHtml", () => {
  it("escapes HTML control characters", () => {
    expect(escapeHtml(`<img src=x onerror="alert('x')">&`)).toBe("&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;");
  });

  it("handles nullish values as empty strings", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
  });
});

describe("safeUrl", () => {
  it("allows http and https URLs", () => {
    expect(safeUrl("https://example.com/reg")).toBe("https://example.com/reg");
    expect(safeUrl("http://example.com/reg")).toBe("http://example.com/reg");
  });

  it("blocks script and data URLs", () => {
    expect(safeUrl("javascript:alert(1)")).toBe("");
    expect(safeUrl("data:text/html,<script>alert(1)</script>")).toBe("");
  });

  it("allows same-origin relative URLs", () => {
    expect(safeUrl("settings.html")).toBe("settings.html");
    expect(safeUrl("./data/regulations.seed.json")).toBe("./data/regulations.seed.json");
  });
});

describe("normalizeCitationText", () => {
  it("folds smart quotes and collapses whitespace", () => {
    expect(normalizeCitationText("  \u201CHello\n   world\u2019s\u201D  ")).toBe('"Hello world\'s"');
  });
});

describe("verifyCitation", () => {
  const source = 'The controller shall respond to a "verified request" within 30 days. Article 12 applies to personal data.';

  it("matches an exact quote", () => {
    expect(verifyCitation("respond to a \"verified request\" within 30 days", source)).toEqual({
      status: "verified",
      method: "exact"
    });
  });

  it("matches after folding whitespace and smart quotes", () => {
    const quote = "The controller shall\n respond to a \u201Cverified request\u201D within   30 days.";
    expect(verifyCitation(quote, source)).toEqual({ status: "verified", method: "normalized" });
  });

  it("marks a quote not in the source as unverified", () => {
    expect(verifyCitation("All data must be deleted within 7 days.", source)).toEqual({
      status: "unverified",
      method: null
    });
  });

  it("handles empty quote or empty source", () => {
    expect(verifyCitation("", source).status).toBe("unverified");
    expect(verifyCitation("quoted text here", "").status).toBe("unverified");
  });
});

describe("extractQuotedClaims and checkCitations", () => {
  it("extracts double-quoted claims of at least 8 characters", () => {
    const text = 'Rule says "short" and "within 30 days" and \u201CArticle 12 applies\u201D.';
    expect(extractQuotedClaims(text)).toEqual(["within 30 days", "Article 12 applies"]);
  });

  it("counts verified and unverified claims", () => {
    const source = "The controller shall respond within 30 days.";
    const text = 'It says "respond within 30 days" but also "delete all data in 7 days".';
    const check = checkCitations(text, source);
    expect(check.total).toBe(2);
    expect(check.verified).toBe(1);
    expect(check.unverified).toBe(1);
    expect(check.claims[0].status).toBe("verified");
    expect(check.claims[1].status).toBe("unverified");
  });
});

describe("citationStatusText", () => {
  it("reports when no quoted claims exist", () => {
    expect(citationStatusText({ total: 0, verified: 0, unverified: 0 })).toContain("No quoted source claims");
  });
  it("reports all matched claims", () => {
    expect(citationStatusText({ total: 2, verified: 2, unverified: 0 })).toBe("2 of 2 quoted claims matched the rule source.");
  });
  it("reports unverified claims", () => {
    expect(citationStatusText({ total: 2, verified: 1, unverified: 1 })).toContain("marked unverified");
  });
});

describe("markUnverifiedQuotes", () => {
  it("flags unmatched quotes and leaves verified quotes unmarked", () => {
    const source = "The controller shall respond within 30 days.";
    const html = markUnverifiedQuotes('Matches "respond within 30 days" but not "delete everything now".', source);
    expect(html).toContain('&quot;respond within 30 days&quot;');
    expect(html).not.toContain('citation-unverified">&quot;respond within 30 days&quot;');
    expect(html).toContain('citation-unverified');
    expect(html).toContain("unverified");
    expect(html).toContain('&quot;delete everything now&quot;');
  });

  it("escapes HTML in the output", () => {
    const html = markUnverifiedQuotes('<img src=x onerror=alert(1)> "not in source"', "");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("ruleSourceText", () => {
  it("combines the source excerpt and rule summary", () => {
    expect(ruleSourceText({ source_excerpt: "Excerpt text.", summary: "Rule summary." })).toBe("Excerpt text. Rule summary.");
  });
  it("handles missing values", () => {
    expect(ruleSourceText(null)).toBe("");
    expect(ruleSourceText({ summary: "Only summary." })).toBe("Only summary.");
  });
});
