const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const DEFAULT_TIMEOUT_MS = 4000;

// Basic fallback blocklist used only when Gemini is unavailable or unconfigured.
// Safe fail-closed behavior: if AI service fails, obvious abusive content is rejected
// and we do NOT silently approve unverified messages.
const FALLBACK_BLOCKED_PATTERNS = [
  /\b(fuck|shit|bitch|asshole|bastard|dick|cunt|slut|whore)\b/i,
  /\b(idiot|moron|stupid|dumbass)\b/i,
  /\b(kill yourself|kys|go die)\b/i,
  /\b(hate speech|nigger|faggot|retard)\b/i,
];

const checkFallbackBlocklist = (text) => {
  return FALLBACK_BLOCKED_PATTERNS.some((pattern) => pattern.test(text));
};

const parseGeminiModerationResponse = (rawText) => {
  if (!rawText || typeof rawText !== 'string') {
    return null;
  }

  const trimmed = rawText.trim();
  // Strip optional markdown code fences if the model wraps JSON
  const cleaned = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (typeof parsed.allowed === 'boolean') {
      return {
        allowed: parsed.allowed,
        reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
      };
    }
  } catch {
    // Fallback if model returned plain ALLOW / BLOCK token
    if (/^ALLOW$/i.test(cleaned)) return { allowed: true };
    if (/^BLOCK/i.test(cleaned)) return { allowed: false, reason: 'Disallowed content' };
  }

  return null;
};

/**
 * Moderate a fan chat message using the Gemini API.
 * Never exposes API keys or internal prompts in returned errors/objects.
 *
 * Returns:
 * - { allowed: true, source: 'gemini' }
 * - { allowed: false, reason: string, statusCode: 422, source: 'gemini' | 'fallback' }
 * - { allowed: false, reason: string, statusCode: 503, source: 'fallback' } (when AI unavailable)
 */
const moderateMessage = async (text, options = {}) => {
  const apiKey = options.apiKey !== undefined ? options.apiKey : process.env.GEMINI_API_KEY;
  const model = options.model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const timeoutMs = options.timeoutMs || Number(process.env.GEMINI_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
  const fetchFn = options.fetchFn || globalThis.fetch;

  // Immediate local check for severe abuse when Gemini is not configured
  if (!apiKey) {
    if (checkFallbackBlocklist(text)) {
      return {
        allowed: false,
        statusCode: 422,
        reason: 'Message rejected by moderation policy',
        source: 'fallback',
      };
    }
    return {
      allowed: false,
      statusCode: 503,
      reason: 'Moderation service is currently unavailable. Please try again shortly.',
      source: 'fallback',
    };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text:
                  'You are a strict content moderation classifier for a live cricket fan chat. ' +
                  'Evaluate the following message for abuse, profanity, hate speech, harassment, threats, spam, or disallowed content. ' +
                  'Friendly sports banter and cheering are allowed. ' +
                  'Respond ONLY with JSON in this exact format: {"allowed": true} or {"allowed": false, "reason": "short generic category"}.\n\n' +
                  `Message: ${JSON.stringify(text)}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 64,
        },
      }),
    });

    if (!response.ok) {
      if (checkFallbackBlocklist(text)) {
        return {
          allowed: false,
          statusCode: 422,
          reason: 'Message rejected by moderation policy',
          source: 'fallback',
        };
      }
      return {
        allowed: false,
        statusCode: 503,
        reason: 'Moderation service is temporarily unavailable. Please try again.',
        source: 'fallback',
      };
    }

    const data = await response.json();
    const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const decision = parseGeminiModerationResponse(candidateText);

    if (!decision) {
      // Unparseable model output -> fail closed safely
      if (checkFallbackBlocklist(text)) {
        return {
          allowed: false,
          statusCode: 422,
          reason: 'Message rejected by moderation policy',
          source: 'fallback',
        };
      }
      return {
        allowed: false,
        statusCode: 503,
        reason: 'Moderation check could not be completed. Please try again.',
        source: 'fallback',
      };
    }

    if (!decision.allowed) {
      return {
        allowed: false,
        statusCode: 422,
        reason: 'Message rejected: violates community guidelines',
        source: 'gemini',
      };
    }

    return {
      allowed: true,
      source: 'gemini',
    };
  } catch (err) {
    // Handles AbortError (timeout), network errors, JSON parse failures
    if (checkFallbackBlocklist(text)) {
      return {
        allowed: false,
        statusCode: 422,
        reason: 'Message rejected by moderation policy',
        source: 'fallback',
      };
    }
    return {
      allowed: false,
      statusCode: 503,
      reason: 'Moderation service timed out or is unavailable. Please try again.',
      source: 'fallback',
    };
  } finally {
    clearTimeout(timer);
  }
};

module.exports = {
  moderateMessage,
  checkFallbackBlocklist,
  parseGeminiModerationResponse,
};
