import env from '../../config/env';
import { getKeyValueStore } from '../../config/kv';
import { MatchContext, Factor, loadMatchContext, ruleBasedExplanation } from '../matching/match-context';
import { requestCompletion } from './groq.client';
import { consumeAiQuota } from './quota';

/**
 * The AI feature: a structured "why you two fit" brief for a match.
 *
 * Design decisions worth defending in an interview:
 *  - Cache-aside in Redis keyed by the *facts*, so a cached brief can never
 *    describe different preferences than the ones that produced it.
 *  - A single-flight lock so N concurrent requests produce one model call.
 *  - A per-user daily quota checked only when the model is actually called.
 *  - Model output is validated against a schema; anything malformed or
 *    off-policy falls back to the deterministic rules brief.
 *  - The prompt carries only derived facts, never user free text, so a profile
 *    field cannot inject instructions into the model.
 */
export type MatchBrief = {
  headline: string;
  summary: string;
  talkingPoints: string[];
  watchOut: string | null;
  icebreaker: string;
  source: 'ai' | 'rules';
  cached: boolean;
  generatedAt: string;
  model: string | null;
  quotaRemaining: number | null;
};

export type BriefDependencies = {
  loadContext: (viewerId: string, otherId: string) => Promise<MatchContext>;
  requestCompletion: typeof requestCompletion;
  now: () => Date;
};

const defaultDependencies: BriefDependencies = {
  loadContext: loadMatchContext,
  requestCompletion,
  now: () => new Date(),
};

const BRIEF_KEY_PREFIX = 'ai:brief:v1';
const LOCK_TTL_SECONDS = 20;
const LOCK_WAIT_ATTEMPTS = 4;
const LOCK_WAIT_MS = 250;

const SYSTEM_PROMPT = [
  'You write short compatibility briefs for a flatmate matching app.',
  'Use only the facts you are given. Never invent jobs, ages, hobbies, locations or habits.',
  'Never introduce a person who is not named in the facts, and never add a name, age or job.',
  'Address the reader as "you". Be concrete and calm, never salesy.',
  'Reply with a single JSON object and nothing else.',
].join(' ');

function buildPrompt(context: MatchContext): string {
  const facts = context.factors.map((f) => `- ${f.detail} (${f.fit} fit)`).join('\n');

  return [
    `Compatibility score: ${context.score} out of 100.`,
    `The other person is ${context.otherFirstName}.`,
    'Facts:',
    facts,
    '',
    'Return JSON with exactly these keys:',
    '{',
    '  "headline": string,            // <= 70 chars, one line summary of the fit',
    '  "summary": string,             // 2 sentences, <= 320 chars',
    '  "talkingPoints": string[],     // 2 or 3 items, each <= 120 chars, things they share',
    '  "watchOut": string | null,     // one thing to talk through, or null if everything is strong',
    '  "icebreaker": string           // one question the reader could send first, <= 120 chars',
    '}',
  ].join('\n');
}

type ParsedBrief = {
  headline: string;
  summary: string;
  talkingPoints: string[];
  watchOut: string | null;
  icebreaker: string;
};

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function asShortString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > maxLength) return null;
  return cleaned;
}

/**
 * Validation is deliberately strict: a model response that is malformed, too
 * long or missing a field is thrown away rather than shown to a user.
 */
export function parseBrief(raw: string): ParsedBrief | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;

  const headline = asShortString(record.headline, 90);
  const summary = asShortString(record.summary, 360);
  const icebreaker = asShortString(record.icebreaker, 140);

  if (!headline || !summary || !icebreaker) return null;

  const rawPoints = Array.isArray(record.talkingPoints) ? record.talkingPoints : [];
  const talkingPoints = rawPoints
    .map((point) => asShortString(point, 140))
    .filter((point): point is string => Boolean(point))
    .slice(0, 3);

  if (talkingPoints.length < 2) return null;

  const watchOut =
    record.watchOut === null || record.watchOut === undefined
      ? null
      : asShortString(record.watchOut, 160);

  return { headline, summary, talkingPoints, watchOut, icebreaker };
}

const FIT_WORDS: Record<Factor['fit'], string> = {
  strong: 'a strong fit',
  partial: 'a workable fit',
  weak: 'a weak spot',
};

export function rulesBrief(context: MatchContext): ParsedBrief {
  const strong = context.factors.filter((f) => f.fit === 'strong');
  const weak = context.factors.filter((f) => f.fit === 'weak');
  const best = strong.length > 0 ? strong : context.factors.filter((f) => f.fit === 'partial');

  const headline = best.length > 0
    ? `${context.score}% fit, strongest on ${best[0].key}`
    : `${context.score}% fit with room to negotiate`;

  const talkingPoints = best
    .slice(0, 3)
    .map((f) => `${f.key} lines up (${FIT_WORDS[f.fit]}): ${f.detail}`);

  while (talkingPoints.length < 2) {
    talkingPoints.push(`Compatibility score of ${context.score}% is the headline number for this pair.`);
  }

  return {
    headline,
    summary: ruleBasedExplanation(context.factors, context.score),
    talkingPoints,
    watchOut: weak.length > 0 ? `${weak[0].key}: ${weak[0].detail}` : null,
    icebreaker: `Ask ${context.otherFirstName} what their weekday evenings usually look like.`,
  };
}

function cacheKeyFor(context: MatchContext): string {
  const fingerprint = [
    context.score,
    context.otherFirstName,
    ...context.factors.map((f) => `${f.key}:${f.fit}:${f.detail}`),
  ].join('|');

  let hash = 0;
  for (let i = 0; i < fingerprint.length; i += 1) {
    hash = (hash * 31 + fingerprint.charCodeAt(i)) | 0;
  }
  return String(hash >>> 0);
}

function toBrief(
  parsed: ParsedBrief,
  meta: { source: 'ai' | 'rules'; cached: boolean; generatedAt: string; model: string | null; quotaRemaining: number | null },
): MatchBrief {
  return {
    headline: parsed.headline,
    summary: parsed.summary,
    talkingPoints: parsed.talkingPoints,
    watchOut: parsed.watchOut,
    icebreaker: parsed.icebreaker,
    ...meta,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class AiBriefService {
  constructor(private readonly dependencies: BriefDependencies = defaultDependencies) {}

  async getBrief(
    viewerId: string,
    otherId: string,
    options: { bypassCache?: boolean } = {},
  ): Promise<MatchBrief> {
    const context = await this.dependencies.loadContext(viewerId, otherId);
    const store = getKeyValueStore();
    const cacheKey = `${BRIEF_KEY_PREFIX}:${viewerId}:${otherId}:${cacheKeyFor(context)}`;
    const generatedAt = this.dependencies.now().toISOString();

    if (!options.bypassCache) {
      const cached = await store.get(cacheKey);
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as MatchBrief;
          // quotaRemaining is generation-time information; do not replay it.
          return { ...parsed, cached: true, quotaRemaining: null };
        } catch {
          await store.del(cacheKey);
        }
      }
    }

    const lockKey = `ai:lock:${cacheKey}`;
    const hasLock = await store.setIfAbsent(lockKey, generatedAt, LOCK_TTL_SECONDS);

    if (!hasLock) {
      for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
        await sleep(LOCK_WAIT_MS);
        const cached = await store.get(cacheKey);
        if (cached) {
          try {
            return { ...(JSON.parse(cached) as MatchBrief), cached: true, quotaRemaining: null };
          } catch {
            break;
          }
        }
      }

      // Someone else is generating and has not finished: answer from rules now
      // rather than making this request wait on the model.
      return toBrief(rulesBrief(context), {
        source: 'rules',
        cached: false,
        generatedAt,
        model: null,
        quotaRemaining: null,
      });
    }

    try {
      const quota = await consumeAiQuota(viewerId, env.AI_BRIEF_DAILY_QUOTA, this.dependencies.now());

      if (!quota.allowed) {
        const error = new Error('AI_QUOTA_EXCEEDED') as Error & { retryAfterSeconds?: number };
        error.retryAfterSeconds = quota.resetInSeconds;
        throw error;
      }

      const completion = await this.dependencies.requestCompletion({
        system: SYSTEM_PROMPT,
        user: buildPrompt(context),
        // Reasoning models spend part of the budget before they emit the JSON;
        // too small a cap returns finish_reason "length" and a truncated object.
        maxTokens: 900,
        temperature: 0.4,
      });

      const parsed = completion ? parseBrief(completion.text) : null;

      const brief = parsed
        ? toBrief(parsed, {
            source: 'ai',
            cached: false,
            generatedAt,
            model: completion?.model ?? null,
            quotaRemaining: quota.remaining,
          })
        : toBrief(rulesBrief(context), {
            source: 'rules',
            cached: false,
            generatedAt,
            model: null,
            quotaRemaining: quota.remaining,
          });

      // A model answer is worth caching for the full TTL; a rules fallback is
      // only a stopgap, so it expires quickly and lets the model recover.
      const ttl = brief.source === 'ai' ? env.AI_BRIEF_CACHE_TTL_SECONDS : 600;
      await store.set(cacheKey, JSON.stringify(brief), ttl);
      return brief;
    } finally {
      await store.del(lockKey);
    }
  }
}

const aiBriefService = new AiBriefService();

export async function buildMatchBrief(
  viewerId: string,
  otherId: string,
  options: { bypassCache?: boolean } = {},
): Promise<MatchBrief> {
  return aiBriefService.getBrief(viewerId, otherId, options);
}

export const briefInternals = { cacheKeyFor, buildPrompt, BRIEF_KEY_PREFIX };
