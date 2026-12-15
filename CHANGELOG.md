# Changelog — LexScope Atlas

## Unreleased — Rule traceability

### New
- Each rule version in the packs now carries `source_clause`, `source_quote`, `last_verified` and `reviewer`. The seed pack (49 versions) and the India extension pack (1 version) are filled; dates are 2026-12-15 and the reviewer is marked as an AI-assisted draft with legal review pending
- `engine.js`: `normalizeTraceability()` fills the four fields on each version in `canonicalize()`, and `evaluateOne()` copies the chosen version's fields into the result
- `index.html`: the result details ("Show details") now show a "Source and review trail" block with source clause, source quote, last verified date and reviewer. Missing values read "Not recorded"
- `scripts/sync_regulations.py`: keeps the four fields when it rebuilds `data/regulations.auto.json`

### Changed
- `shared.js`: the catalog cache key is now `lexscope_catalog_cache_v2`, so browsers fetch the packs with the new fields

### Tests
- `tests/engine.test.js`: tests for `normalizeTraceability`, traceability on versions and flat rules, version-specific metadata in results and empty defaults
- `tests/scenarios.test.js`: checks every version in both packs has all four fields, plus CCPA v1 and CPRA v2 clauses in results
- `tests/page-regressions.test.js`: checks the result details wire the four fields
- Total suite: 176 tests across 7 files

## Unreleased — Missing facts ask for review

### Changed
- `engine.js`: a rule that needs a profile value that is missing now gives `applicable: false`, `needs_review: true` and a `missing_facts` list, instead of "applies" with confidence 1. The reason starts with "Needs review: ..."
- `engine.js`: missing facts count against confidence: `pass / (pass + fail + missing)`
- `engine.js`: exemption criteria that need a missing value also ask for review; a failed criterion still settles the exemption
- `engine.js`: scope checks with no condition in the rule (for example no market condition) are `neutral`, not `pass`. The reason text no longer names checks the rule does not have
- `index.html`, `dashboard.html`, `compare.html`, `shared.css`: pages show a Needs review count, tab, card style and cell style; CSV and PDF exports include the review state

### Tests
- `tests/engine.test.js`: new tests for missing facts, exemptions, branch rules, neutral scope checks and the reason text (the old "missing is neutral" test now expects review)
- `tests/scenarios.test.js`: 3 new tests with an incomplete real-catalog profile
- `tests/page-regressions.test.js`: checks the Needs Review state on the index and compare pages
- Total suite: 166 tests across 7 files

## Unreleased — API keys move behind a server proxy

### New
- `api/ai.js`: `POST /api/ai` proxies Gemini, OpenAI and Groq. The key comes from the server environment (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, optional `AI_PROVIDER`)
- `api/news.js`: `POST /api/news` proxies GNews with `GNEWS_API_KEY`
- `lib/ai-providers.js`: one place for provider URLs, models and response parsing, used by the proxy
- `lib/rate-limit.js`: per-IP limit on the proxy. One client gets 20 calls a minute for AI and 20 for news; over that it gets `429` with a `Retry-After` header and a plain message
- The counters live in a shared Redis store (Vercel KV or Upstash, over the REST API with `fetch`), so the limit holds across serverless instances. `KV_REST_API_URL`/`KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` set it
- `shared.js`: `rateLimitMessage(err)` gives the page text "Too many requests. Try again in N seconds." for a `429`, and the pages that call the proxy show it
- `.env.example`: the variable names, with no values

### Changed
- `shared.js`: `callAI()`, `callAIChat()` and the new `searchNews()` call the proxy first. They fall back to a browser key only when the proxy answers `404`, `405` or `501`
- `index.html`, `news.html`: news loading uses `searchNews()`; the API-key prompt now names the server variable
- `settings.html`: copy explains that browser keys are only a fallback

### Limits
- Without a shared store the counters fall back to one instance's memory. If the store fails, calls are allowed so an outage does not stop the app.
- Requests still fall back to a browser key when no server key is set, so a user's own key is still visible to that tab.

### Tests
- New `tests/ai-proxy.test.js`: 18 tests for provider requests, proxy-first calls, the fallback and news search
- New `tests/rate-limit.test.js`: 25 tests for the IP read, the memory and shared-store windows, the `429` reply, both proxy handlers, the browser message and the pages that show it
- Total suite: 153 tests across 7 files

## Unreleased — Loading and error states

### Improvements
- New shared loading helpers in `shared.js`: `skeletonHtml()`, `showSkeleton()` and `setBtnLoading()`
- Every long action now shows a skeleton placeholder and a disabled, spinning button:
  Evaluate (index), Compare, Generate Checklist (AI), Regulatory News (index tab and news page)
- Skeleton shimmer styles and animated chat typing dots added to `shared.css`, with a `prefers-reduced-motion` fallback
- `aria-busy` and `role="status"` added, so screen readers hear the loading state

### Bug Fixes
- `evaluate()` had no error handling: a failed catalog fetch left the button stuck in the loading state forever. It now restores the button and shows a retry button
- The Compare page had the same stuck-button problem; fixed with a `finally` block
- Chat send button is disabled while a reply is pending, so a second message cannot double-send

### Loading polish
- Skeleton placeholders now wait 200 ms (`SKELETON_DELAY_MS`) before they appear, so a fast load shows nothing
- `showSkeleton()` returns a cancel function; every caller cancels it in `finally`
- The regulation catalog is cached in `localStorage` under `lexscope_catalog_cache_v1`, keyed with a timestamp
  - A cache younger than 24 hours is served at once and refreshed in the background
  - An older cache is refreshed first, and kept if the network fails
  - Local imports are always merged on top of the cached data, so imports show up immediately
  - `clearCatalogCache()` drops both the memory copy and the stored copy

### Tests
- New `tests/loading.test.js`: 20 tests for `skeletonHtml`, `showSkeleton`, `setBtnLoading` and catalog caching
- Total suite: 110 tests across 5 files

### Trade-offs
- Loading states are visual only. Data and AI calls are unchanged.
- A cached catalog can be up to one page load behind a new regulation pack. The background refresh fixes it on the next load.

## v3.0.0 — 2026-03-20

### New Features

#### Multi-Provider AI Support
- Added AI provider selector in Settings: **Gemini**, **OpenAI (ChatGPT)**, and **Groq (free)**
- Users can bring their own API key for any provider
- All AI features (Summarize, Chat, Checklist) automatically route to the selected provider
- New shared `callAI()` and `callAIChat()` helpers in `shared.js`
  - **Gemini**: `gemini-2.0-flash` via `generativelanguage.googleapis.com`
  - **OpenAI**: `gpt-4o-mini` via `api.openai.com`
  - **Groq**: `llama-3.3-70b-versatile` via `api.groq.com` (free tier available)
- Graceful "Add AI key in Settings" prompts when no key is configured

#### AI Regulation Summarizer (`index.html`)
- New "Summarize" button on every regulation card
- Generates a 3-4 sentence AI summary of what the regulation means for the company
- Summaries are cached in `sessionStorage` to avoid redundant API calls
- Works with any configured AI provider

#### Compliance Checklist (`checklist.html`)
- New dedicated page for AI-generated compliance checklists
- Dropdown of applicable regulations (from last evaluation)
- "Generate" button produces 8-12 actionable compliance items
- Interactive checkboxes with state persisted in `localStorage` per regulation
- Checkbox state survives page reloads and browser restarts

#### Jurisdiction Comparison (`compare.html`)
- New dedicated page for side-by-side jurisdiction comparison
- Two jurisdiction dropdowns populated from all supported jurisdictions
- "Compare" runs the evaluation engine client-side — no API calls needed
- Results displayed in a color-coded table:
  - Green = applicable, Red = not applicable
  - Highlighted rows where jurisdictions differ
  - Confidence percentage and diff for each regulation
- Summary stats: total regulations, differences, both applicable, neither

### Bug Fixes

#### Extraterritorial Regulation Logic (Critical Fix)
- **Problem**: An India-based company serving EU markets was incorrectly told EU AI Act, GDPR, etc. were "not applicable" because the home jurisdiction check failed (`IN` not in `["EU"]`), even though served markets overlapped
- **Root cause**: The engine treated home jurisdiction as a hard gate for ALL regulations — any single failed dimension check made the entire regulation "not applicable"
- **Fix**: Market-based regulations (those with `markets_any` populated) now pass the jurisdiction check if **either** the home jurisdiction matches **or** the served markets overlap
- Regulations correctly show "Applies via served markets (extraterritorial reach)" for foreign companies serving those markets
- Pure jurisdiction-only regulations (empty `markets_any`) remain unchanged
- **Impact**: 11+ regulations now correctly apply for cross-border scenarios (EU AI Act, GDPR, UK GDPR, CCPA, Singapore PDPA, UAE PDPL, Brazil LGPD, Canada PIPEDA, etc.)

### Improvements

#### Updated Navigation
- Nav bar now includes 7 links: **Evaluate | Dashboard | Checklist | Compare | News | AI Chat | Settings**

#### Settings Page Enhancements
- AI Provider radio group (Gemini / OpenAI / Groq)
- OpenAI API Key and Groq API Key input fields
- All keys saved to the same `lexscope_api_keys_v1` localStorage key

#### Chat Page Update
- Replaced hardcoded Gemini API calls with shared `callAIChat()` multi-provider helper
- Updated subtitle to reflect multi-provider support

#### Shared Infrastructure
- Extracted `loadCatalog()` from `index.html` to `shared.js` for reuse across pages (compare.html, etc.)
- Catalog loading: seed + auto + localStorage imports → canonicalize → deduplicate

### Tests

#### Cross-Jurisdiction Scenario Tests (30 new tests)
- **Scenario 1: India AI company → global markets** (10 tests)
  - EU AI Act, GDPR, UK GDPR, CCPA, PDPA all apply via extraterritorial reach
  - HIPAA doesn't apply (wrong industry); India DPDPA doesn't apply (not in markets)
- **Scenario 2: US finserv → EU/UK** (6 tests)
  - EU GDPR, UK GDPR, GLBA apply; EU AI Act doesn't (wrong product)
- **Scenario 3: EU-native SME** (4 tests)
  - Direct jurisdiction match works; foreign regs don't leak in
- **Scenario 4: Singapore startup → global SaaS** (4 tests)
  - Home SG PDPA + EU GDPR via markets; revenue thresholds still gate correctly
- **Scenario 5: Edge cases** (3 tests)
  - Empty markets, single foreign market, jurisdiction-only regulations
- **Scenario 6: Detail messages** (3 tests)
  - Correct text for "Matches jurisdiction scope", "extraterritorial reach", and "outside this rule scope"

**Total test suite: 81 tests (51 engine + 30 scenarios), all passing.**

### Files Changed

| File | Action | Description |
|------|--------|-------------|
| `shared.js` | Modified | Added `callAI()`, `callAIChat()`, `loadCatalog()`, updated nav |
| `shared.css` | Modified | Added summarize, checklist, and comparison table styles |
| `settings.html` | Modified | AI provider selector + OpenAI/Groq key fields |
| `index.html` | Modified | Summarize button in regulation cards, uses shared `loadCatalog` |
| `chat.html` | Modified | Uses shared `callAIChat()` instead of hardcoded Gemini |
| `engine.js` | Modified | Fixed jurisdiction check for market-based extraterritorial regulations |
| `checklist.html` | Created | Compliance checklist generator page |
| `compare.html` | Created | Jurisdiction comparison page |
| `tests/scenarios.test.js` | Created | 30 cross-jurisdiction scenario tests |

---

## v2.0.0 — Previous Release

- Multi-page feature expansion: Dashboard, News, AI Chat, Settings
- Engine module with tests, CI, dark mode, timeline, dependencies, PDF, shareable URLs
- Real thresholds/exemptions, branching rules, export, profiles, and comparison mode
- Vercel deployment
