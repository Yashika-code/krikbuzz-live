const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_TIMEOUT_MS = 4000;
const MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 1000;
const MAX_TOTAL_DURATION_MS = 7000;

const classifyHttpError = (status) => {
  if (status === 429) return { category: 'rate_limited', retryable: true };
  if (status === 401 || status === 403) return { category: 'auth_error', retryable: false };
  if (status === 404) return { category: 'model_not_found', retryable: false };
  if (status >= 500) return { category: 'server_error', retryable: true };
  return { category: 'bad_request', retryable: false };
};

const computeBackoffMs = (attempt) => {
  const exp = Math.min(BASE_BACKOFF_MS * Math.pow(2, attempt), MAX_BACKOFF_MS);
  const jitter = Math.floor(Math.random() * 150);
  return exp + jitter;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const logModerationFailure = ({ category, status = null, latencyMs, attempt, model }) => {
  console.warn(
    JSON.stringify({
      event: 'moderation_failure',
      category,
      status,
      latencyMs,
      attempt,
      model,
    })
  );
};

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
  const fallbackModel =
    options.fallbackModel !== undefined
      ? options.fallbackModel
      : process.env.GEMINI_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL;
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

  const modelsToTry =
    fallbackModel && fallbackModel !== model ? [model, fallbackModel] : [model];
  const maxRetries = options.maxRetries !== undefined ? options.maxRetries : MAX_RETRIES;
  const maxTotalMs = options.maxTotalMs !== undefined ? options.maxTotalMs : MAX_TOTAL_DURATION_MS;
  const deadline = Date.now() + maxTotalMs;
  const requestBody = JSON.stringify({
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
  });

  const fallbackReject = () => {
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
  };

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx += 1) {
    const activeModel = modelsToTry[mIdx];
    const usedFallback = mIdx > 0;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`;
    let shouldTryNextModel = false;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        logModerationFailure({ category: 'timeout', latencyMs: maxTotalMs, attempt, model: activeModel });
        return fallbackReject();
      }

      const hasNextModel = mIdx < modelsToTry.length - 1;
      const attemptTimeoutMs = hasNextModel
        ? Math.min(timeoutMs, Math.max(500, Math.floor(remainingMs / 2)))
        : Math.min(timeoutMs, remainingMs);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);
      const attemptStart = Date.now();

      try {
        const response = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: controller.signal,
          body: requestBody,
        });

        const latencyMs = Date.now() - attemptStart;

        if (!response.ok) {
          const { category, retryable } = classifyHttpError(response.status);
          logModerationFailure({
            category,
            status: response.status,
            latencyMs,
            attempt: attempt + 1,
            model: activeModel,
          });

          if (!retryable) {
            return fallbackReject();
          }

          // Primary 503 (high demand) -> fall back immediately instead of retrying primary
          if (response.status === 503 && hasNextModel) {
            shouldTryNextModel = true;
            break;
          }

          if (attempt < maxRetries) {
            const delay = computeBackoffMs(attempt);
            if (Date.now() + delay < deadline) {
              await sleep(delay);
              continue;
            }
          }

          shouldTryNextModel = true;
          break;
        }

        const data = await response.json();
        const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const decision = parseGeminiModerationResponse(candidateText);

        if (!decision) {
          logModerationFailure({
            category: 'invalid_response',
            status: response.status,
            latencyMs,
            attempt: attempt + 1,
            model: activeModel,
          });
          shouldTryNextModel = true;
          break;
        }

        console.log(
          JSON.stringify({
            event: 'moderation_success',
            model: activeModel,
            usedFallback,
            latencyMs,
            attempt: attempt + 1,
          })
        );

        if (!decision.allowed) {
          return {
            allowed: false,
            statusCode: 422,
            reason: 'Message rejected: violates community guidelines',
            source: 'gemini',
            model: activeModel,
          };
        }

        return {
          allowed: true,
          source: 'gemini',
          model: activeModel,
        };
      } catch (err) {
        const latencyMs = Date.now() - attemptStart;
        const isTimeout = err && err.name === 'AbortError';
        const category = isTimeout ? 'timeout' : 'network_error';

        logModerationFailure({
          category,
          status: null,
          latencyMs,
          attempt: attempt + 1,
          model: activeModel,
        });

        if (isTimeout) {
          shouldTryNextModel = true;
          break;
        }

        if (attempt < maxRetries) {
          const delay = computeBackoffMs(attempt);
          if (Date.now() + delay < deadline) {
            await sleep(delay);
            continue;
          }
        }

        shouldTryNextModel = true;
        break;
      } finally {
        clearTimeout(timer);
      }
    }

    if (!shouldTryNextModel) {
      return fallbackReject();
    }
  }

  return fallbackReject();
};

module.exports = {
  moderateMessage,
  checkFallbackBlocklist,
  parseGeminiModerationResponse,
};
