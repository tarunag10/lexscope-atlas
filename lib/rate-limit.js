// Per-IP rate limit for the server proxy (api/ai.js, api/news.js).
// The counters live in memory, so each serverless instance counts on its own.
// That is enough to stop one client from spending the server keys.

export const RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 20,
  // Stop the map from growing without a bound on a long-lived instance.
  maxEntries: 1000,
};

const buckets = new Map();

// Test helper: forget every counter.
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

function prune(now, windowMs) {
  if (buckets.size < RATE_LIMIT.maxEntries) return;
  for (const [key, entry] of buckets) {
    if (now - entry.start >= windowMs) buckets.delete(key);
  }
}

// Count one hit for the key and say what the caller may do next.
export function checkRateLimit(key, options = {}) {
  const windowMs = options.windowMs ?? RATE_LIMIT.windowMs;
  const max = options.max ?? RATE_LIMIT.max;
  const now = options.now ?? Date.now();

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

// Answer 429 when the client is over the limit. Returns true when it blocked the call.
export function rateLimitGuard(req, res, scope = "proxy", options = {}) {
  const result = checkRateLimit(`${scope}:${clientIp(req)}`, options);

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
