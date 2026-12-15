import { canonicalize } from "./engine.js";
import {
  DEFAULT_PROVIDER,
  isKnownProvider,
  providerRequest,
  readProviderError,
  readProviderText,
} from "./lib/ai-providers.js";

// ── Shared Constants ──
export const STORAGE_KEY = "lexscope_atlas_imports_v1";
export const PROFILES_KEY = "lexscope_profiles_v1";
export const THEME_KEY = "lexscope_theme";
export const API_KEYS_KEY = "lexscope_api_keys_v1";
export const CATALOG_CACHE_KEY = "lexscope_catalog_cache_v2";

// Time to wait before showing a skeleton, so fast loads do not flash it.
export const SKELETON_DELAY_MS = 200;

// Catalog stays in the browser for a day. After that it is refreshed.
const CATALOG_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const RESULTS_KEY = "lexscope_last_results";
export const PROFILE_KEY = "lexscope_last_profile";
export const TODAY = new Date().toISOString().slice(0, 10);

// ── HTML Escaping ──
export function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeUrl(value) {
  if (value === null || value === undefined) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw, "http://lexscope.local");
    if (parsed.origin === "http://lexscope.local") return raw;
    return ["http:", "https:"].includes(parsed.protocol) ? raw : "";
  } catch {
    return "";
  }
}

// ── Loading States ──
export function skeletonHtml(kind = "card", count = 3) {
  const item = kind === "row" ? `<div class="sk sk-row"></div>` : `<div class="sk sk-card"></div>`;
  return `<div class="sk-wrap" role="status" aria-live="polite" aria-busy="true"><span class="sr-only">Loading…</span>${item.repeat(count)}</div>`;
}

// Show a skeleton only after a short delay. Fast loads never see it.
// Returns a cancel function to call when the real content is ready.
export function showSkeleton(target, kind = "card", count = 3, delayMs = SKELETON_DELAY_MS) {
  const el = typeof target === "string" ? document.getElementById(target) : target;
  if (!el) return () => {};
  if (!delayMs) {
    el.innerHTML = skeletonHtml(kind, count);
    return () => {};
  }
  const timer = setTimeout(() => {
    el.innerHTML = skeletonHtml(kind, count);
  }, delayMs);
  return function cancelSkeleton() {
    clearTimeout(timer);
  };
}

// Disable a button while an async task runs. Returns a function that restores it.
export function setBtnLoading(btn, label) {
  if (!btn) return () => {};
  const prevHtml = btn.innerHTML;
  const prevDisabled = btn.disabled;
  btn.classList.add("loading");
  btn.setAttribute("aria-busy", "true");
  btn.disabled = true;
  const hasIcon = !!btn.querySelector(".btn-icon");
  if (label || hasIcon) {
    const text = escapeHtml(label || "Working…");
    btn.innerHTML = hasIcon ? `<span class="btn-icon">\u27F3</span> ${text}` : text;
  }
  return function stopBtnLoading() {
    btn.classList.remove("loading");
    btn.removeAttribute("aria-busy");
    btn.disabled = prevDisabled;
    btn.innerHTML = prevHtml;
  };
}

// ── API Keys ──
export function getApiKeys() {
  return JSON.parse(localStorage.getItem(API_KEYS_KEY) || "{}");
}
export function saveApiKeys(keys) {
  localStorage.setItem(API_KEYS_KEY, JSON.stringify(keys));
}

// ── Persist evaluation results across pages ──
export function storeResults(profile, results) {
  sessionStorage.setItem(RESULTS_KEY, JSON.stringify(results));
  sessionStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
}
export function getStoredResults() {
  try {
    return JSON.parse(sessionStorage.getItem(RESULTS_KEY) || "null");
  } catch { return null; }
}
export function getStoredProfile() {
  try {
    return JSON.parse(sessionStorage.getItem(PROFILE_KEY) || "null");
  } catch { return null; }
}

// ── Theme ──
export function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved) document.documentElement.setAttribute("data-theme", saved);
  updateThemeIcon();
}

export function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  const isDark = current === "dark" || (!current && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const next = isDark ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(THEME_KEY, next);
  updateThemeIcon();
}

export function updateThemeIcon() {
  const el = document.getElementById("themeToggle");
  if (!el) return;
  const theme = document.documentElement.getAttribute("data-theme");
  const isDark = theme === "dark" || (!theme && window.matchMedia("(prefers-color-scheme: dark)").matches);
  el.textContent = isDark ? "\u2600\uFE0F" : "\uD83C\uDF19";
}

export function isDarkMode() {
  const theme = document.documentElement.getAttribute("data-theme");
  return theme === "dark" || (!theme && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

// ── Toast ──
export function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("visible");
  setTimeout(() => el.classList.remove("visible"), 2500);
}

// ── Supabase ──
let supaClient = null;
export function initSupabase() {
  const keys = getApiKeys();
  if (!keys.supabaseUrl || !keys.supabaseAnon || typeof window.supabase === "undefined") return null;
  try {
    supaClient = window.supabase.createClient(keys.supabaseUrl, keys.supabaseAnon);
    return supaClient;
  } catch { return null; }
}
export function getSupaClient() { return supaClient; }

// ── Nav Bar ──
export function renderNav(activePage) {
  const pages = [
    { id: "evaluate", label: "Home", href: "index.html" },
    { id: "dashboard", label: "History", href: "dashboard.html" },
    { id: "compare", label: "Compare", href: "compare.html" },
    { id: "checklist", label: "Resources", href: "checklist.html" },
    { id: "news", label: "News", href: "news.html" },
    { id: "chat", label: "AI Chat", href: "chat.html" },
    { id: "settings", label: "Settings", href: "settings.html" },
  ];
  const nav = document.createElement("nav");
  nav.className = "site-nav";
  nav.setAttribute("aria-label", "Primary");
  const navLinks = pages.map((p) =>
    `<a href="${p.href}" class="nav-link${p.id === activePage ? " active" : ""}">${p.label}</a>`
  ).join("");
  nav.innerHTML = `
    <button
      type="button"
      class="nav-toggle"
      aria-label="Open navigation menu"
      aria-expanded="false"
      aria-controls="siteNavLinks"
    >
      <span class="nav-toggle-bar"></span>
      <span class="nav-toggle-bar"></span>
      <span class="nav-toggle-bar"></span>
    </button>
    <div id="siteNavLinks" class="site-nav-links">
      ${navLinks}
    </div>
  `;
  return nav;
}

// ── Shared Page Shell ──
export function initPage(activePage) {
  initTheme();
  const themeBtn = document.getElementById("themeToggle");
  if (themeBtn) themeBtn.addEventListener("click", toggleTheme);

  // Insert nav after hero
  const hero = document.querySelector(".hero");
  if (hero) {
    const nav = renderNav(activePage);
    hero.after(nav);

    const navToggle = nav.querySelector(".nav-toggle");
    const navLinks = nav.querySelector(".site-nav-links");
    const closeMenu = () => {
      nav.classList.remove("is-open");
      if (navToggle) navToggle.setAttribute("aria-expanded", "false");
    };
    if (navToggle && navLinks) {
      navToggle.addEventListener("click", () => {
        const isOpen = nav.classList.toggle("is-open");
        navToggle.setAttribute("aria-expanded", String(isOpen));
      });
      navLinks.querySelectorAll("a").forEach((link) => {
        link.addEventListener("click", closeMenu);
      });
      document.addEventListener("click", (event) => {
        if (!nav.classList.contains("is-open")) return;
        if (!nav.contains(event.target)) closeMenu();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeMenu();
      });
      window.addEventListener("resize", () => {
        if (window.innerWidth > 900) closeMenu();
      });
    }
  }
}

// ── Load Catalog (shared across pages, cached in the browser) ──
let catalogMemo = null;

function readCatalogCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CATALOG_CACHE_KEY) || "null");
    if (!raw || !Array.isArray(raw.regulations) || !raw.regulations.length) return null;
    return raw;
  } catch (_err) {
    return null;
  }
}

function writeCatalogCache(regulations) {
  try {
    localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify({ saved_at: Date.now(), regulations }));
  } catch (_err) {
    // Storage full or blocked: the app still works without the cache.
  }
}

// Drop the cached catalog, for example after the regulation pack changes.
export function clearCatalogCache() {
  catalogMemo = null;
  try {
    localStorage.removeItem(CATALOG_CACHE_KEY);
  } catch (_err) {
    // Nothing to clear.
  }
}

async function fetchRemoteCatalog() {
  const response = await fetch("./data/regulations.seed.json");
  if (!response.ok) throw new Error("Unable to load seed data");
  const seed = await response.json();
  let auto = [];
  try {
    const autoResponse = await fetch("./data/regulations.auto.json");
    if (autoResponse.ok) {
      const autoPayload = await autoResponse.json();
      auto = Array.isArray(autoPayload) ? autoPayload : (autoPayload.regulations || []);
    }
  } catch (_err) {
    auto = [];
  }
  return canonicalize([...seed, ...auto]);
}

function mergeLocalImports(remote) {
  const local = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  const merged = canonicalize([...remote, ...local]);
  const dedup = new Map();
  for (const item of merged) {
    dedup.set(item.code, item);
  }
  return Array.from(dedup.values());
}

export async function loadCatalog() {
  if (catalogMemo) return mergeLocalImports(catalogMemo);

  const cache = readCatalogCache();
  if (cache) {
    catalogMemo = cache.regulations;
    const age = Date.now() - Number(cache.saved_at || 0);
    if (age > CATALOG_CACHE_TTL_MS) {
      // Old cache: try a fresh copy now, keep the old one if the network fails.
      try {
        catalogMemo = await fetchRemoteCatalog();
        writeCatalogCache(catalogMemo);
      } catch (_err) {
        // Offline or blocked: stale data is better than no data.
      }
    } else {
      // Fresh cache: refresh quietly for the next page load.
      fetchRemoteCatalog()
        .then((remote) => writeCatalogCache(remote))
        .catch(() => {});
    }
    return mergeLocalImports(catalogMemo);
  }

  const remote = await fetchRemoteCatalog();
  writeCatalogCache(remote);
  catalogMemo = remote;
  return mergeLocalImports(remote);
}

// ── AI and News: server proxy first, browser key as fallback ──
const PROXY = { ai: "/api/ai", news: "/api/news" };

// Set on the error of a call the server proxy refused because of the rate limit.
export const RATE_LIMIT_CODE = "RATE_LIMITED";
const RATE_LIMIT_FALLBACK_SECONDS = 60;

function rateLimitError(retryAfter) {
  const seconds = Math.max(1, Math.round(Number(retryAfter) || RATE_LIMIT_FALLBACK_SECONDS));
  const error = new Error(
    `Too many requests. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`
  );
  error.code = RATE_LIMIT_CODE;
  error.retryAfter = seconds;
  return error;
}

// The message to show for a rate-limited call, or "" for any other error.
export function rateLimitMessage(err) {
  return err?.code === RATE_LIMIT_CODE ? err.message : "";
}

// Returns null when the proxy is missing (static hosting, or no server key).
async function callProxy(path, payload) {
  let response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (_err) {
    return null;
  }
  if (response.status === 404 || response.status === 405 || response.status === 501) return null;
  const data = await response.json().catch(() => ({}));
  if (response.status === 429) {
    const headerSeconds = Number(response.headers?.get?.("Retry-After"));
    throw rateLimitError(data.retryAfter || headerSeconds);
  }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function selectedProvider() {
  const provider = getApiKeys().aiProvider || DEFAULT_PROVIDER;
  return isKnownProvider(provider) ? provider : DEFAULT_PROVIDER;
}

// Direct call with the user's own key. Only used when there is no proxy.
async function callProviderDirect(input) {
  const provider = selectedProvider();
  const apiKey = getApiKeys()[provider];
  if (!apiKey) throw new Error("NO_KEY");
  const spec = providerRequest(provider, { ...input, apiKey });
  const response = await fetch(spec.url, {
    method: "POST",
    headers: spec.headers,
    body: JSON.stringify(spec.body),
  });
  const data = await response.json().catch(() => ({}));
  const error = readProviderError(data);
  if (error) throw new Error(error);
  return readProviderText(provider, data);
}

export async function callAI(prompt) {
  const proxied = await callProxy(PROXY.ai, { prompt });
  if (proxied) return proxied.text || "";
  return callProviderDirect({ prompt });
}

export async function callAIChat(messages) {
  const proxied = await callProxy(PROXY.ai, { messages });
  if (proxied) return proxied.text || "";
  return callProviderDirect({ messages });
}

// Returns news articles. Throws NO_NEWS_KEY when neither proxy nor key is set.
export async function searchNews(query, max = 3) {
  const proxied = await callProxy(PROXY.news, { query, max });
  if (proxied) return Array.isArray(proxied.articles) ? proxied.articles : [];

  const keys = getApiKeys();
  if (!keys.gnews) throw new Error("NO_NEWS_KEY");
  const response = await fetch(
    `https://gnews.io/api/v4/search?q=${encodeURIComponent(query)}&lang=en&max=${max}&apikey=${encodeURIComponent(keys.gnews)}`
  );
  if (!response.ok) throw new Error(`News request failed (${response.status})`);
  const data = await response.json().catch(() => ({}));
  return Array.isArray(data.articles) ? data.articles : [];
}
