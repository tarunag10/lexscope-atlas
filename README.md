# LexScope Atlas

Public app: [https://lexscope-atlas.vercel.app](https://lexscope-atlas.vercel.app)

## What this includes
- Global regulation triage UI
- Version-aware applicability logic (effective date + repeal window)
- Seed regulations in `data/regulations.seed.json`
- Optional auto-sourced regulation pack merged at runtime from `data/regulations.auto.json`

## Master baseline workflow
Use this repo as your long-term baseline branch and periodically refresh regulation packs.

### 1) Sync external/local regulation sources
```bash
./run_sync.sh
```

This runs:
- `scripts/sync_regulations.py`
- reads `data/regulation_sources.json`
- compiles unified output into `data/regulations.auto.json`

### 2) Run/deploy app
- Local static preview:
  ```bash
  python3 -m http.server 4173
  ```
  Then open [http://localhost:4173/index.html](http://localhost:4173/index.html).
- Vercel deploy: `vercel --prod -y`

## Add more countries automatically later
Edit `data/regulation_sources.json` and add sources.

Supported source entries:
- `kind: "file"` (local JSON/CSV)
- `kind: "http"` (remote JSON/CSV URL)
- `format: "json" | "csv"`

Each source should produce LexScope regulation schema (or CSV columns used by import template).

## Local API backend (optional)

```bash
python3 backend/server.py --port 8080
# then open http://127.0.0.1:8080/
```
The server binds to `127.0.0.1` by default. It serves `frontend/index.html` and
`/api/meta`, `/api/regulations`, `/api/check`, `/api/admin/import`. Request
bodies are capped at 1 MB.

## Tests and evals
```bash
npm test                    # JS engine/UI tests (vitest)
npm run test:py             # Python backend + sync scripts
npm run test:evals          # deterministic golden applicability evals
npm run test:all            # all of the above
```

Golden evals live in `evals/cases/applicability-golden.json`. After an intended
rule or catalogue change, regenerate and review the diff:
```bash
node scripts/run-evals.mjs --update
```

## Key files
- App UI + logic: `index.html`
- Seed pack: `data/regulations.seed.json`
- Source registry: `data/regulation_sources.json`
- Example country source: `data/sources/india.fintech.json`
- Auto-compiled output: `data/regulations.auto.json`
- Sync script: `scripts/sync_regulations.py`

## Note
This tool is for regulatory triage, not legal advice. Applicability results are
heuristic and require review by a qualified practitioner before you rely on them.

AI, news, and Supabase keys are bring-your-own and stored in browser
`localStorage`; see `SECURITY.md` for the security model and reporting process.
Contributions: see `CONTRIBUTING.md`.

## License
MIT — see `LICENSE`.
