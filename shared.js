import { canonicalize } from "./engine.js";

// ── Shared Constants ──
export const STORAGE_KEY = "lexscope_atlas_imports_v1";
export const PROFILES_KEY = "lexscope_profiles_v1";
export const THEME_KEY = "lexscope_theme";
export const API_KEYS_KEY = "lexscope_api_keys_v1";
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

// ── CSV ──
export function csvField(value) {
  let text = String(value ?? "");
  // Neutralise spreadsheet formula injection in exports.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

// ── Safe JSON / Storage ──
export function safeJsonParse(text, fallback = null) {
  if (typeof text !== "string" || !text.trim()) return fallback;
  try {
    const value = JSON.parse(text);
    return value === null || value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

export function readJsonStorage(storage, key, fallback) {
  try {
    const parsed = safeJsonParse(storage.getItem(key), fallback);
    return parsed === null || typeof parsed !== "object" ? fallback : parsed;
  } catch {
    return fallback;
  }
}

// ── API Keys ──
export function getApiKeys() {
  return readJsonStorage(localStorage, API_KEYS_KEY, {});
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
    `<a href="${p.href}" class="nav-link${p.id === activePage ? " active" : ""}"${p.id === activePage ? ' aria-current="page"' : ""}>${p.label}</a>`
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

// ── Load Catalog (shared across pages) ──
export async function loadCatalog() {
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
  const local = readJsonStorage(localStorage, STORAGE_KEY, []);
  const localItems = Array.isArray(local) ? local : [];
  const merged = canonicalize([...seed, ...auto, ...localItems]);
  const dedup = new Map();
  for (const item of merged) {
    dedup.set(item.code, item);
  }
  return Array.from(dedup.values());
}

// ── AI Provider Requests ──
// Keys are bring-your-own and stay in this browser only. No request is sent
// without an explicit user-configured provider key.
export const AI_PROVIDERS = {
  gemini: {
    label: "Gemini",
    url: (key) => `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(key)}`,
    headers: (key) => ({ "Content-Type": "application/json" }),
    body: (messages) => ({
      contents: messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
    }),
    extract: (data) => data?.candidates?.[0]?.content?.parts?.[0]?.text || "",
  },
  openai: {
    label: "OpenAI",
    url: () => "https://api.openai.com/v1/chat/completions",
    headers: (key) => ({ "Content-Type": "application/json", Authorization: `Bearer ${key}` }),
    body: (messages) => ({ model: "gpt-4o-mini", messages }),
    extract: (data) => data?.choices?.[0]?.message?.content || "",
  },
  groq: {
    label: "Groq",
    url: () => "https://api.groq.com/openai/v1/chat/completions",
    headers: (key) => ({ "Content-Type": "application/json", Authorization: `Bearer ${key}` }),
    body: (messages) => ({ model: "llama-3.3-70b-versatile", messages }),
    extract: (data) => data?.choices?.[0]?.message?.content || "",
  },
};

export async function requestAI(provider, key, messages) {
  const spec = AI_PROVIDERS[provider];
  if (!spec || !key) throw new Error("NO_KEY");

  let resp;
  try {
    resp = await fetch(spec.url(key), {
      method: "POST",
      headers: spec.headers(key),
      body: JSON.stringify(spec.body(messages)),
    });
  } catch (_err) {
    throw new Error(`${spec.label} request failed. Check your connection and try again.`);
  }

  let data = null;
  try {
    data = await resp.json();
  } catch (_err) {
    data = null;
  }

  if (!resp.ok) {
    const message = data?.error?.message || data?.message || `${spec.label} API error (HTTP ${resp.status})`;
    throw new Error(String(message));
  }
  if (data?.error) throw new Error(data.error.message || `${spec.label} API error`);
  return spec.extract(data || {});
}

export async function callAI(prompt) {
  const keys = getApiKeys();
  const provider = keys.aiProvider || "gemini";
  return requestAI(provider, keys[provider], [{ role: "user", content: prompt }]);
}

export async function callAIChat(messages) {
  const keys = getApiKeys();
  const provider = keys.aiProvider || "gemini";
  return requestAI(provider, keys[provider], messages.map((m) => ({ role: m.role, content: m.content })));
}
