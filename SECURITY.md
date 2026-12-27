# Security Policy

## Reporting a vulnerability

Please report suspected vulnerabilities privately — do not open a public issue.
Use GitHub's private vulnerability reporting on this repository
(**Security → Advisories → Report a vulnerability**) or email the maintainer
listed on the GitHub profile. Include:

- affected page, endpoint, or script
- reproduction steps or a proof of concept
- impact assessment (e.g. stored XSS via imported regulation data, key exposure)

You can expect an acknowledgement within 5 business days and a remediation
plan or fix timeline after triage. Please allow time for a fix before public
disclosure.

## Scope

In scope:

- `index.html`, `chat.html`, `checklist.html`, `compare.html`, `dashboard.html`,
  `news.html`, `settings.html`, `shared.js`, `engine.js`, `shared.css`
- `backend/server.py` (local HTTP API and static server)
- `scripts/*` (source sync, catalog export, screenshot capture)
- catalogue data in `data/` and the `evals/` golden fixtures

Out of scope:

- Third-party AI/news/Supabase endpoints reachable only with a user's own API key
- Findings that require a compromised browser profile or physical device access
- Denial of service from deliberately huge local imports beyond the documented
  request limits

## Security model and known limitations

- **Bring-your-own API keys.** AI (Gemini/OpenAI/Groq), GNews, and Supabase keys
  are stored in browser `localStorage` and sent directly from the browser to the
  provider. This is a deliberate client-side, no-backend design for a static
  deployment; there is no server-side key custody, rate limiting, or auditing.
  Any script running on the same origin can read those keys. Do not use
  shared/high-privilege keys. A server-side proxy is the recommended upgrade if
  the app ever needs centrally managed keys.
- **Local backend.** `backend/server.py` binds to `127.0.0.1` by default and is
  intended for local preview. `/api/admin/import` is unauthenticated by design
  for a loopback-only dev tool; do not expose it on a public interface.
- **Untrusted content.** Imported regulation data and provider responses are
  escaped before HTML rendering. If you add a new render path, use `escapeHtml`
  / `safeUrl` from `shared.js` or DOM `textContent`.
- **Legal output.** Everything the app produces is scope triage, not legal
  advice; human practitioner review is required before relying on it.

## Hardening already in place

- Request body size limit (`MAX_BODY_BYTES`, default 1 MB) and import item cap
- JSON object validation on API payloads; 400 responses for malformed imports
- Security headers (`X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`, CSP) on all responses
- Remote source sync rejects private/loopback/link-local hosts and non-HTTP(S)
  schemes (SSRF guard) and caps downloaded source size
- CSV export neutralises spreadsheet formula injection
- Golden applicability evals catch accidental rule regressions
