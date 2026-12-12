import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import {
  RATE_LIMIT,
  checkRateLimit,
  clientIp,
  rateLimitGuard,
  resetRateLimit,
  sharedStoreConfig,
} from "../lib/rate-limit.js";
import { API_KEYS_KEY, RATE_LIMIT_CODE, callAI, rateLimitMessage, searchNews } from "../shared.js";
import aiHandler from "../api/ai.js";
import newsHandler from "../api/news.js";

const read = (file) => readFileSync(file, "utf8");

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

// A stand-in for an Upstash /pipeline reply: [count, expire, ttl].
function storeReply({ count = 1, ttl = 42 } = {}) {
  return jsonResponse(200, [{ result: count }, { result: 1 }, { result: ttl }]);
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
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

describe("sharedStoreConfig", () => {
  it("reads the Vercel KV names and drops a trailing slash", () => {
    expect(sharedStoreConfig({ KV_REST_API_URL: "https://kv.example/", KV_REST_API_TOKEN: "tok" })).toEqual({
      url: "https://kv.example",
      token: "tok",
    });
  });

  it("reads the Upstash names and needs both parts", () => {
    expect(
      sharedStoreConfig({ UPSTASH_REDIS_REST_URL: "https://up.example", UPSTASH_REDIS_REST_TOKEN: "tok" })
    ).toEqual({ url: "https://up.example", token: "tok" });
    expect(sharedStoreConfig({ UPSTASH_REDIS_REST_URL: "https://up.example" })).toBeNull();
    expect(sharedStoreConfig({})).toBeNull();
  });
});

describe("checkRateLimit in memory", () => {
  const local = { store: null };

  it("allows max calls, then blocks with a retry delay", async () => {
    const options = { ...local, max: 2, windowMs: 60000, now: 1000 };
    expect(await checkRateLimit("ip:a", options)).toMatchObject({ allowed: true, remaining: 1 });
    expect(await checkRateLimit("ip:a", options)).toMatchObject({ allowed: true, remaining: 0 });
    expect(await checkRateLimit("ip:a", options)).toMatchObject({ allowed: false, retryAfter: 60 });
  });

  it("counts each IP on its own", async () => {
    const options = { ...local, max: 1, windowMs: 60000, now: 5000 };
    expect((await checkRateLimit("ip:a", options)).allowed).toBe(true);
    expect((await checkRateLimit("ip:b", options)).allowed).toBe(true);
    expect((await checkRateLimit("ip:a", options)).allowed).toBe(false);
  });

  it("opens a new window after the old one ends", async () => {
    const options = { ...local, max: 1, windowMs: 1000, now: 0 };
    expect((await checkRateLimit("ip:a", options)).allowed).toBe(true);
    expect((await checkRateLimit("ip:a", { ...options, now: 999 })).allowed).toBe(false);
    expect(await checkRateLimit("ip:a", { ...options, now: 1000 })).toMatchObject({ allowed: true });
  });

  it("uses the default limit and resets on demand", async () => {
    for (let i = 0; i < RATE_LIMIT.max; i += 1) {
      expect((await checkRateLimit("ip:a", { ...local, now: 10 })).allowed).toBe(true);
    }
    expect((await checkRateLimit("ip:a", { ...local, now: 10 })).allowed).toBe(false);
    resetRateLimit();
    expect((await checkRateLimit("ip:a", { ...local, now: 10 })).allowed).toBe(true);
  });
});

describe("checkRateLimit in the shared store", () => {
  const store = { url: "https://kv.example", token: "tok" };

  it("counts with one pipeline call to the store", async () => {
    const fetchMock = vi.fn(async () => storeReply({ count: 1, ttl: 60 }));
    const result = await checkRateLimit("ai:1.2.3.4", { store, max: 20, fetch: fetchMock });

    expect(result).toEqual({ allowed: true, remaining: 19, retryAfter: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://kv.example/pipeline");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual([
      ["INCR", "lexscope:ratelimit:ai:1.2.3.4"],
      ["EXPIRE", "lexscope:ratelimit:ai:1.2.3.4", 60, "NX"],
      ["TTL", "lexscope:ratelimit:ai:1.2.3.4"],
    ]);
  });

  it("holds the limit when the local memory is empty, as on a new instance", async () => {
    let count = 19;
    const fetchMock = vi.fn(async () => {
      count += 1;
      return storeReply({ count, ttl: 37 });
    });

    // A fresh instance has no local counters at all.
    resetRateLimit();
    expect(await checkRateLimit("ai:1.2.3.4", { store, max: 20, fetch: fetchMock })).toMatchObject({
      allowed: true,
      remaining: 0,
    });

    // The next instance still sees the shared count and blocks.
    resetRateLimit();
    expect(await checkRateLimit("ai:1.2.3.4", { store, max: 20, fetch: fetchMock })).toMatchObject({
      allowed: false,
      retryAfter: 37,
    });
  });

  it("uses the store count for a news call too", async () => {
    const fetchMock = vi.fn(async () => storeReply({ count: 21, ttl: 12 }));
    expect(await checkRateLimit("news:1.2.3.4", { store, max: 20, fetch: fetchMock })).toEqual({
      allowed: false,
      remaining: 0,
      retryAfter: 12,
    });
  });

  it("allows the call when the store is down", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(500, {}));
    await expect(checkRateLimit("ai:1.2.3.4", { store, fetch: fetchMock })).resolves.toMatchObject({
      allowed: true,
      degraded: true,
    });

    const badReply = vi.fn(async () => jsonResponse(200, []));
    await expect(checkRateLimit("ai:1.2.3.4", { store, fetch: badReply })).resolves.toMatchObject({
      allowed: true,
      degraded: true,
    });
  });

  it("uses the store from the host environment by default", async () => {
    vi.stubEnv("KV_REST_API_URL", "https://kv.example");
    vi.stubEnv("KV_REST_API_TOKEN", "tok");
    const fetchMock = vi.fn(async () => storeReply({ count: 21, ttl: 30 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = makeRes();
    const blocked = await rateLimitGuard(makeReq(), res, "ai");
    expect(blocked).toBe(true);
    expect(res.statusCode).toBe(429);
    expect(fetchMock.mock.calls[0][0]).toBe("https://kv.example/pipeline");
  });
});

describe("rateLimitGuard", () => {
  const local = { store: null };

  it("sends 429 with a Retry-After header when the IP is over the limit", async () => {
    const options = { ...local, max: 1, windowMs: 60000 };
    expect(await rateLimitGuard(makeReq(), makeRes(), "ai", options)).toBe(false);

    const blocked = makeRes();
    expect(await rateLimitGuard(makeReq(), blocked, "ai", options)).toBe(true);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("60");
    expect(blocked.body.error).toBe("Too many requests. Try again in 60 seconds.");
    expect(blocked.body.retryAfter).toBe(60);
  });

  it("keeps the ai and news scopes apart", async () => {
    const options = { ...local, max: 1, windowMs: 60000 };
    expect(await rateLimitGuard(makeReq(), makeRes(), "ai", options)).toBe(false);
    expect(await rateLimitGuard(makeReq(), makeRes(), "news", options)).toBe(false);
    expect(await rateLimitGuard(makeReq(), makeRes(), "ai", options)).toBe(true);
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
    expect(res.body.error).toContain("Too many requests");
    expect(fetchMock).toHaveBeenCalledTimes(RATE_LIMIT.max);

    // A different IP still goes through.
    const other = makeRes();
    await aiHandler(makeReq({ ip: "198.51.100.20", body: { prompt: "Hello" } }), other);
    expect(other.statusCode).toBe(200);
  });

  it("still checks the method before the limit", async () => {
    const res = makeRes();
    await aiHandler(makeReq({ method: "GET" }), res);
    expect(res.statusCode).toBe(405);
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

describe("the browser shows the rate-limit message", () => {
  beforeEach(() => {
    globalThis.localStorage = makeStorage();
  });

  it("turns a 429 into a clear message and does not retry with a browser key", async () => {
    globalThis.localStorage.setItem(API_KEYS_KEY, JSON.stringify({ gemini: "user-key" }));
    const fetchMock = vi.fn(async () => jsonResponse(429, { retryAfter: 30 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(callAI("Hello")).rejects.toThrow("Too many requests. Try again in 30 seconds.");
    await expect(callAI("Hello")).rejects.toMatchObject({ code: RATE_LIMIT_CODE, retryAfter: 30 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/ai");
  });

  it("reads the Retry-After header when the body has no delay", async () => {
    const response = {
      ok: false,
      status: 429,
      headers: { get: (name) => (name === "Retry-After" ? "45" : null) },
      json: async () => ({}),
    };
    vi.stubGlobal("fetch", vi.fn(async () => response));
    await expect(callAI("Hello")).rejects.toThrow("Too many requests. Try again in 45 seconds.");
  });

  it("uses one second, not seconds, for a short delay", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(429, { retryAfter: 1 })));
    await expect(callAI("Hello")).rejects.toThrow("Too many requests. Try again in 1 second.");
  });

  it("passes the message through the news call", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(429, { retryAfter: 12 })));
    const error = await searchNews("gdpr").catch((err) => err);
    expect(error.message).toBe("Too many requests. Try again in 12 seconds.");
    expect(rateLimitMessage(error)).toBe("Too many requests. Try again in 12 seconds.");
  });

  it("rateLimitMessage is empty for any other error", () => {
    expect(rateLimitMessage(new Error("Provider is down"))).toBe("");
    expect(rateLimitMessage(undefined)).toBe("");
  });
});

describe("pages that call the proxy show the message", () => {
  it("index and news stop the news loop and print the message", () => {
    for (const page of ["index.html", "news.html"]) {
      const html = read(`./${page}`);
      expect(html).toContain("rateLimitMessage");
      expect(html).toContain("limitedMessage");
      expect(html).toContain("${escapeHtml(limitedMessage)}");
    }
  });

  it("chat, checklist and the AI summary use the message", () => {
    for (const page of ["chat.html", "checklist.html", "index.html"]) {
      expect(read(`./${page}`)).toContain("rateLimitMessage");
    }
  });
});
