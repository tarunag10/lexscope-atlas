// POST /api/ai
// Body: { prompt } for a single question, or { messages: [{ role, content }] } for chat,
// plus an optional { provider: "gemini" | "openai" | "groq" }.
// Replies with { text, provider }. The API key never leaves the server.
import {
  DEFAULT_PROVIDER,
  PROVIDER_ENV_KEYS,
  isKnownProvider,
  providerRequest,
  readProviderError,
  readProviderText,
} from "../lib/ai-providers.js";
import { rateLimitGuard } from "../lib/rate-limit.js";

const MAX_PROMPT_CHARS = 20000;
const MAX_MESSAGES = 40;

function readBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body || "{}");
    } catch {
      return null;
    }
  }
  return req.body;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST" });
  }

  // Count every call per IP, so one client cannot spend the server key.
  if (await rateLimitGuard(req, res, "ai")) return;

  const body = readBody(req);
  if (!body) return res.status(400).json({ error: "Invalid JSON body" });

  const provider = String(body.provider || process.env.AI_PROVIDER || DEFAULT_PROVIDER).toLowerCase();
  if (!isKnownProvider(provider)) {
    return res.status(400).json({ error: `Unknown provider: ${provider}` });
  }

  const apiKey = process.env[PROVIDER_ENV_KEYS[provider]];
  if (!apiKey) {
    // 501 tells the browser "no server key, use your own".
    return res.status(501).json({ error: "PROXY_NOT_CONFIGURED", provider });
  }

  const messages = Array.isArray(body.messages) ? body.messages : null;
  const prompt = typeof body.prompt === "string" ? body.prompt : "";

  if (!messages && !prompt.trim()) {
    return res.status(400).json({ error: "Send prompt or messages" });
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return res.status(413).json({ error: "Prompt is too long" });
  }
  if (messages && messages.length > MAX_MESSAGES) {
    return res.status(413).json({ error: "Too many messages" });
  }
  if (messages && messages.some((m) => typeof m?.content !== "string")) {
    return res.status(400).json({ error: "Each message needs a string content" });
  }

  try {
    const spec = providerRequest(provider, {
      prompt,
      messages: messages
        ? messages.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }))
        : undefined,
      apiKey,
    });

    const upstream = await fetch(spec.url, {
      method: "POST",
      headers: spec.headers,
      body: JSON.stringify(spec.body),
    });
    const data = await upstream.json().catch(() => ({}));
    const error = readProviderError(data);
    if (error || !upstream.ok) {
      return res.status(502).json({ error: error || `Provider returned ${upstream.status}` });
    }

    return res.status(200).json({ text: readProviderText(provider, data), provider });
  } catch (_err) {
    return res.status(502).json({ error: "Could not reach the AI provider" });
  }
}
