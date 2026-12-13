import { describe, expect, it } from 'vitest'

import {
  DefaultEligibilityStrategy,
  DefaultScoringStrategy,
  mapToCandidateShape,
  mapToPreferenceShape,
  rankEligibleCandidates,
} from './matching.service'

const eligibility = new DefaultEligibilityStrategy()
const scoring = new DefaultScoringStrategy()

const candidate = (overrides: Partial<Parameters<typeof eligibility.isEligible>[0]> = {}) => ({
  userId: 'user-a',
  city: 'Sonipat',
  gender: 'male',
  minBudget: 8000,
  maxBudget: 12000,
  genderPreference: 'any',
  ...overrides,
})

const preference = (overrides: Partial<ReturnType<typeof mapToPreferenceShape>> = {}) => ({
  cleanliness: 4,
  sleepSchedule: 4,
  smoking: false,
  drinking: false,
  socialLevel: 3,
  weightCleanliness: 30,
  weightSleep: 30,
  weightHabits: 20,
  weightSocial: 20,
  ...overrides,
})

describe('DefaultEligibilityStrategy', () => {
  it('rejects a user against themselves', () => {
    expect(eligibility.isEligible(candidate(), candidate())).toBe(false)
  })

  it('requires the same city', () => {
    expect(eligibility.isEligible(candidate(), candidate({ userId: 'b', city: 'Delhi' }))).toBe(false)
    expect(eligibility.isEligible(candidate(), candidate({ userId: 'b' }))).toBe(true)
  })

  it('requires overlapping budgets', () => {
    const tooCheap = candidate({ userId: 'b', minBudget: 15000, maxBudget: 20000 })
    const tooRich = candidate({ userId: 'b', minBudget: 2000, maxBudget: 5000 })
    expect(eligibility.isEligible(candidate(), tooCheap)).toBe(false)
    expect(eligibility.isEligible(candidate(), tooRich)).toBe(false)

    const touching = candidate({ userId: 'b', minBudget: 12000, maxBudget: 14000 })
    expect(eligibility.isEligible(candidate(), touching)).toBe(true)
  })

  it('requires the gender preference to hold in both directions', () => {
    const womanWhoWantsMen = candidate({ userId: 'b', gender: 'female', genderPreference: 'male' })
    expect(eligibility.isEligible(candidate({ genderPreference: 'female' }), womanWhoWantsMen)).toBe(true)

    // She wants a man, so a woman asking for a woman is not a match for her.
    const womanWhoWantsWomen = candidate({ userId: 'b', gender: 'female', genderPreference: 'female' })
    expect(eligibility.isEligible(candidate({ genderPreference: 'female' }), womanWhoWantsWomen)).toBe(false)

    // He wants a man, and she is not one.
    expect(eligibility.isEligible(candidate({ genderPreference: 'male' }), womanWhoWantsMen)).toBe(false)
  })

  it('treats "any" as no constraint', () => {
    const other = candidate({ userId: 'b', gender: 'female', genderPreference: 'any' })
    expect(eligibility.isEligible(candidate({ genderPreference: 'any' }), other)).toBe(true)
  })
})

describe('DefaultScoringStrategy', () => {
  it('scores identical preferences at the full weight total', () => {
    expect(scoring.calculateScore(preference(), preference())).toBe(100)
  })

  it('scores the largest possible gap at zero', () => {
    const opposite = preference({
      cleanliness: 0,
      sleepSchedule: 9,
      socialLevel: 8,
      smoking: true,
      drinking: true,
    })
    const viewer = preference({ cleanliness: 5, sleepSchedule: 4, socialLevel: 3 })
    expect(scoring.calculateScore(viewer, opposite)).toBe(0)
  })

  it('uses the viewer weights, so the same pair scores differently for different viewers', () => {
    const tidy = preference({ cleanliness: 5, sleepSchedule: 1, weightCleanliness: 100, weightSleep: 0, weightHabits: 0, weightSocial: 0 })
    const nightOwl = preference({ cleanliness: 1, sleepSchedule: 1, weightCleanliness: 0, weightSleep: 100, weightHabits: 0, weightSocial: 0 })
    const other = preference({ cleanliness: 5, sleepSchedule: 1 })

    expect(scoring.calculateScore(tidy, other)).toBe(100)
    expect(scoring.calculateScore(nightOwl, other)).toBe(100)
  })

  it('halves the habits component when only one of smoking and drinking matches', () => {
    const viewer = preference({ weightCleanliness: 0, weightSleep: 0, weightHabits: 100, weightSocial: 0 })
    const same = preference()
    const halfMatch = preference({ smoking: true })

    expect(scoring.calculateScore(viewer, same)).toBe(100)
    expect(scoring.calculateScore(viewer, halfMatch)).toBe(50)
  })

  it('keeps the score inside 0 and 100', () => {
    const viewer = preference()
    for (const cleanliness of [0, 1, 2, 3, 4, 5]) {
      for (const socialLevel of [0, 2, 4, 6, 8]) {
        const score = scoring.calculateScore(viewer, preference({ cleanliness, socialLevel }))
        expect(score).toBeGreaterThanOrEqual(0)
        expect(score).toBeLessThanOrEqual(100)
      }
    }
  })
})

describe('rankEligibleCandidates', () => {
  const profile = (userId: string, city = 'Sonipat') => ({
    userId,
    city,
    gender: 'male',
    updatedAt: new Date(),
    createdAt: new Date(),
  })

  const record = (userId: string, overrides: Record<string, unknown> = {}) => ({
    userId,
    genderPreference: 'any',
    minBudget: 8000,
    maxBudget: 12000,
    cleanliness: 4,
    sleepSchedule: 4,
    smoking: false,
    drinking: false,
    socialLevel: 3,
    weightCleanliness: 30,
    weightSleep: 30,
    weightHabits: 20,
    weightSocial: 20,
    ...overrides,
  })

  it('drops candidates in another city and candidates with no preferences', () => {
    const viewer = record('viewer')
    const ranked = rankEligibleCandidates({
      viewerCandidate: mapToCandidateShape(profile('viewer') as never, viewer as never),
      viewerPreference: mapToPreferenceShape(viewer as never),
      candidates: [profile('far', 'Delhi'), profile('noprefs')] as never,
      candidatePreferencesByUserId: new Map([['far', record('far', { city: undefined })]]),
      eligibilityStrategy: eligibility,
      scoringStrategy: scoring,
    })
    expect(ranked).toEqual([])
  })

  it('sorts by score, and breaks ties by input order', () => {
    const viewer = record('viewer')
    const close = record('close', { cleanliness: 5, sleepSchedule: 5, socialLevel: 3 })
    const far = record('far', { cleanliness: 1, sleepSchedule: 1, socialLevel: 7 })
    const tieA = record('tie-a')
    const tieB = record('tie-b')

    const candidates = [far, tieA, close, tieB]
    const ranked = rankEligibleCandidates({
      viewerCandidate: mapToCandidateShape(profile('viewer') as never, viewer as never),
      viewerPreference: mapToPreferenceShape(viewer as never),
      candidates: candidates.map((entry) => profile(entry.userId)) as never,
      candidatePreferencesByUserId: new Map(candidates.map((entry) => [entry.userId, entry])),
      eligibilityStrategy: eligibility,
      scoringStrategy: scoring,
    })

    // Identical preferences score 100, so the two ties lead in input order,
    // then the near match, then the far one.
    expect(ranked.map((match) => match.userId)).toEqual(['tie-a', 'tie-b', 'close', 'far'])
    expect(ranked.map((match) => match.score)).toEqual([...ranked.map((match) => match.score)].sort((a, b) => b - a))
  })
})
