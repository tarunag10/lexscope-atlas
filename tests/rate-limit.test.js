import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMIT, checkRateLimit, clientIp, rateLimitGuard, resetRateLimit } from "../lib/rate-limit.js";
import aiHandler from "../api/ai.js";
import newsHandler from "../api/news.js";

function makeRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(name, value) {
      res.headers[String(name).toLowerCase()] = String(value);
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

function makeReq({ method = "POST", ip = "203.0.113.7", body = {}, headers = {} } = {}) {
  return {
    method,
    headers: { "x-forwarded-for": ip, ...headers },
    body,
    socket: { remoteAddress: ip },
  };
}

function jsonResponse(status, payload) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

beforeEach(() => {
  resetRateLimit();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetRateLimit();
});

describe("clientIp", () => {
  it("reads the first address from x-forwarded-for", () => {
    expect(clientIp(makeReq({ ip: "198.51.100.9, 10.0.0.1" }))).toBe("198.51.100.9");
  });

  it("falls back to x-real-ip and then the socket", () => {
    expect(clientIp({ headers: { "x-real-ip": "192.0.2.4" } })).toBe("192.0.2.4");
    expect(clientIp({ headers: {}, socket: { remoteAddress: "10.1.1.1" } })).toBe("10.1.1.1");
    expect(clientIp({})).toBe("unknown");
  });
});

describe("checkRateLimit", () => {
  it("allows max calls, then blocks with a retry delay", () => {
    const options = { max: 2, windowMs: 60000, now: 1000 };
    expect(checkRateLimit("ip:a", options)).toMatchObject({ allowed: true, remaining: 1 });
    expect(checkRateLimit("ip:a", options)).toMatchObject({ allowed: true, remaining: 0 });
    expect(checkRateLimit("ip:a", options)).toMatchObject({ allowed: false, retryAfter: 60 });
  });

  it("counts each IP on its own", () => {
    const options = { max: 1, windowMs: 60000, now: 5000 };
    expect(checkRateLimit("ip:a", options).allowed).toBe(true);
    expect(checkRateLimit("ip:b", options).allowed).toBe(true);
    expect(checkRateLimit("ip:a", options).allowed).toBe(false);
  });

  it("opens a new window after the old one ends", () => {
    const options = { max: 1, windowMs: 1000, now: 0 };
    expect(checkRateLimit("ip:a", options).allowed).toBe(true);
    expect(checkRateLimit("ip:a", { ...options, now: 999 }).allowed).toBe(false);
    expect(checkRateLimit("ip:a", { ...options, now: 1000 })).toMatchObject({ allowed: true, remaining: 0 });
  });

  it("uses the default limit and resets on demand", () => {
    const hits = RATE_LIMIT.max;
    for (let i = 0; i < hits; i += 1) {
      expect(checkRateLimit("ip:a", { now: 10 }).allowed).toBe(true);
    }
    expect(checkRateLimit("ip:a", { now: 10 }).allowed).toBe(false);
    resetRateLimit();
    expect(checkRateLimit("ip:a", { now: 10 }).allowed).toBe(true);
  });
});

describe("rateLimitGuard", () => {
  it("sends 429 with a Retry-After header when the IP is over the limit", () => {
    const options = { max: 1, windowMs: 60000 };
    const res = makeRes();
    expect(rateLimitGuard(makeReq(), res, "ai", options)).toBe(false);
    const blocked = makeRes();
    expect(rateLimitGuard(makeReq(), blocked, "ai", options)).toBe(true);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("60");
    expect(blocked.body.error).toContain("Too many requests");
    expect(blocked.body.retryAfter).toBe(60);
  });

  it("keeps the ai and news scopes apart", () => {
    const options = { max: 1, windowMs: 60000 };
    expect(rateLimitGuard(makeReq(), makeRes(), "ai", options)).toBe(false);
    expect(rateLimitGuard(makeReq(), makeRes(), "news", options)).toBe(false);
    expect(rateLimitGuard(makeReq(), makeRes(), "ai", options)).toBe(true);
  });
});

describe("POST /api/ai rate limit", () => {
  it("serves the limit, then answers 429 without calling the provider", async () => {
    vi.stubEnv("GEMINI_API_KEY", "server-key");
    vi.stubEnv("AI_PROVIDER", "");
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, { candidates: [{ content: { parts: [{ text: "answer" }] } }] })
    );
    vi.stubGlobal("fetch", fetchMock);

    for (let i = 0; i < RATE_LIMIT.max; i += 1) {
      const res = makeRes();
      await aiHandler(makeReq({ body: { prompt: "Hello" } }), res);
      expect(res.statusCode).toBe(200);
      expect(res.body.text).toBe("answer");
    }
    expect(fetchMock).toHaveBeenCalledTimes(RATE_LIMIT.max);

    const res = makeRes();
    await aiHandler(makeReq({ body: { prompt: "Hello" } }), res);
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(RATE_LIMIT.max);

    // A different IP still goes through.
    const other = makeRes();
    await aiHandler(makeReq({ ip: "198.51.100.20", body: { prompt: "Hello" } }), other);
    expect(other.statusCode).toBe(200);
  });

  it("limits before it looks at the body", async () => {
    vi.stubEnv("GEMINI_API_KEY", "server-key");
    const res = makeRes();
    await aiHandler(makeReq({ body: null }), res);
    expect(res.statusCode).toBe(400);
  });
});

describe("POST /api/news rate limit", () => {
  it("serves the limit, then answers 429 without calling GNews", async () => {
    vi.stubEnv("GNEWS_API_KEY", "news-key");
    const fetchMock = vi.fn(async () => jsonResponse(200, { articles: [{ title: "A" }] }));
    vi.stubGlobal("fetch", fetchMock);

    for (let i = 0; i < RATE_LIMIT.max; i += 1) {
      const res = makeRes();
      await newsHandler(makeReq({ body: { query: "gdpr" } }), res);
      expect(res.statusCode).toBe(200);
    }
    expect(fetchMock).toHaveBeenCalledTimes(RATE_LIMIT.max);

    const res = makeRes();
    await newsHandler(makeReq({ body: { query: "gdpr" } }), res);
    expect(res.statusCode).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(RATE_LIMIT.max);
  });
});
