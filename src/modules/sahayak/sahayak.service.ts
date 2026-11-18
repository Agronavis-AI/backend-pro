import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import { logger } from '../../config/logger';

/**
 * Sahayak's cloud answers.
 *
 * The on-device model needs about 6 GB of memory and a 2.6 GB download, so
 * most phones in the field get nothing from it. This route answers for them.
 * The phones that can hold the model keep it, and use it when there is no
 * signal — the two are alternatives, not a replacement.
 *
 * The key lives here and only here. Anything with an `EXPO_PUBLIC_` prefix is
 * readable in the APK, so the app can never hold it.
 */

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

/** Long enough for a full answer with context, short enough to bound a bill. */
const MAX_PROMPT_CHARS = 24_000;
const MAX_ANSWER_TOKENS = 800;

export interface AskOptions {
  /** The whole prompt, built by the app so both engines read the same one. */
  prompt: string;
  /** Two-letter code. The model answers in the farmer's language. */
  language: string;
}

function systemPrompt(language: string): string {
  return [
    'You are Sahayak, an agricultural assistant for Indian farmers.',
    `Answer in the language with ISO code "${language}".`,
    'Be brief: two or three short sentences unless asked for more.',
    'Use only the farm details given. If a detail is missing, say so rather than inventing it.',
    'Prices are in rupees per quintal unless stated otherwise.',
    'Never recommend a pesticide dose without saying to check the label.',
  ].join(' ');
}

/**
 * Streams the answer back a chunk at a time.
 *
 * `onToken` is called as the model writes. The app shows the answer as it
 * arrives, which is how the on-device path already behaves — a cloud answer
 * that lands all at once after three seconds reads as slower than one that
 * starts in three hundred milliseconds, even when it finishes sooner.
 */
async function ask(
  { prompt, language }: AskOptions,
  onToken: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!env.GROQ_API_KEY) {
    throw new AppError(503, 'Sahayak cloud answers are not configured', 'SAHAYAK_CLOUD_DISABLED');
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new AppError(413, 'That question carries too much context', 'PROMPT_TOO_LARGE');
  }

  const response = await fetch(GROQ_URL, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: env.GROQ_MODEL,
      stream: true,
      max_tokens: MAX_ANSWER_TOKENS,
      temperature: 0.3,
      messages: [
        { role: 'system', content: systemPrompt(language) },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => '');
    logger.error('Groq refused', { status: response.status, detail: detail.slice(0, 300) });
    // The upstream status is not the caller's: a bad key here is our problem,
    // and a rate limit is worth passing on so the app can wait and retry.
    const busy = response.status === 429;
    throw new AppError(
      busy ? 429 : 502,
      busy ? 'Sahayak is busy, try again in a moment' : 'Sahayak could not answer',
      busy ? 'SAHAYAK_BUSY' : 'SAHAYAK_UPSTREAM',
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // SSE frames are separated by a blank line, and one read can land a
    // partial frame — so keep the tail until its newline arrives.
    const frames = buffer.split('\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      const line = frame.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const token = JSON.parse(payload)?.choices?.[0]?.delta?.content;
        if (typeof token === 'string' && token.length > 0) onToken(token);
      } catch {
        // A frame that is not JSON is a keep-alive or a comment; skip it
        // rather than failing a half-written answer.
      }
    }
  }
}

export const sahayakService = { ask, systemPrompt, MAX_PROMPT_CHARS };
