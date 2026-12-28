import env from '../../config/env';
import { CircuitBreaker } from './circuit-breaker';

/**
 * Thin adapter over Groq's OpenAI-compatible chat completions endpoint.
 *
 * It is the only place that knows about the vendor: the brief service depends
 * on `requestCompletion`, so swapping providers (or stubbing it in tests) does
 * not touch product code. Every call is guarded by a circuit breaker and a hard
 * timeout, and failures degrade to `null` rather than throwing.
 */
const REQUEST_TIMEOUT_MS = 8000;

export const groqCircuit = new CircuitBreaker({
  failureThreshold: env.AI_CIRCUIT_FAILURE_THRESHOLD,
  cooldownMs: env.AI_CIRCUIT_COOLDOWN_SECONDS * 1000,
});

export type CompletionRequest = {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
};

export type CompletionResult = {
  text: string;
  model: string;
};

export function isAiConfigured(): boolean {
  return Boolean(env.GROQ_API_KEY);
}

export async function requestCompletion(
  request: CompletionRequest,
): Promise<CompletionResult | null> {
  if (!isAiConfigured()) return null;
  if (!groqCircuit.canAttempt()) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.GROQ_MODEL,
        temperature: request.temperature ?? 0.3,
        max_tokens: request.maxTokens ?? 400,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
      }),
    });

    if (!response.ok) {
      groqCircuit.recordFailure();
      return null;
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = payload.choices?.[0]?.message?.content?.trim();

    if (!text) {
      groqCircuit.recordFailure();
      return null;
    }

    groqCircuit.recordSuccess();
    return { text, model: env.GROQ_MODEL };
  } catch {
    groqCircuit.recordFailure();
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function aiHealth(): { configured: boolean; circuit: string } {
  return { configured: isAiConfigured(), circuit: groqCircuit.currentState };
}
