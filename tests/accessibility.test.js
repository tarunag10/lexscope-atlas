import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";

const read = (file) => readFileSync(file, "utf8");

function parseVars(block) {
  const vars = {};
  for (const match of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

function luminance(hex) {
  const channels = hex
    .replace("#", "")
    .match(/../g)
    .map((x) => parseInt(x, 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const css = read("./shared.css");
const light = parseVars(css.match(/:root\s*\{([\s\S]*?)\}/)[1]);
const dark = parseVars(css.match(/\[data-theme="dark"\]\s*\{([\s\S]*?)\}/)[1]);

const textPairs = [
  ["ink", "surface"],
  ["ink", "bg"],
  ["muted", "surface"],
  ["muted", "bg"],
  ["footer-color", "bg"],
  ["muted-2", "surface"],
  ["brand", "surface"],
  ["ok-text", "ok-bg"],
  ["warn-text", "warn-bg"],
  ["dim-neutral-color", "dim-neutral-bg"],
];

const uiPairs = [
  ["input-border", "surface"],
  ["control-border", "surface"],
  ["focus-ring", "surface"],
  ["focus-ring", "bg"],
];

describe("color contrast in light mode", () => {
  for (const [fg, bg] of textPairs) {
    it(`${fg} on ${bg} meets 4.5:1`, () => {
      expect(contrast(light[fg], light[bg])).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("white text on primary gradient colors meets 4.5:1", () => {
    expect(contrast("#ffffff", light.brand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", light["brand-2"])).toBeGreaterThanOrEqual(4.5);
  });

  it("selected chip text meets 4.5:1", () => {
    expect(contrast(light["brand-ink"], light["brand-soft"])).toBeGreaterThanOrEqual(4.5);
  });

  for (const [fg, bg] of uiPairs) {
    it(`${fg} on ${bg} meets 3:1 for controls and focus`, () => {
      expect(contrast(light[fg], light[bg])).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("color contrast in dark mode", () => {
  for (const [fg, bg] of textPairs) {
    it(`${fg} on ${bg} meets 4.5:1`, () => {
      expect(contrast(dark[fg], dark[bg])).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("dark primary button text meets 4.5:1 on the gradient", () => {
    expect(contrast("#052e35", dark.brand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#052e35", dark["brand-2"])).toBeGreaterThanOrEqual(4.5);
  });

  for (const [fg, bg] of uiPairs) {
    it(`${fg} on ${bg} meets 3:1 for controls and focus`, () => {
      expect(contrast(dark[fg], dark[bg])).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("keyboard and screen reader hooks", () => {
  const index = read("./index.html");
  const settings = read("./settings.html");

  it("defines visible focus styles for keyboard users", () => {
    expect(css).toContain(":focus-visible");
    expect(css).toMatch(/outline:\s*2px solid var\(--focus-ring\)/);
    expect(css.match(/--focus-ring:/g).length).toBeGreaterThanOrEqual(2);
  });

  it("exposes results tabs with tab semantics and arrow-key navigation", () => {
    expect(index).toContain('role="tablist"');
    expect(index).toContain('role="tab"');
    expect(index).toContain('role="tabpanel"');
    expect(index).toContain('aria-selected="true"');
    expect(index).toContain("ArrowRight");
    expect(index).toContain("ArrowLeft");
    expect(index).toContain("aria-controls=");
  });

  it("hides the markets select from assistive tech and labels the chip group", () => {
    expect(index).toContain('<select id="markets" multiple hidden');
    expect(index).not.toContain('for="markets"');
    expect(index).not.toContain('class="sr-only"');
    expect(index).toContain('aria-labelledby="marketsLabel"');
    expect(index).toContain('aria-describedby="marketsHint"');
    expect(index).toContain('aria-live="polite"');
    expect(index).toContain('chip.setAttribute("aria-pressed"');
  });

  it("announces expandable result sections with aria-expanded", () => {
    expect(index).toContain('aria-expanded="false"');
    expect(index).toContain('btn.setAttribute("aria-expanded"');
  });

  it("exposes settings toggles with pressed and tab states", () => {
    expect(settings).toContain('aria-pressed="true"');
    expect(settings).toContain('role="tablist"');
    expect(settings).toContain('aria-selected="true"');
    expect(settings).toContain("ArrowRight");
  });
});
