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

// ── Citation Checks (local exact / normalized match) ──
export function normalizeCitationText(value) {
  return String(value ?? "")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function verifyCitation(quote, sourceText) {
  const rawQuote = String(quote ?? "").trim();
  const rawSource = String(sourceText ?? "");
  if (!rawQuote || !rawSource.trim()) return { status: "unverified", method: null };
  if (rawSource.includes(rawQuote)) return { status: "verified", method: "exact" };
  const normalizedQuote = normalizeCitationText(rawQuote).toLowerCase();
  const normalizedSource = normalizeCitationText(rawSource).toLowerCase();
  if (normalizedQuote && normalizedSource.includes(normalizedQuote)) {
    return { status: "verified", method: "normalized" };
  }
  return { status: "unverified", method: null };
}

export function extractQuotedClaims(text) {
  const claims = [];
  const re = /["\u201C]([^"\u201D]{8,})["\u201D]/g;
  let match;
  while ((match = re.exec(String(text ?? ""))) !== null) {
    const quote = match[1].trim();
    if (quote) claims.push(quote);
  }
  return claims;
}

export function checkCitations(text, sourceText) {
  const claims = extractQuotedClaims(text).map((quote) => ({
    quote,
    ...verifyCitation(quote, sourceText),
  }));
  const verified = claims.filter((c) => c.status === "verified").length;
  const unverified = claims.filter((c) => c.status === "unverified").length;
  return { claims, total: claims.length, verified, unverified };
}

export function citationStatusText(check) {
  if (!check || !check.total) return "No quoted source claims found. Review this output for accuracy.";
  if (!check.unverified) return `${check.verified} of ${check.total} quoted claims matched the rule source.`;
  return `${check.unverified} of ${check.total} quoted claims did not match the rule source \u2014 marked unverified.`;
}

export function markUnverifiedQuotes(text, sourceText) {
  const source = String(text ?? "");
  const re = /["\u201C]([^"\u201D]{8,})["\u201D]/g;
  let html = "";
  let lastIndex = 0;
  let match;
  while ((match = re.exec(source)) !== null) {
    html += escapeHtml(source.slice(lastIndex, match.index));
    const result = verifyCitation(match[1], sourceText);
    if (result.status === "verified") {
      html += escapeHtml(match[0]);
    } else {
      html += `<span class="citation-unverified" title="Quote not found in the rule source">${escapeHtml(match[0])}<span class="citation-flag">unverified</span></span>`;
    }
    lastIndex = match.index + match[0].length;
  }
  html += escapeHtml(source.slice(lastIndex));
  return html;
}

export function ruleSourceText(reg) {
  if (!reg) return "";
  return [reg.source_excerpt, reg.summary].filter(Boolean).join(" ");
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
  if (saved) {
    document.documentElement.setAttribute("data-theme", saved);
  } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
    document.documentElement.setAttribute("data-theme", "dark");
  }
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
  el.innerHTML = isDark
    ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  el.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
  el.title = isDark ? "Switch to light mode" : "Switch to dark mode";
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
    { id: "dashboard", label: "Dashboard", href: "dashboard.html" },
    { id: "compare", label: "Compare", href: "compare.html" },
    { id: "checklist", label: "Checklist", href: "checklist.html" },
    { id: "news", label: "News", href: "news.html" },
    { id: "chat", label: "AI Chat", href: "chat.html" },
    { id: "settings", label: "Settings", href: "settings.html" },
  ];
  const header = document.createElement("header");
  header.className = "site-header";
  header.setAttribute("role", "banner");
  const navLinks = pages.map((p) =>
    `<a href="${p.href}" class="nav-link${p.id === activePage ? " active" : ""}"${p.id === activePage ? ' aria-current="page"' : ""}>${p.label}</a>`
  ).join("");
  header.innerHTML = `
    <nav class="site-nav" role="navigation" aria-label="Primary">
      <a class="site-brand" href="index.html">
        <span class="brand-mark" aria-hidden="true"></span>
        <span>LexScope Atlas</span>
      </a>
      <div id="siteNavLinks" class="site-nav-links">
        ${navLinks}
      </div>
      <button type="button" class="theme-toggle" id="themeToggle" aria-label="Switch theme"></button>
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
    </nav>
  `;
  return header;
}

// ── Shared Page Shell ──
export function initPage(activePage) {
  if (!document.querySelector(".site-header")) {
    const header = renderNav(activePage);
    const skipLink = document.querySelector(".skip-link");
    if (skipLink && skipLink.parentNode === document.body) {
      document.body.insertBefore(header, skipLink.nextSibling);
    } else {
      document.body.prepend(header);
    }
  }

  initTheme();
  const themeBtn = document.getElementById("themeToggle");
  if (themeBtn) themeBtn.addEventListener("click", toggleTheme);

  const header = document.querySelector(".site-header");
  if (header) {
    const navToggle = header.querySelector(".nav-toggle");
    const navLinks = header.querySelector(".site-nav-links");
    const closeMenu = () => {
      if (navLinks) navLinks.classList.remove("open");
      if (navToggle) navToggle.setAttribute("aria-expanded", "false");
    };
    if (navToggle && navLinks) {
      navToggle.addEventListener("click", () => {
        const isOpen = navLinks.classList.toggle("open");
        navToggle.setAttribute("aria-expanded", String(isOpen));
      });
      navLinks.querySelectorAll("a").forEach((link) => {
        link.addEventListener("click", closeMenu);
      });
      document.addEventListener("click", (event) => {
        if (!navLinks.classList.contains("open")) return;
        if (!header.contains(event.target)) closeMenu();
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
  const local = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  const merged = canonicalize([...seed, ...auto, ...local]);
  const dedup = new Map();
  for (const item of merged) {
    dedup.set(item.code, item);
  }
  return Array.from(dedup.values());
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
