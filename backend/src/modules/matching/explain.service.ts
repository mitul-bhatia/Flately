import prisma from '../../config/prisma';
import env from '../../config/env';
import { findMatchesForUser } from './matching.service';

export type PreferenceFacts = {
  cleanliness: number;
  sleepSchedule: number;
  smoking: boolean;
  drinking: boolean;
  pets: boolean;
  socialLevel: number;
  minBudget: number;
  maxBudget: number;
};

export type Factor = {
  key: 'cleanliness' | 'sleep' | 'habits' | 'social' | 'budget';
  fit: 'strong' | 'partial' | 'weak';
  detail: string;
};

export type Explanation = {
  text: string;
  source: 'ai' | 'rules';
};

function closeness(a: number, b: number): Factor['fit'] {
  const gap = Math.abs(a - b);
  if (gap <= 1) return 'strong';
  if (gap <= 2) return 'partial';
  return 'weak';
}

const CLEAN_LABELS = ['', 'very relaxed', 'relaxed', 'balanced', 'tidy', 'very tidy'];
const SLEEP_LABELS = ['', 'early riser', 'morning leaning', 'flexible', 'evening leaning', 'night owl'];
const SOCIAL_LABELS = ['', 'very private', 'quiet', 'balanced', 'social', 'very social'];

function label(labels: string[], value: number): string {
  return labels[Math.min(5, Math.max(1, Math.round(value)))] ?? String(value);
}

export function buildFactors(viewer: PreferenceFacts, other: PreferenceFacts): Factor[] {
  const factors: Factor[] = [];

  factors.push({
    key: 'cleanliness',
    fit: closeness(viewer.cleanliness, other.cleanliness),
    detail: `cleanliness: you are ${label(CLEAN_LABELS, viewer.cleanliness)}, they are ${label(CLEAN_LABELS, other.cleanliness)}`,
  });
  factors.push({
    key: 'sleep',
    fit: closeness(viewer.sleepSchedule, other.sleepSchedule),
    detail: `sleep schedule: you are ${label(SLEEP_LABELS, viewer.sleepSchedule)}, they are ${label(SLEEP_LABELS, other.sleepSchedule)}`,
  });

  const smokingMatch = viewer.smoking === other.smoking;
  const drinkingMatch = viewer.drinking === other.drinking;
  const habitHits = Number(smokingMatch) + Number(drinkingMatch);
  factors.push({
    key: 'habits',
    fit: habitHits === 2 ? 'strong' : habitHits === 1 ? 'partial' : 'weak',
    detail: `habits: smoking ${smokingMatch ? 'matches' : 'differs'}, drinking ${drinkingMatch ? 'matches' : 'differs'}`,
  });

  factors.push({
    key: 'social',
    fit: closeness(viewer.socialLevel, other.socialLevel),
    detail: `social energy: you are ${label(SOCIAL_LABELS, viewer.socialLevel)}, they are ${label(SOCIAL_LABELS, other.socialLevel)}`,
  });

  const overlapLow = Math.max(viewer.minBudget, other.minBudget);
  const overlapHigh = Math.min(viewer.maxBudget, other.maxBudget);
  const overlap = Math.max(0, overlapHigh - overlapLow);
  const shortestRange = Math.max(1, Math.min(viewer.maxBudget - viewer.minBudget, other.maxBudget - other.minBudget));
  const ratio = overlap / shortestRange;
  factors.push({
    key: 'budget',
    fit: ratio >= 0.6 ? 'strong' : ratio >= 0.25 ? 'partial' : 'weak',
    detail: `budget: both can work between Rs ${overlapLow} and Rs ${overlapHigh} a month`,
  });

  return factors;
}

const PHRASES: Record<Factor['key'], { strong: string; weak: string }> = {
  cleanliness: { strong: 'a similar standard of tidiness', weak: 'different tidiness standards' },
  sleep: { strong: 'matching sleep rhythms', weak: 'different sleep schedules' },
  habits: { strong: 'the same smoking and drinking habits', weak: 'different habits around smoking or drinking' },
  social: { strong: 'a similar social energy at home', weak: 'different social energy at home' },
  budget: { strong: 'a comfortable shared budget range', weak: 'only a thin overlap in budget' },
};

function join(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function ruleBasedExplanation(factors: Factor[], score: number): string {
  const strong = factors.filter((f) => f.fit === 'strong').map((f) => PHRASES[f.key].strong);
  const weak = factors.filter((f) => f.fit === 'weak').map((f) => PHRASES[f.key].weak);

  const parts: string[] = [];
  if (strong.length > 0) {
    parts.push(`You line up on ${join(strong.slice(0, 3))}.`);
  } else {
    parts.push(`This match scores ${score}%, with no strong overlaps yet.`);
  }
  if (weak.length > 0) {
    parts.push(`Worth talking through: ${join(weak.slice(0, 2))}.`);
  }
  return parts.join(' ');
}

type CacheEntry = { value: Explanation; expiresAt: number };
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, CacheEntry>();

export function clearExplanationCache(): void {
  cache.clear();
}

function cacheKey(viewerId: string, otherId: string, factors: Factor[], score: number): string {
  return [viewerId, otherId, score, factors.map((f) => `${f.key}:${f.fit}:${f.detail}`).join('|')].join('#');
}

async function askGroq(factors: Factor[], score: number, otherFirstName: string): Promise<string | null> {
  if (!env.GROQ_API_KEY) return null;

  const facts = factors.map((f) => `- ${f.detail} (${f.fit} fit)`).join('\n');
  const prompt = [
    `Two people are considered as flatmates. Their compatibility score is ${score} out of 100.`,
    `Facts about the pair (second person is "${otherFirstName}"):`,
    facts,
    '',
    'Write 2 or 3 plain sentences addressed to the first person ("you") explaining why this pair fits and one thing to talk through if any fit is weak.',
    'Use only the facts above. Do not invent hobbies, jobs, ages or personality. No emojis, no lists, no headings.',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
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
        temperature: 0.3,
        max_tokens: 160,
        messages: [
          { role: 'system', content: 'You write short, factual, friendly compatibility notes for a flatmate matching app.' },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text && text.length > 20 && text.length < 700 ? text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function toFacts(pref: {
  cleanliness: number;
  sleepSchedule: number;
  smoking: boolean;
  drinking: boolean;
  pets: boolean;
  socialLevel: number;
  minBudget: number;
  maxBudget: number;
}): PreferenceFacts {
  return {
    cleanliness: pref.cleanliness,
    sleepSchedule: pref.sleepSchedule,
    smoking: pref.smoking,
    drinking: pref.drinking,
    pets: pref.pets,
    socialLevel: pref.socialLevel,
    minBudget: pref.minBudget,
    maxBudget: pref.maxBudget,
  };
}

export async function explainMatch(viewerId: string, otherId: string): Promise<Explanation> {
  const matches = (await findMatchesForUser(viewerId)) as Array<{ userId: string; score: number }>;
  const entry = matches.find((m) => m.userId === otherId);
  if (!entry) {
    throw new Error('CANDIDATE_NOT_ELIGIBLE');
  }

  const [viewerPref, otherPref, otherUser] = await Promise.all([
    prisma.preference.findUnique({ where: { userId: viewerId } }),
    prisma.preference.findUnique({ where: { userId: otherId } }),
    prisma.user.findUnique({ where: { id: otherId }, select: { name: true } }),
  ]);
  if (!viewerPref || !otherPref) {
    throw new Error('CANDIDATE_NOT_ELIGIBLE');
  }

  const factors = buildFactors(toFacts(viewerPref), toFacts(otherPref));
  const key = cacheKey(viewerId, otherId, factors, entry.score);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const firstName = (otherUser?.name || 'your match').split(' ')[0];
  const aiText = await askGroq(factors, entry.score, firstName);
  const value: Explanation = aiText
    ? { text: aiText, source: 'ai' }
    : { text: ruleBasedExplanation(factors, entry.score), source: 'rules' };

  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}
