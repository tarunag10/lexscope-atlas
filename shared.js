import { canonicalize } from "./engine.js";

// ── Shared Constants ──
export const STORAGE_KEY = "lexscope_atlas_imports_v1";
export const PROFILES_KEY = "lexscope_profiles_v1";
export const THEME_KEY = "lexscope_theme";
export const API_KEYS_KEY = "lexscope_api_keys_v1";
export const CATALOG_CACHE_KEY = "lexscope_catalog_cache_v1";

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

// ── Multi-Provider AI ──
export async function callAI(prompt) {
  const keys = getApiKeys();
  const provider = keys.aiProvider || "gemini";

  if (provider === "gemini") {
    if (!keys.gemini) throw new Error("NO_KEY");
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${keys.gemini}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }]
        })
      }
    );
    const data = await resp.json();
    if (data.error) throw new Error(data.error.message || "Gemini API error");
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  }

  if (provider === "openai") {
    if (!keys.openai) throw new Error("NO_KEY");
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${keys.openai}`
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }]
      })
    });
    const data = await resp.json();
    if (data.error) throw new Error(data.error.message || "OpenAI API error");
    return data?.choices?.[0]?.message?.content || "";
  }

  if (provider === "groq") {
    if (!keys.groq) throw new Error("NO_KEY");
    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${keys.groq}`
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages: [{ role: "user", content: prompt }]
      })
    });
    const data = await resp.json();
    if (data.error) throw new Error(data.error.message || "Groq API error");
    return data?.choices?.[0]?.message?.content || "";
  }

  throw new Error("NO_KEY");
}

export async function callAIChat(messages) {
  const keys = getApiKeys();
  const provider = keys.aiProvider || "gemini";

  if (provider === "gemini") {
    if (!keys.gemini) throw new Error("NO_KEY");
    const contents = messages.map(m => ({
      role: m.role === "assistant" ? "model" : m.role,
      parts: [{ text: m.content }]
    }));
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${keys.gemini}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents })
      }
    );
    const data = await resp.json();
    if (data.error) throw new Error(data.error.message || "Gemini API error");
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  }

  if (provider === "openai") {
    if (!keys.openai) throw new Error("NO_KEY");
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${keys.openai}`
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: messages.map(m => ({ role: m.role, content: m.content }))
      })
    });
    const data = await resp.json();
    if (data.error) throw new Error(data.error.message || "OpenAI API error");
    return data?.choices?.[0]?.message?.content || "";
  }

  if (provider === "groq") {
    if (!keys.groq) throw new Error("NO_KEY");
    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${keys.groq}`
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages: messages.map(m => ({ role: m.role, content: m.content }))
      })
    });
    const data = await resp.json();
    if (data.error) throw new Error(data.error.message || "Groq API error");
    return data?.choices?.[0]?.message?.content || "";
  }

  throw new Error("NO_KEY");
}
