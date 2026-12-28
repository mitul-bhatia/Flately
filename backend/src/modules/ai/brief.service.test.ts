import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryKeyValueStore, getKeyValueStore, setKeyValueStore } from '../../config/kv';
import env from '../../config/env';
import { AiBriefService, briefInternals, parseBrief, rulesBrief } from './brief.service';
import type { MatchContext } from '../matching/match-context';
import { consumeAiQuota } from './quota';

const context: MatchContext = {
  score: 88,
  otherFirstName: 'Sam',
  factors: [
    { key: 'cleanliness', fit: 'strong', detail: 'cleanliness: you are tidy, they are tidy' },
    { key: 'sleep', fit: 'strong', detail: 'sleep schedule: you are flexible, they are flexible' },
    { key: 'habits', fit: 'partial', detail: 'habits: smoking matches, drinking differs' },
    { key: 'social', fit: 'strong', detail: 'social energy: you are social, they are social' },
    { key: 'budget', fit: 'weak', detail: 'budget: both can work between Rs 9000 and Rs 11000 a month' },
  ],
};

const goodJson = JSON.stringify({
  headline: 'Two tidy people with similar evenings',
  summary: 'You both keep a tidy flat and go to bed at similar times. The one gap is how much you each want to spend.',
  talkingPoints: ['Same standard of tidiness', 'Similar sleep rhythms'],
  watchOut: 'Budget ranges only overlap a little',
  icebreaker: 'What does your weekday evening usually look like?',
});

function makeService(completion: ReturnType<typeof vi.fn>) {
  return new AiBriefService({
    loadContext: async () => context,
    requestCompletion: completion as never,
    now: () => new Date('2026-12-28T10:00:00Z'),
  });
}

describe('AiBriefService', () => {
  beforeEach(() => {
    setKeyValueStore(new InMemoryKeyValueStore());
  });

  it('calls the model once and serves the second request from cache', async () => {
    const completion = vi.fn().mockResolvedValue({ text: goodJson, model: 'test-model' });
    const service = makeService(completion);

    const first = await service.getBrief('viewer', 'other');
    expect(first.source).toBe('ai');
    expect(first.cached).toBe(false);
    expect(first.talkingPoints).toHaveLength(2);

    const second = await service.getBrief('viewer', 'other');
    expect(second.cached).toBe(true);
    expect(completion).toHaveBeenCalledTimes(1);
  });

  it('falls back to the rules brief when the model returns junk', async () => {
    const completion = vi.fn().mockResolvedValue({ text: 'not json at all', model: 'test-model' });
    const brief = await makeService(completion).getBrief('viewer', 'other');

    expect(brief.source).toBe('rules');
    expect(brief.headline.length).toBeGreaterThan(0);
    expect(brief.talkingPoints.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects a model answer that breaks the length policy', async () => {
    const tooLong = JSON.stringify({
      headline: 'x'.repeat(200),
      summary: 'ok',
      talkingPoints: ['a', 'b'],
      watchOut: null,
      icebreaker: 'hello?',
    });
    const completion = vi.fn().mockResolvedValue({ text: tooLong, model: 'test-model' });
    const brief = await makeService(completion).getBrief('viewer', 'other');
    expect(brief.source).toBe('rules');
  });

  it('falls back to rules when the model is unavailable', async () => {
    const completion = vi.fn().mockResolvedValue(null);
    const brief = await makeService(completion).getBrief('viewer', 'other');
    expect(brief.source).toBe('rules');
    expect(brief.model).toBeNull();
  });

  it('does not call the model while another request holds the lock', async () => {
    const completion = vi.fn().mockResolvedValue({ text: goodJson, model: 'test-model' });
    const service = makeService(completion);

    const rules = rulesBrief(context);
    const store = getKeyValueStore();
    // Simulate a concurrent generator that already claimed the single-flight lock.
    const fingerprintKey = `ai:lock:ai:brief:v1:viewer:other:${briefInternals.cacheKeyFor(context)}`;
    await store.setIfAbsent(fingerprintKey, '1', 20);

    const brief = await service.getBrief('viewer', 'other');
    expect(brief.source).toBe('rules');
    expect(brief.summary).toBe(rules.summary);
    expect(completion).not.toHaveBeenCalled();
  });

  it('refuses to call the model once the daily quota is spent', async () => {
    const completion = vi.fn().mockResolvedValue({ text: goodJson, model: 'test-model' });
    const service = makeService(completion);
    const now = new Date('2026-12-28T10:00:00Z');

    for (let i = 0; i < env.AI_BRIEF_DAILY_QUOTA; i += 1) {
      await consumeAiQuota('viewer', env.AI_BRIEF_DAILY_QUOTA, now);
    }

    await expect(service.getBrief('viewer', 'other')).rejects.toThrow('AI_QUOTA_EXCEEDED');
    expect(completion).not.toHaveBeenCalled();
  });
});

describe('parseBrief', () => {
  it('accepts JSON wrapped in a markdown fence', () => {
    const parsed = parseBrief('```json\n' + goodJson + '\n```');
    expect(parsed?.headline).toContain('tidy');
  });

  it('rejects answers missing required fields', () => {
    expect(parseBrief(JSON.stringify({ headline: 'h', summary: 's' }))).toBeNull();
    expect(parseBrief('')).toBeNull();
  });
});
