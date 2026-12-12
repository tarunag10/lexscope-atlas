// Provider request shapes for Gemini, OpenAI and Groq.
// Used by the browser fallback and by the server proxy (api/ai.js), so the
// two always send the same request.

export const DEFAULT_PROVIDER = "gemini";

export const MODEL_NAMES = {
  gemini: "gemini-2.0-flash",
  openai: "gpt-4o-mini",
  groq: "llama-3.3-70b-versatile",
};

// Server environment variable that holds the key for each provider.
export const PROVIDER_ENV_KEYS = {
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  groq: "GROQ_API_KEY",
};

export function isKnownProvider(provider) {
  return Object.prototype.hasOwnProperty.call(MODEL_NAMES, provider);
}

// Convert chat messages to the Gemini shape.
function toGeminiContents(messages) {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "model" : m.role,
    parts: [{ text: m.content }],
  }));
}

// One shape for both callers: a single prompt, or a chat message list.
function normalize(input) {
  if (Array.isArray(input.messages)) return { messages: input.messages };
  return { prompt: String(input.prompt || "") };
}

// Build the upstream fetch call for a provider.
export function providerRequest(provider, input) {
  if (!isKnownProvider(provider)) throw new Error(`Unknown AI provider: ${provider}`);
  const { prompt, messages } = normalize(input);
  const apiKey = input.apiKey;
  if (!apiKey) throw new Error("NO_KEY");

  if (provider === "gemini") {
    const contents = messages
      ? toGeminiContents(messages)
      : [{ role: "user", parts: [{ text: prompt }] }];
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_NAMES.gemini}:generateContent?key=${encodeURIComponent(apiKey)}`,
      headers: { "Content-Type": "application/json" },
      body: { contents },
    };
  }

  const chatMessages = messages || [{ role: "user", content: prompt }];
  const url = provider === "openai"
    ? "https://api.openai.com/v1/chat/completions"
    : "https://api.groq.com/openai/v1/chat/completions";

  return {
    url,
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: { model: MODEL_NAMES[provider], messages: chatMessages },
  };
}

// Pull the answer text out of a provider response.
export function readProviderText(provider, data) {
  if (provider === "gemini") {
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  }
  return data?.choices?.[0]?.message?.content || "";
}

// Pull an error message out of a provider response, if there is one.
export function readProviderError(data) {
  return data?.error?.message || (typeof data?.error === "string" ? data.error : "");
}
