import { describe, expect, it } from 'vitest'
import { buildFactors, ruleBasedExplanation, type PreferenceFacts } from './explain.service'

const base: PreferenceFacts = {
  cleanliness: 4,
  sleepSchedule: 5,
  smoking: false,
  drinking: false,
  pets: false,
  socialLevel: 3,
  minBudget: 8000,
  maxBudget: 12000,
}

describe('explain.service', () => {
  it('marks identical preferences as strong fits', () => {
    const factors = buildFactors(base, { ...base })
    expect(factors.every((f) => f.fit === 'strong')).toBe(true)
  })

  it('flags large gaps as weak and mentions them', () => {
    const other = { ...base, cleanliness: 1, sleepSchedule: 1, smoking: true, drinking: true }
    const factors = buildFactors(base, other)
    expect(factors.find((f) => f.key === 'cleanliness')?.fit).toBe('weak')
    expect(factors.find((f) => f.key === 'habits')?.fit).toBe('weak')
    const text = ruleBasedExplanation(factors, 48)
    expect(text).toContain('Worth talking through')
  })

  it('reports budget overlap from the real ranges', () => {
    const factors = buildFactors(base, { ...base, minBudget: 10000, maxBudget: 15000 })
    const budget = factors.find((f) => f.key === 'budget')
    expect(budget?.detail).toContain('Rs 10000')
    expect(budget?.detail).toContain('Rs 12000')
  })

  it('never invents facts when nothing lines up', () => {
    const other: PreferenceFacts = { ...base, cleanliness: 1, sleepSchedule: 1, smoking: true, drinking: true, socialLevel: 1, minBudget: 11900, maxBudget: 30000 }
    const text = ruleBasedExplanation(buildFactors(base, other), 30)
    expect(text).toContain('30%')
  })
})
