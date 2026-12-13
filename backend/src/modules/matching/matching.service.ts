import prisma from '../../config/prisma';

interface ProfileRecord {
  userId: string;
  city: string | null;
  gender: string | null;
}

interface PreferenceRecord {
  userId: string;
  genderPreference: string;
  minBudget: number;
  maxBudget: number;
  cleanliness: number;
  sleepSchedule: number;
  smoking: boolean;
  drinking: boolean;
  socialLevel: number;
  weightCleanliness: number;
  weightSleep: number;
  weightHabits: number;
  weightSocial: number;
}

interface CandidateShape {
  userId: string;
  city: string | null;
  minBudget: number;
  maxBudget: number;
  genderPreference: string;
  gender: string | null;
}

interface PreferenceShape {
  cleanliness: number;
  sleepSchedule: number;
  smoking: boolean;
  drinking: boolean;
  socialLevel: number;
  weightCleanliness: number;
  weightSleep: number;
  weightHabits: number;
  weightSocial: number;
}

interface EligibilityStrategy {
  isEligible(userA: CandidateShape, userB: CandidateShape): boolean;
}

interface ScoringStrategy {
  calculateScore(prefA: PreferenceShape, prefB: PreferenceShape): number;
}

type RankedMatch = {
  userId: string;
  score: number;
  insertionOrder: number;
};

function isLegacyUpdatedAtError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const record = error as { code?: unknown; meta?: { field?: unknown } };
  const code = record.code;
  const field = record.meta?.field;

  return code === 'P2032' && typeof field === 'string' && field.includes('updatedAt');
}

async function repairLegacyProfileTimestamps(): Promise<void> {
  await prisma.$runCommandRaw({
    update: 'Profile',
    updates: [
      {
        q: {
          $or: [{ updatedAt: null }, { updatedAt: { $exists: false } }],
        },
        u: {
          $set: {
            updatedAt: new Date(),
          },
        },
        multi: true,
      },
    ],
  });
}

export function mapToCandidateShape(profile: ProfileRecord, preference: PreferenceRecord): CandidateShape {
  return {
    userId: profile.userId,
    city: profile.city,
    minBudget: preference.minBudget,
    maxBudget: preference.maxBudget,
    genderPreference: preference.genderPreference,
    gender: profile.gender,
  };
}

export function mapToPreferenceShape(preference: PreferenceRecord): PreferenceShape {
  return {
    cleanliness: preference.cleanliness,
    sleepSchedule: preference.sleepSchedule,
    smoking: preference.smoking,
    drinking: preference.drinking,
    socialLevel: preference.socialLevel,
    weightCleanliness: preference.weightCleanliness,
    weightSleep: preference.weightSleep,
    weightHabits: preference.weightHabits,
    weightSocial: preference.weightSocial,
  };
}

function buildPreferenceLookup(preferences: PreferenceRecord[]): Map<string, PreferenceRecord> {
  const lookup = new Map<string, PreferenceRecord>();
  for (const preference of preferences) {
    lookup.set(preference.userId, preference);
  }
  return lookup;
}

function sortRankedMatches(matches: RankedMatch[]): Array<{ userId: string; score: number }> {
  return matches
    .sort((a, b) => {
      const scoreDiff = b.score - a.score;
      if (scoreDiff !== 0) {
        return scoreDiff;
      }
      return a.insertionOrder - b.insertionOrder;
    })
    .map(({ userId, score }) => ({ userId, score }));
}

export function rankEligibleCandidates(params: {
  viewerCandidate: CandidateShape;
  viewerPreference: PreferenceShape;
  candidates: ProfileRecord[];
  candidatePreferencesByUserId: Map<string, PreferenceRecord>;
  eligibilityStrategy: EligibilityStrategy;
  scoringStrategy: ScoringStrategy;
}): Array<{ userId: string; score: number }> {
  const {
    viewerCandidate,
    viewerPreference,
    candidates,
    candidatePreferencesByUserId,
    eligibilityStrategy,
    scoringStrategy,
  } = params;

  const rankedMatches: RankedMatch[] = [];

  for (const [insertionOrder, candidateProfile] of candidates.entries()) {
    const candidatePreference = candidatePreferencesByUserId.get(candidateProfile.userId);
    if (!candidatePreference) {
      continue;
    }

    const candidate = mapToCandidateShape(candidateProfile, candidatePreference);
    const eligible = eligibilityStrategy.isEligible(viewerCandidate, candidate);

    if (!eligible) {
      continue;
    }

    const score = scoringStrategy.calculateScore(
      viewerPreference,
      mapToPreferenceShape(candidatePreference),
    );

    rankedMatches.push({ userId: candidateProfile.userId, score, insertionOrder });
  }

  return sortRankedMatches(rankedMatches);
}

export class DefaultEligibilityStrategy implements EligibilityStrategy {
  isEligible(userA: CandidateShape, userB: CandidateShape): boolean {
    if (userA.userId === userB.userId) return false;
    if (userA.city !== userB.city) return false;

    if (userA.maxBudget < userB.minBudget || userB.maxBudget < userA.minBudget) {
      return false;
    }

    if (userA.genderPreference !== 'any' && userA.genderPreference !== userB.gender) {
      return false;
    }

    if (userB.genderPreference !== 'any' && userB.genderPreference !== userA.gender) {
      return false;
    }

    return true;
  }
}

export class DefaultScoringStrategy implements ScoringStrategy {
  private similarityScore(a: number, b: number, max = 5): number {
    return 1 - Math.abs(a - b) / max;
  }

  private booleanScore(a: boolean, b: boolean): number {
    return a === b ? 1 : 0;
  }

  calculateScore(prefA: PreferenceShape, prefB: PreferenceShape): number {
    const cleanliness =
      this.similarityScore(prefA.cleanliness, prefB.cleanliness) * prefA.weightCleanliness;

    const sleep =
      this.similarityScore(prefA.sleepSchedule, prefB.sleepSchedule) * prefA.weightSleep;

    const habits =
      ((this.booleanScore(prefA.smoking, prefB.smoking) +
        this.booleanScore(prefA.drinking, prefB.drinking)) /
        2) *
      prefA.weightHabits;

    const social = this.similarityScore(prefA.socialLevel, prefB.socialLevel) * prefA.weightSocial;

    return Math.round(cleanliness + sleep + habits + social);
  }
}

export class MatchingService {
  constructor(
    private readonly eligibilityStrategy: EligibilityStrategy = new DefaultEligibilityStrategy(),
    private readonly scoringStrategy: ScoringStrategy = new DefaultScoringStrategy(),
  ) {}

  async findMatchesForUser(userId: string) {
    const [userProfile, userPref] = await Promise.all([
      prisma.profile.findUnique({ where: { userId } }),
      prisma.preference.findUnique({ where: { userId } }),
    ]);

    if (!userProfile || !userPref || !userProfile.onboardingCompleted) {
      throw new Error('ONBOARDING_REQUIRED');
    }

    const swipedIds = await prisma.swipe.findMany({
      where: { fromUserId: userId },
      select: { toUserId: true },
    });
    const excludeIds = new Set([userId, ...swipedIds.map((s) => s.toUserId)]);

    let candidateProfiles: ProfileRecord[] = [];
    try {
      candidateProfiles = await prisma.profile.findMany({
        where: {
          userId: { notIn: Array.from(excludeIds) },
          city: userProfile.city,
          onboardingCompleted: true,
        },
        select: {
          userId: true,
          city: true,
          gender: true,
        },
      });
    } catch (error) {
      if (!isLegacyUpdatedAtError(error)) {
        throw error;
      }

      await repairLegacyProfileTimestamps();

      candidateProfiles = await prisma.profile.findMany({
        where: {
          userId: { notIn: Array.from(excludeIds) },
          city: userProfile.city,
          onboardingCompleted: true,
        },
        select: {
          userId: true,
          city: true,
          gender: true,
        },
      });
    }

    if (candidateProfiles.length === 0) return [];

    const candidateUserIds = candidateProfiles.map((p) => p.userId);

    const candidatePrefs = await prisma.preference.findMany({
      where: { userId: { in: candidateUserIds } },
    });

    const viewerCandidate = mapToCandidateShape(userProfile, userPref);
    const viewerPreference = mapToPreferenceShape(userPref);
    const candidatePreferencesByUserId = buildPreferenceLookup(candidatePrefs);

    return rankEligibleCandidates({
      viewerCandidate,
      viewerPreference,
      candidates: candidateProfiles,
      candidatePreferencesByUserId,
      eligibilityStrategy: this.eligibilityStrategy,
      scoringStrategy: this.scoringStrategy,
    });
  }

  async assertOnboardingCompleted(userId: string): Promise<void> {
    const profile = await prisma.profile.findUnique({ where: { userId } });
    const preference = await prisma.preference.findUnique({ where: { userId } });

    if (!profile || !preference || !profile.onboardingCompleted) {
      throw new Error('ONBOARDING_REQUIRED');
    }
  }
}

const matchingService = new MatchingService();

export async function findMatchesForUser(userId: string) {
  return matchingService.findMatchesForUser(userId);
}

export const findMatches = findMatchesForUser;

export async function assertOnboardingCompleted(userId: string): Promise<void> {
  return matchingService.assertOnboardingCompleted(userId);
}
