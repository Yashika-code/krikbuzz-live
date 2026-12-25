const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Centralized Gemini API client for Krikbuzz Live.
 * Handles missing API keys, timeouts, HTTP errors, and rate limits gracefully.
 * Never exposes API keys or internal system prompts to callers.
 *
 * Returns:
 * - { ok: true, text: string }
 * - { ok: false, reason: 'missing_key' | 'timeout' | 'rate_limited' | 'api_error' | 'empty_response' }
 */
const callGemini = async ({
  prompt,
  systemInstruction = null,
  temperature = 0,
  maxOutputTokens = 256,
  timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  fetchFn = globalThis.fetch,
}) => {
  if (!apiKey) {
    return { ok: false, reason: 'missing_key' };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const body = {
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ],
    generationConfig: {
      temperature,
      maxOutputTokens,
    },
  };

  if (systemInstruction) {
    body.systemInstruction = {
      parts: [{ text: systemInstruction }],
    };
  }

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    if (response.status === 429) {
      return { ok: false, reason: 'rate_limited' };
    }

    if (!response.ok) {
      return { ok: false, reason: 'api_error' };
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!text || typeof text !== 'string' || !text.trim()) {
      return { ok: false, reason: 'empty_response' };
    }

    return { ok: true, text: text.trim() };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, reason: 'timeout' };
    }
    return { ok: false, reason: 'api_error' };
  } finally {
    clearTimeout(timer);
  }
};

module.exports = { callGemini };
