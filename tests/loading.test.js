import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CATALOG_CACHE_KEY,
  SKELETON_DELAY_MS,
  STORAGE_KEY,
  clearCatalogCache,
  loadCatalog,
  setBtnLoading,
  showSkeleton,
  skeletonHtml,
} from "../shared.js";
import { SIMPLE_REG } from "./fixtures.js";

// ── Minimal DOM stand-ins (the test environment has no browser) ──
function makeElement() {
  const el = {
    innerHTML: "",
    disabled: false,
    attrs: new Map(),
    classes: new Set(),
    icon: null,
    classList: {
      add: (name) => el.classes.add(name),
      remove: (name) => el.classes.delete(name),
      contains: (name) => el.classes.has(name),
    },
    setAttribute: (key, value) => el.attrs.set(key, String(value)),
    getAttribute: (key) => (el.attrs.has(key) ? el.attrs.get(key) : null),
    removeAttribute: (key) => el.attrs.delete(key),
    querySelector: (selector) => (selector === ".btn-icon" ? el.icon : null),
  };
  return el;
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
}

const originals = { document: globalThis.document, localStorage: globalThis.localStorage, fetch: globalThis.fetch };
let elements;

beforeEach(() => {
  elements = {};
  globalThis.document = { getElementById: (id) => elements[id] || null };
  globalThis.localStorage = makeStorage();
  clearCatalogCache();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  globalThis.document = originals.document;
  globalThis.localStorage = originals.localStorage;
  globalThis.fetch = originals.fetch;
});

function seedCatalogCache(regulations, ageMs = 0) {
  globalThis.localStorage.setItem(
    CATALOG_CACHE_KEY,
    JSON.stringify({ saved_at: Date.now() - ageMs, regulations })
  );
}

function stubFetch(handler) {
  const mock = vi.fn(handler);
  globalThis.fetch = mock;
  return mock;
}

function okJson(payload) {
  return { ok: true, json: async () => payload };
}

describe("skeletonHtml", () => {
  it("builds the asked number of card placeholders", () => {
    const html = skeletonHtml("card", 3);
    expect(html.match(/sk sk-card/g)).toHaveLength(3);
    expect(html).not.toContain("sk-row");
  });

  it("builds row placeholders for tables and lists", () => {
    const html = skeletonHtml("row", 2);
    expect(html.match(/sk sk-row/g)).toHaveLength(2);
  });

  it("marks the block as busy and gives screen readers a status", () => {
    const html = skeletonHtml();
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("sr-only");
    expect(html.match(/sk sk-card/g)).toHaveLength(3);
  });
});

describe("showSkeleton", () => {
  it("shows at once when the delay is zero", () => {
    const el = makeElement();
    showSkeleton(el, "card", 2, 0);
    expect(el.innerHTML).toContain("sk sk-card");
  });

  it("waits for the delay before it shows", () => {
    vi.useFakeTimers();
    const el = makeElement();
    showSkeleton(el, "card", 2);
    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    expect(el.innerHTML).toBe("");
    vi.advanceTimersByTime(1);
    expect(el.innerHTML).toContain("sk sk-card");
  });

  it("never shows when the work finishes before the delay", () => {
    vi.useFakeTimers();
    const el = makeElement();
    const cancel = showSkeleton(el, "card", 2);
    cancel();
    vi.advanceTimersByTime(SKELETON_DELAY_MS * 5);
    expect(el.innerHTML).toBe("");
  });

  it("accepts an element id and ignores a missing element", () => {
    elements.box = makeElement();
    showSkeleton("box", "row", 1, 0);
    expect(elements.box.innerHTML).toContain("sk sk-row");
    expect(() => showSkeleton("missing", "row", 1, 0)).not.toThrow();
  });
});

describe("setBtnLoading", () => {
  it("disables the button and marks it busy while work runs", () => {
    const btn = makeElement();
    btn.innerHTML = "Evaluate";
    setBtnLoading(btn, "Evaluating…");
    expect(btn.disabled).toBe(true);
    expect(btn.classList.contains("loading")).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(btn.innerHTML).toBe("Evaluating…");
  });

  it("restores the old label, state and attributes", () => {
    const btn = makeElement();
    btn.innerHTML = '<span class="btn-icon">▶</span> Evaluate';
    const restore = setBtnLoading(btn, "Evaluating…");
    restore();
    expect(btn.innerHTML).toBe('<span class="btn-icon">▶</span> Evaluate');
    expect(btn.disabled).toBe(false);
    expect(btn.classList.contains("loading")).toBe(false);
    expect(btn.getAttribute("aria-busy")).toBeNull();
  });

  it("keeps the spinning icon when the button has one", () => {
    const btn = makeElement();
    btn.icon = makeElement();
    btn.innerHTML = '<span class="btn-icon">▶</span> Evaluate';
    setBtnLoading(btn, "Evaluating…");
    expect(btn.innerHTML).toContain('class="btn-icon"');
    expect(btn.innerHTML).toContain("⟳");
    expect(btn.innerHTML).toContain("Evaluating");
  });

  it("does not re-enable a button that was already disabled", () => {
    const btn = makeElement();
    btn.disabled = true;
    const restore = setBtnLoading(btn, "Working…");
    restore();
    expect(btn.disabled).toBe(true);
  });

  it("escapes the label text", () => {
    const btn = makeElement();
    setBtnLoading(btn, "<b>Hi</b>");
    expect(btn.innerHTML).toBe("&lt;b&gt;Hi&lt;/b&gt;");
  });

  it("returns a safe no-op for a missing button", () => {
    const restore = setBtnLoading(null, "Working…");
    expect(typeof restore).toBe("function");
    expect(() => restore()).not.toThrow();
  });
});

describe("loadCatalog caching", () => {
  it("serves a fresh cache without waiting for the network", async () => {
    seedCatalogCache([SIMPLE_REG], 1000);
    stubFetch(() => new Promise(() => {})); // never resolves
    const catalog = await loadCatalog();
    expect(catalog.map((r) => r.code)).toEqual(["TEST_REG"]);
  });

  it("fetches and caches when no cache exists", async () => {
    const mock = stubFetch((url) =>
      String(url).includes("auto") ? { ok: false } : okJson([SIMPLE_REG])
    );
    const catalog = await loadCatalog();
    expect(catalog.map((r) => r.code)).toEqual(["TEST_REG"]);
    expect(mock).toHaveBeenCalled();
    const saved = JSON.parse(globalThis.localStorage.getItem(CATALOG_CACHE_KEY));
    expect(saved.regulations).toHaveLength(1);
  });

  it("refreshes a cache older than the TTL", async () => {
    seedCatalogCache([{ ...SIMPLE_REG, code: "OLD_REG" }], 2 * 24 * 60 * 60 * 1000);
    stubFetch((url) => (String(url).includes("auto") ? { ok: false } : okJson([SIMPLE_REG])));
    const catalog = await loadCatalog();
    expect(catalog.map((r) => r.code)).toEqual(["TEST_REG"]);
  });

  it("keeps the stale cache when the refresh fails", async () => {
    seedCatalogCache([{ ...SIMPLE_REG, code: "OLD_REG" }], 2 * 24 * 60 * 60 * 1000);
    stubFetch(() => Promise.reject(new Error("offline")));
    const catalog = await loadCatalog();
    expect(catalog.map((r) => r.code)).toEqual(["OLD_REG"]);
  });

  it("throws when the first load fails and nothing is cached", async () => {
    stubFetch(() => Promise.reject(new Error("offline")));
    await expect(loadCatalog()).rejects.toThrow("offline");
  });

  it("merges local imports on top of the cache", async () => {
    seedCatalogCache([SIMPLE_REG], 1000);
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify([{ ...SIMPLE_REG, code: "IMPORTED_REG" }]));
    stubFetch(() => new Promise(() => {}));
    const catalog = await loadCatalog();
    expect(catalog.map((r) => r.code).sort()).toEqual(["IMPORTED_REG", "TEST_REG"]);
  });

  it("reuses the in-memory catalog on the second call", async () => {
    const mock = stubFetch((url) => (String(url).includes("auto") ? { ok: false } : okJson([SIMPLE_REG])));
    await loadCatalog();
    const firstCalls = mock.mock.calls.length;
    await loadCatalog();
    expect(mock.mock.calls.length).toBe(firstCalls);
  });
});
