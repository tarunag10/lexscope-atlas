// Per-IP rate limit for the server proxy (api/ai.js, api/news.js).
//
// Counters live in a shared store (Upstash Redis over REST, which is also what
// Vercel KV gives you), so the limit holds across serverless instances.
// When no store is set the counters fall back to this instance's memory, which
// is enough for local work but not for a public deploy.

export const RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 20,
  // Stop the local map from growing without a bound on a long-lived instance.
  maxEntries: 1000,
};

const STORE_PREFIX = "lexscope:ratelimit:";

const buckets = new Map();

// Test helper: forget every local counter.
export function resetRateLimit() {
  buckets.clear();
}

// The client address behind the host's proxy. Falls back to the socket address.
export function clientIp(req) {
  const forwarded = req?.headers?.["x-forwarded-for"];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof first === "string" && first.trim()) return first.split(",")[0].trim();

  const realIp = req?.headers?.["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim()) return realIp.trim();

  return req?.socket?.remoteAddress || "unknown";
}

// The shared store settings, or null when the host has none.
// Vercel KV sets the KV_ names; a plain Upstash database sets the UPSTASH_ ones.
export function sharedStoreConfig(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return { url: String(url).replace(/\/+$/, ""), token };
}

function prune(now, windowMs) {
  if (buckets.size < RATE_LIMIT.maxEntries) return;
  for (const [key, entry] of buckets) {
    if (now - entry.start >= windowMs) buckets.delete(key);
  }
}

// One window in this instance's memory.
function hitLocal(key, { windowMs, max, now }) {
  const entry = buckets.get(key);
  if (!entry || now - entry.start >= windowMs) {
    buckets.set(key, { start: now, count: 1 });
    prune(now, windowMs);
    return { allowed: true, remaining: max - 1, retryAfter: 0 };
  }

  entry.count += 1;
  if (entry.count > max) {
    const retryAfter = Math.max(1, Math.ceil((windowMs - (now - entry.start)) / 1000));
    return { allowed: false, remaining: 0, retryAfter };
  }

  return { allowed: true, remaining: max - entry.count, retryAfter: 0 };
}

// One window in the shared store. INCR, set the expiry on the first hit, read
// the time left. Redis runs the three commands in one pipeline call.
async function hitShared(store, key, { windowMs, max, fetchImpl }) {
  const seconds = Math.max(1, Math.ceil(windowMs / 1000));
  const response = await fetchImpl(`${store.url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${store.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify([
      ["INCR", key],
      ["EXPIRE", key, seconds, "NX"],
      ["TTL", key],
    ]),
  });
  if (!response.ok) throw new Error(`Rate-limit store returned ${response.status}`);

  const rows = await response.json();
  const count = Number(rows?.[0]?.result);
  if (!Number.isFinite(count) || count < 1) throw new Error("Rate-limit store returned no count");

  const ttl = Number(rows?.[2]?.result);
  const retryAfter = Number.isFinite(ttl) && ttl > 0 ? ttl : seconds;

  if (count > max) return { allowed: false, remaining: 0, retryAfter };
  return { allowed: true, remaining: Math.max(0, max - count), retryAfter: 0 };
}

// Count one hit for the key and say what the caller may do next.
// If the shared store fails, the call is allowed: an outage must not stop the app.
export async function checkRateLimit(key, options = {}) {
  const windowMs = options.windowMs ?? RATE_LIMIT.windowMs;
  const max = options.max ?? RATE_LIMIT.max;
  const now = options.now ?? Date.now();
  const fetchImpl = options.fetch ?? fetch;
  const store = options.store === undefined ? sharedStoreConfig() : options.store;

  if (store) {
    try {
      return await hitShared(store, `${STORE_PREFIX}${key}`, { windowMs, max, fetchImpl });
    } catch (_err) {
      return { allowed: true, remaining: max, retryAfter: 0, degraded: true };
    }
  }

  return hitLocal(key, { windowMs, max, now });
}

// Answer 429 when the client is over the limit. Returns true when it blocked the call.
export async function rateLimitGuard(req, res, scope = "proxy", options = {}) {
  const result = await checkRateLimit(`${scope}:${clientIp(req)}`, options);

  if (result.allowed) {
    res.setHeader?.("X-RateLimit-Remaining", String(result.remaining));
    return false;
  }

  res.setHeader?.("Retry-After", String(result.retryAfter));
  res.status(429).json({
    error: `Too many requests. Try again in ${result.retryAfter} seconds.`,
    retryAfter: result.retryAfter,
  });
  return true;
}
