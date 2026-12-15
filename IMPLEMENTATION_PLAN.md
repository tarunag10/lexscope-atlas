# LexScope Atlas — Implementation Plan

Last updated: 2026-12-15

## 0. Open-source incorporation (top priority)

Review of MikeOSS, LQ.AI, LegalLean, and related open-source legal repos, and what LexScope Atlas can take from each. Do these before the older backlog in section 1.

### Sources reviewed

| Project | License | What it is | What LexScope can take | Priority |
|---|---|---|---|---|
| [MikeOSS](https://github.com/open-legal-products/mike) (`open-legal-products/mike`) | MIT (repo page). Some third-party summaries say AGPL-3.0; check `LICENSE` before copying code | Self-hosted legal AI platform: document chat with citations, projects, tabular review, SKILL.md workflows, CourtListener research, tamper-evident exports, MCP connectors | Tamper-evident export pattern; citation-grounded answers; skill/workflow format; egress/connector design | High |
| [Mike Workflows](https://github.com/open-legal-products/mike-workflows) | MIT | Portable `SKILL.md` assistant and tabular-review workflows with a schema and validator | Skill folder layout (`SKILL.md` + YAML frontmatter), workflow packs, validator script | High |
| [LQ.AI](https://github.com/LegalQuants/lq-ai) | Apache-2.0 | Self-hosted legal AI: four-stage citation engine (exact, tolerant, paraphrase judge, ensemble), anonymization layer, inference tiers, audited inference gateway, playbooks, MCP, CourtListener | Citation verification cascade; server-side AI gateway with audit log and optional anonymization; inference-tier badge; playbook model; multi-state conflict resolution | High |
| [PrivacyQuant](https://github.com/LegalQuants/privacyquant) | MIT | Versioned US state privacy law knowledge graph (146 nodes, 20 statutes) with 18 deterministic MCP tools | Statutory node schema with git hashes and effective dates; applicability matrix and conflict resolution; deterministic risk score; citation audit; DOCX memo generation; enforcement corpus | High |
| [LegalLean](https://github.com/edu-ap/legal-lean) | MIT | Lean 4 framework for machine-checkable legal rules | Concepts to copy into our schema: `LegalRule`, defeasibility metadata, `FormalisationBoundary`, `RequiresHumanDetermination`, `Vague`, `Discretionary`, open-texture notes, claim-evidence JSON IR | High (schema), Medium (lean proofs) |
| [CourtListener](https://github.com/freelawproject/courtlistener) | AGPL-3.0 (verify) | US case law, docket, citation lookup APIs, webhooks, MCP | Optional server-side citation lookup and authority enrichment for US regulations. Use the API only; do not copy AGPL code into the app | Medium |
| [OpenContracts](https://github.com/Open-Source-Legal/OpenContracts) | MIT | Document intelligence platform: annotation, structured extraction, statutory citation graph, MCP server | Policy document analysis and a real citation graph built from `related_regulations` | Medium |
| [Catala](https://github.com/CatalaLang/catala) | Apache-2.0 | DSL for literate statute programming with default logic | Modelling pattern for exceptions and branching rules; optional formal verification track | Low |
| [Docassemble](https://docassemble.org/) | Open source (verify license) | Guided interviews and document assembly | Guided intake for missing profile facts; DOCX/PDF output | Low |
| Other OSS: LexNLP, Blackstone, LegalBench, anylegal-oss | Mixed | Legal entity/citation extraction, UK/Commonwealth NLP, legal reasoning benchmark, MIT skill harness | Citation/amount extraction, benchmark-style tests, SKILL.md loader | Low |

### What to add, in order

#### P0 — Rule trust and data quality (fits the current static app, low risk)

1. **Provenance and "human judgment" flags on every rule version** (LegalLean, PrivacyQuant, Mike)
   - Add to the rule version schema in `engine.js` `canonicalize()`: `source_citation` (Article/Section/paragraph), `source_excerpt`, `retrieved_at`, `catalog_version`, `verification_level` (`deterministic`, `threshold`, `human_judgment`), `open_text_notes`, `defeats` (rule codes that override this rule), and `exceptions` (keep existing `exemptions`).
   - Show the citation and a "machine-checkable match" or "needs human review" label in each result check and detail message.
   - Update `prompts/regulation_generation_prompt.md` to require these fields.
   - Files: `engine.js`, `index.html`, `prompts/regulation_generation_prompt.md`, `data/*.json`, `tests/engine.test.js`.

2. **Source-grounded AI output with a local citation check** (LQ.AI citation engine, PrivacyQuant citation audit)
   - AI summaries and checklist items must quote from `source_excerpt` or the rule summary. Add a helper in `shared.js` that runs a first-stage exact and normalized (whitespace/smart-quote folded) citation match before rendering. Show unmatched claims as "unverified".
   - Keep the paraphrase judge and ensemble stages for the backend proxy in item 6.
   - Files: `shared.js`, `checklist.html`, `chat.html`, `index.html`, `tests/shared.test.js`.

3. **Adopt PrivacyQuant-style statutory nodes and US state privacy data** (PrivacyQuant)
   - Add an import path in `scripts/sync_regulations.py` for YAML/JSON statutory nodes that carry effective dates, source URLs, and git hashes. Use it to add a US state privacy pack (CCPA/CPRA and the other 20 statutes) as `data/regulations.auto.json` sources.
   - Add multi-jurisdiction "compliance ceiling" logic to `compare.html`: for applicable states, show the strictest requirement, not only per-rule differences.
   - Files: `scripts/sync_regulations.py`, `data/regulation_sources.json`, `engine.js`, `compare.html`, tests.

4. **Move prompts into portable skill files** (Mike Workflows, LQ.AI skills)
   - Convert checklist, chat, and summary prompts into `skills/<name>/SKILL.md` with YAML frontmatter (`name`, `description`, `license`, `metadata`).
   - Add a small validator script and one sample skill pack. Keep `prompts/regulation_generation_prompt.md` for catalog generation.
   - Files: `skills/` (new), `scripts/validate_skills.py` (new), `checklist.html`, `chat.html`, `shared.js`.

5. **Playbook-driven checklists** (LQ.AI playbooks, PrivacyQuant deterministic tools)
   - Generate checklist steps from rule metadata (thresholds, dates, exemptions, authority) as deterministic base items, then let AI reword only. Add DSAR-style deadline and routing fields to rules later.
   - Files: `checklist.html`, `engine.js`, `shared.js`, tests.

#### P1 — Governance, audit, and data connections

6. **Server-side AI gateway with audit log and anonymization** (LQ.AI inference gateway; also fixes APP_REVIEW_FINDINGS Finding 3)
   - Move `callAI()` and `callAIChat()` provider calls out of the browser. Keep keys in server environment variables. The current code sends Gemini/OpenAI/Groq keys from `localStorage` directly to providers (`shared.js`).
   - Record per request: provider, model, tier, timestamp, prompt hash, and status. Add optional anonymization of company names, emails, and addresses before the call, and a UI badge showing the inference path (local/Ollama vs cloud).
   - Files: `shared.js`, `settings.html`, backend proxy (`backend/server.py` or serverless API), tests.

7. **Tamper-evident evaluation records and exports** (Mike tamper-evident exports)
   - Add a hash-chained audit record for each evaluation: SHA-256 of profile, as-of date, catalog version, engine version, and result, linked to the previous record. Verify the chain on load. Include the record ID and catalog version in PDF/print exports.
   - Files: `shared.js`, `dashboard.html`, `index.html` export/print paths, tests.

8. **Authority and citation verification via CourtListener** (CourtListener, Mike, LQ.AI)
   - Add an optional server-side lookup for US authorities and citations. Use the public API only (license is AGPL; no code reuse). Gate it behind a setting and rate limit it.
   - Files: backend proxy, `shared.js`, `settings.html`, tests.

9. **Document-to-rule grounding** (OpenContracts, LQ.AI)
   - Let a user upload a policy document, annotate paragraphs, and link them to applicable rules and to `related_regulations`. Build a citation graph view from regulation to regulation and from policy to regulation.
   - Files: `index.html` or new `documents.html`, `engine.js` `buildDependencyGraph`, backend for file parsing.

#### P2 — Formal verification and ecosystem

10. **Formal rule checks for high-stakes rules** (LegalLean, Catala)
    - Encode effective-date, threshold, and arithmetic rules in a test/CI track and check for gaps and contradictions across versions and branch rules (`BRANCH_RULES`). Optionally export rules to a LegalLean-style claim-evidence JSON IR. Keep Lean/Catala out of the app runtime.
    - Files: `tests/`, `scripts/`, `docs/verification.md` (new).

11. **Public API and MCP server** (PrivacyQuant, OpenContracts, LQ.AI, Mike)
    - Expose deterministic tools (`check_applicability`, `compare_jurisdictions`, `explain_rule`, `score_risk`) over REST and MCP. Make LLM use optional and audited.
    - Files: backend API routes, MCP server module, docs.

12. **Guided intake and memo generation** (PrivacyQuant memos, Docassemble, Mike Word add-in)
    - Ask only for missing profile facts in a guided flow (extends the current missing-fact review prompt), then generate a DOCX/PDF compliance memo with sources, as-of date, assumptions, and disclaimer.
    - Files: `index.html`, new memo generator, backend.

13. **Evaluation harness** (LegalBench, existing scenario tests)
    - Expand `tests/scenarios.test.js` with cross-jurisdiction and time-travel cases before and after each change. Add tests for citations, provenance labels, and audit chain.

### Licensing and attribution guardrails

- Add `THIRD_PARTY_NOTICES.md` and a `CREDITS.md` section for every reused snippet, skill, schema, or data pack.
- MIT and Apache-2.0 reuse is allowed with notice and license text. Mike's license needs a check: the GitHub repo page says MIT, but a third-party review says AGPL-3.0. Read `LICENSE` before copying code.
- CourtListener is AGPL-3.0. Use its API and data; do not copy its code into LexScope Atlas unless the project accepts AGPL terms.
- Public statutory text can be used, but PrivacyQuant's node notes and crosswalks are MIT-licensed original work: keep attribution.
- Do not bundle third-party data without recording its version, source URL, and retrieval date.

### First milestone (suggested 2-week slice)

1. Add provenance, citation, and `verification_level` fields to `canonicalize()` and the generation prompt; render them in results.
2. Add exact and normalized citation checks to AI summaries and checklist items.
3. Convert checklist and chat prompts to `skills/*/SKILL.md` with a validator.
4. Hash-chain evaluation history and include catalog/engine versions in exports.
5. Start the server-side AI gateway design and key migration.

---

## 1. Existing app backlog

Carried over from `APP_REVIEW_FINDINGS.md`, `FEATURE_IDEAS.md`, and `CHANGELOG.md`.

### Open review items
- Finding 3: API keys are stored in `localStorage` and sent from the browser. Move AI/news calls behind a server proxy (covered by item 6 above).

### UI/UX ideas
- Replace the markets multi-select with searchable chips.
- Add filters and sorting to results (applicable only, confidence, jurisdiction, authority, changed since last run).
- Add a compact next-action row to each applicable regulation card.
- Make the primary Evaluate action sticky on mobile.
- Add clearer AI disclaimers and source grounding.
- Improve empty and error states for AI checklist generation.

### Logic ideas
- Add browser/page integration tests for dashboard charts, compare behavior, share URL hydration, imports, and exports.
- Split regulatory trigger types: entity-location, market/user, and activity/licensing.
- Make comparison behavior explicit: global-market versus domestic-only.

### Feature ideas (from FEATURE_IDEAS.md)
- Tier 1: risk scoring dashboard, compliance report export, multi-language UI, regulation change alerts.
- Tier 2: compliance gap analysis, audit trail, user authentication, regulatory news feed.
- Tier 3: AI document analyzer, compliance roadmap, public API, Slack/Teams alerts, browser extension.
