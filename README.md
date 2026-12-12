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

## Keep API keys off the browser (optional server proxy)

The browser calls two small serverless functions first:

| Route | Purpose | Server environment variable |
|-------|---------|-----------------------------|
| `POST /api/ai` | AI chat and summaries (`{ prompt }` or `{ messages }`, optional `{ provider }`) | `GEMINI_API_KEY`, `OPENAI_API_KEY` or `GROQ_API_KEY` |
| `POST /api/news` | Regulatory news (`{ query, max }`) | `GNEWS_API_KEY` |

When a server key is set, the key never reaches the browser. When it is not set, the
function answers `501 PROXY_NOT_CONFIGURED` and the app falls back to the user's own
key from Settings. On static hosting without functions the route answers `404` and the
same fallback runs.

Both routes allow 20 calls a minute from one IP address. A call over that limit gets
`429` with a `Retry-After` header, and never reaches the provider. The pages then show
"Too many requests. Try again in N seconds."

The counters live in a shared Redis store, so the limit holds across every serverless
instance. Set `KV_REST_API_URL` and `KV_REST_API_TOKEN` (Vercel KV), or
`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (Upstash). The code is in
`lib/rate-limit.js` and needs no npm package: it calls the REST API with `fetch`.

Without a store the counters fall back to one instance's memory, which is enough for
local work only. If the store fails, the call is allowed, so an outage does not stop
the app.

Set the variables in the hosting dashboard (for Vercel: Project → Settings →
Environment Variables), or copy `.env.example` for local work. Never put a key in a
file that is committed.

## Add more countries automatically later
Edit `data/regulation_sources.json` and add sources.

Supported source entries:
- `kind: "file"` (local JSON/CSV)
- `kind: "http"` (remote JSON/CSV URL)
- `format: "json" | "csv"`

Each source should produce LexScope regulation schema (or CSV columns used by import template).

## Key files
- App UI + logic: `index.html`
- Server proxy for AI and news: `api/ai.js`, `api/news.js`, `lib/ai-providers.js`, `lib/rate-limit.js`
- Seed pack: `data/regulations.seed.json`
- Source registry: `data/regulation_sources.json`
- Example country source: `data/sources/india.fintech.json`
- Auto-compiled output: `data/regulations.auto.json`
- Sync script: `scripts/sync_regulations.py`

## Note
This tool is for regulatory triage, not legal advice.
