import prisma from '../../config/prisma';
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
  const shortestRange = Math.max(
    1,
    Math.min(viewer.maxBudget - viewer.minBudget, other.maxBudget - other.minBudget),
  );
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
  habits: {
    strong: 'the same smoking and drinking habits',
    weak: 'different habits around smoking or drinking',
  },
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

function toFacts(pref: PreferenceFacts): PreferenceFacts {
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

export type MatchContext = {
  score: number;
  factors: Factor[];
  otherFirstName: string;
};

/**
 * The single read path for "why do these two fit": eligibility, both preference
 * sets, the other person's first name, and the derived factors. Both the AI
 * brief and the rules fallback are built from this one context, so they can
 * never disagree about the underlying facts.
 */
export async function loadMatchContext(viewerId: string, otherId: string): Promise<MatchContext> {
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

  const factors = buildFactors(toFacts(viewerPref as PreferenceFacts), toFacts(otherPref as PreferenceFacts));
  const otherFirstName = (otherUser?.name || 'your match').split(' ')[0];

  return { score: entry.score, factors, otherFirstName };
}
