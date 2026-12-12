// POST /api/news
// Body: { query, max? }.
// Replies with { articles }. The GNews key stays on the server.
import { rateLimitGuard } from "../lib/rate-limit.js";

const MAX_QUERY_CHARS = 120;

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
  if (await rateLimitGuard(req, res, "news")) return;

  const body = readBody(req);
  if (!body) return res.status(400).json({ error: "Invalid JSON body" });

  const apiKey = process.env.GNEWS_API_KEY;
  if (!apiKey) {
    // 501 tells the browser "no server key, use your own".
    return res.status(501).json({ error: "PROXY_NOT_CONFIGURED" });
  }

  const query = String(body.query || "").trim().slice(0, MAX_QUERY_CHARS);
  if (!query) return res.status(400).json({ error: "Send a query" });

  const max = Math.min(Math.max(Number(body.max) || 3, 1), 10);
  const url = `https://gnews.io/api/v4/search?q=${encodeURIComponent(query)}&lang=en&max=${max}&apikey=${encodeURIComponent(apiKey)}`;

  try {
    const upstream = await fetch(url);
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok || data.errors) {
      return res.status(502).json({ error: "News provider error" });
    }
    return res.status(200).json({ articles: Array.isArray(data.articles) ? data.articles : [] });
  } catch (_err) {
    return res.status(502).json({ error: "Could not reach the news provider" });
  }
}
