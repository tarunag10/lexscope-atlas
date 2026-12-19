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

describe("skip link and landmarks", () => {
  const pages = ["index.html", "checklist.html", "chat.html", "compare.html", "dashboard.html", "news.html", "settings.html"];
  const shared = read("./shared.js");

  for (const page of pages) {
    it(`${page} starts with a skip link to a focusable main landmark`, () => {
      const html = read(`./${page}`);
      expect(html).toMatch(/<body>\s*<a class="skip-link" href="#main-content">/);
      expect(html).toContain('<main id="main-content" class="wrap" tabindex="-1" role="main">');
      expect(html.indexOf('class="skip-link"')).toBeLessThan(html.indexOf('<main id="main-content"'));
    });

    it(`${page} has a contentinfo footer outside main and a status toast`, () => {
      const html = read(`./${page}`);
      const footer = '<footer class="footer-credit" role="contentinfo">';
      expect(html).toContain(footer);
      expect(html.indexOf("</main>")).toBeLessThan(html.indexOf(footer));
      expect(html).toContain('class="toast" id="toast" role="status" aria-live="polite"');
    });
  }

  it("legacy frontend page also has a skip link and main landmark", () => {
    const html = read("./frontend/index.html");
    expect(html).toContain('class="skip-link" href="#main-content"');
    expect(html).toContain('<main id="main-content" class="wrap" tabindex="-1" role="main">');
  });

  it("injected header is a banner with a navigation landmark after the skip link", () => {
    expect(shared).toContain('header.setAttribute("role", "banner")');
    expect(shared).toContain('role="navigation" aria-label="Primary"');
    expect(shared).toContain("skipLink.nextSibling");
  });

  it("skip link is hidden until focused and main focus outline is suppressed", () => {
    expect(css).toContain(".skip-link");
    expect(css).toContain("transform: translateY(-200%)");
    expect(css).toMatch(/\.skip-link:focus\s*\{[^}]*transform:\s*translateY\(0\)/);
    expect(css).toContain("#main-content:focus { outline: none; }");
  });
});
