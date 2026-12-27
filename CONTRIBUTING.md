# Contributing to LexScope Atlas

Thanks for helping improve LexScope Atlas — a scope-triage tool for regulatory
applicability. Contributions that improve rule correctness, source quality,
accessibility, tests, and documentation are all welcome.

## Ground rules

- **Not legal advice.** User-facing copy must keep the "scope triage only, not
  legal advice" framing and avoid certainty language where rules are heuristic.
- **Cite sources.** Any new or changed regulation entry needs an authoritative
  `source_url`, an `effective_from` date, and a note on the scope conditions.
  Where a date or threshold is approximate, say so in `notes`.
- **No secrets.** Never commit API keys, tokens, or personal data. API keys are
  bring-your-own and stay in the browser.
- **Keep changes focused.** No mass reformatting, no new heavy frameworks.

## Local setup

Requirements: Node 20+ (npm) and Python 3.12+ (stdlib only for the backend and
scripts).

```bash
npm ci
```

Static app preview (needed because the app fetches JSON over HTTP):

```bash
python3 -m http.server 4173
# then open http://localhost:4173/index.html
```

The Python API backend:

```bash
python3 backend/server.py --port 8080
# then open http://127.0.0.1:8080/
```

## Tests and evals

```bash
npm test                                              # Vitest: engine, shared, pages, scenarios, hardening
npm run test:py                                       # Python: backend API + sync scripts
npm run test:evals                                    # deterministic golden applicability evals
npm run test:all                                      # all three
```

`evals/cases/applicability-golden.json` holds golden expected results for a set
of company profiles. If you intentionally change the engine or the seed
catalogue, regenerate and review the diff:

```bash
node scripts/run-evals.mjs --update
```

`tests/test_evals.py` also checks that the Python API evaluator agrees with the
same golden fixture, so a rule change must be applied consistently in
`engine.js` and `backend/server.py` (or the divergence called out explicitly).

## Catalogue workflow

1. Edit `data/regulations.seed.json` directly, or add a source to
   `data/regulation_sources.json` (local `file` or remote `http(s)`, `json` or
   `csv`).
2. Run `./run_sync.sh` to compile `data/regulations.auto.json`.
3. Optionally run `python3 scripts/export_current_catalog.py` to refresh the
   master snapshot.
4. Re-run `npm run test:all`.

Remote sources are fetched by `scripts/sync_regulations.py`; it rejects
loopback/private hosts and non-HTTP(S) URLs.

## Pull requests

- Branch from `main`, keep PRs reviewable, and fill in the PR template.
- Include tests for bug fixes and new behaviour. Never delete existing tests to
  get CI green.
- UI changes: confirm keyboard access and that untrusted strings are rendered
  through `escapeHtml`/`safeUrl`.
- Describe any expected change in evaluation results and why it is correct.
