import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callAI, callAIChat, searchNews, API_KEYS_KEY } from "../shared.js";
import {
  MODEL_NAMES,
  PROVIDER_ENV_KEYS,
  isKnownProvider,
  providerRequest,
  readProviderText,
} from "../lib/ai-providers.js";

const originals = { localStorage: globalThis.localStorage, fetch: globalThis.fetch };

function makeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
}

function saveKeys(keys) {
  globalThis.localStorage.setItem(API_KEYS_KEY, JSON.stringify(keys));
}

function jsonResponse(status, payload) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

// Route stub: match on a URL substring, default to a 404.
function stubFetch(routes) {
  const handler = vi.fn(async (url) => {
    const target = String(url);
    for (const [match, reply] of Object.entries(routes)) {
      if (target.includes(match)) return typeof reply === "function" ? reply(target) : reply;
    }
    return jsonResponse(404, {});
  });
  globalThis.fetch = handler;
  return handler;
}

function calledUrls(mock) {
  return mock.mock.calls.map((call) => String(call[0]));
}

beforeEach(() => {
  globalThis.localStorage = makeStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.localStorage = originals.localStorage;
  globalThis.fetch = originals.fetch;
});

describe("providerRequest", () => {
  it("builds a Gemini request", () => {
    const spec = providerRequest("gemini", { prompt: "Hello", apiKey: "g-key" });
    expect(spec.url).toContain(`models/${MODEL_NAMES.gemini}:generateContent`);
    expect(spec.url).toContain("key=g-key");
    expect(spec.headers["Content-Type"]).toBe("application/json");
    expect(spec.body.contents[0].parts[0].text).toBe("Hello");
  });

  it("builds an OpenAI chat request", () => {
    const spec = providerRequest("openai", { prompt: "Hi", apiKey: "o-key" });
    expect(spec.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(spec.headers.Authorization).toBe("Bearer o-key");
    expect(spec.body.model).toBe(MODEL_NAMES.openai);
    expect(spec.body.messages).toEqual([{ role: "user", content: "Hi" }]);
  });

  it("builds a Groq chat request", () => {
    const spec = providerRequest("groq", { prompt: "Hi", apiKey: "gsk" });
    expect(spec.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(spec.body.model).toBe(MODEL_NAMES.groq);
  });

  it("maps assistant messages to the Gemini model role", () => {
    const spec = providerRequest("gemini", {
      messages: [
        { role: "user", content: "Q" },
        { role: "assistant", content: "A" },
      ],
      apiKey: "k",
    });
    expect(spec.body.contents.map((c) => c.role)).toEqual(["user", "model"]);
  });

  it("rejects a missing key and an unknown provider", () => {
    expect(() => providerRequest("gemini", { prompt: "x" })).toThrow("NO_KEY");
    expect(() => providerRequest("nope", { prompt: "x", apiKey: "k" })).toThrow(/Unknown AI provider/);
  });

  it("knows the supported providers and their env names", () => {
    expect(isKnownProvider("gemini")).toBe(true);
    expect(isKnownProvider("nope")).toBe(false);
    expect(PROVIDER_ENV_KEYS).toEqual({
      gemini: "GEMINI_API_KEY",
      openai: "OPENAI_API_KEY",
      groq: "GROQ_API_KEY",
    });
  });
});

describe("readProviderText", () => {
  it("reads Gemini and OpenAI shapes", () => {
    expect(readProviderText("gemini", { candidates: [{ content: { parts: [{ text: "hi" }] } }] })).toBe("hi");
    expect(readProviderText("openai", { choices: [{ message: { content: "yo" } }] })).toBe("yo");
    expect(readProviderText("groq", {})).toBe("");
  });
});

describe("callAI with the server proxy", () => {
  it("uses the proxy reply and never calls a provider", async () => {
    const mock = stubFetch({ "/api/ai": jsonResponse(200, { text: "from proxy" }) });
    await expect(callAI("Hello")).resolves.toBe("from proxy");
    expect(calledUrls(mock)).toEqual(["/api/ai"]);
  });

  it("falls back to the browser key when the proxy has no key", async () => {
    saveKeys({ aiProvider: "gemini", gemini: "user-key" });
    const mock = stubFetch({
      "/api/ai": jsonResponse(501, { error: "PROXY_NOT_CONFIGURED" }),
      "generativelanguage.googleapis.com": jsonResponse(200, {
        candidates: [{ content: { parts: [{ text: "from gemini" }] } }],
      }),
    });
    await expect(callAI("Hello")).resolves.toBe("from gemini");
    const urls = calledUrls(mock);
    expect(urls[0]).toBe("/api/ai");
    expect(urls[1]).toContain("key=user-key");
  });

  it("falls back when the static host has no proxy route", async () => {
    saveKeys({ aiProvider: "groq", groq: "gsk-key" });
    const mock = stubFetch({
      "/api/ai": jsonResponse(404, {}),
      "api.groq.com": jsonResponse(200, { choices: [{ message: { content: "from groq" } }] }),
    });
    await expect(callAI("Hello")).resolves.toBe("from groq");
    expect(calledUrls(mock)).toHaveLength(2);
  });

  it("reports NO_KEY when there is no proxy and no browser key", async () => {
    stubFetch({ "/api/ai": jsonResponse(501, { error: "PROXY_NOT_CONFIGURED" }) });
    await expect(callAI("Hello")).rejects.toThrow("NO_KEY");
  });

  it("passes a proxy error to the caller instead of retrying with a browser key", async () => {
    saveKeys({ gemini: "user-key" });
    const mock = stubFetch({ "/api/ai": jsonResponse(500, { error: "Provider is down" }) });
    await expect(callAI("Hello")).rejects.toThrow("Provider is down");
    expect(calledUrls(mock)).toEqual(["/api/ai"]);
  });
});

describe("callAIChat", () => {
  it("sends the message list through the proxy", async () => {
    const mock = stubFetch({ "/api/ai": jsonResponse(200, { text: "chat reply" }) });
    const messages = [{ role: "user", content: "Q" }];
    await expect(callAIChat(messages)).resolves.toBe("chat reply");
    const body = JSON.parse(mock.mock.calls[0][1].body);
    expect(body).toEqual({ messages });
  });

  it("falls back to a direct chat call with the saved provider", async () => {
    saveKeys({ aiProvider: "openai", openai: "sk-test" });
    const mock = stubFetch({
      "/api/ai": jsonResponse(501, { error: "PROXY_NOT_CONFIGURED" }),
      "api.openai.com": jsonResponse(200, { choices: [{ message: { content: "direct" } }] }),
    });
    await expect(callAIChat([{ role: "user", content: "Q" }])).resolves.toBe("direct");
    const body = JSON.parse(mock.mock.calls[1][1].body);
    expect(body.messages).toEqual([{ role: "user", content: "Q" }]);
    expect(body.model).toBe(MODEL_NAMES.openai);
  });
});

describe("searchNews", () => {
  it("uses the proxy articles", async () => {
    stubFetch({ "/api/news": jsonResponse(200, { articles: [{ title: "A" }] }) });
    await expect(searchNews("gdpr")).resolves.toEqual([{ title: "A" }]);
  });

  it("asks for NO_NEWS_KEY when neither proxy nor browser key exists", async () => {
    stubFetch({ "/api/news": jsonResponse(501, { error: "PROXY_NOT_CONFIGURED" }) });
    await expect(searchNews("gdpr")).rejects.toThrow("NO_NEWS_KEY");
  });

  it("falls back to the browser GNews key", async () => {
    saveKeys({ gnews: "news-key" });
    const mock = stubFetch({
      "/api/news": jsonResponse(501, { error: "PROXY_NOT_CONFIGURED" }),
      "gnews.io": jsonResponse(200, { articles: [{ title: "B" }] }),
    });
    await expect(searchNews("gdpr", 2)).resolves.toEqual([{ title: "B" }]);
    expect(calledUrls(mock)[1]).toContain("apikey=news-key");
  });

  it("returns an empty list when the proxy sends no articles", async () => {
    stubFetch({ "/api/news": jsonResponse(200, {}) });
    await expect(searchNews("gdpr")).resolves.toEqual([]);
  });
});
