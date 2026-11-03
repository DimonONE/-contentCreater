import { describe, expect, it } from 'vitest';
import { MockDiscoveryProvider, MockLlmProvider } from './mocks.js';

const ctx = { spendQuota: async () => {}, remainingQuota: async () => 3000 };
const rule = {
  platform: 'YOUTUBE',
  keywords: ['funny'],
  region: 'US',
  language: 'en',
  minViews: 10_000_000,
  maxAgeDays: 365,
  minDurationS: 60,
  maxDurationS: 1800,
  licenseFilter: 'any',
};

describe('MockDiscoveryProvider', () => {
  it('возвращает кандидатов с просмотрами ≥ min_views', async () => {
    const items = await new MockDiscoveryProvider().search(rule, ctx);
    expect(items.length).toBeGreaterThan(0);
    for (const it of items) expect(it.views).toBeGreaterThanOrEqual(rule.minViews);
  });
});

describe('MockLlmProvider.findMoments', () => {
  it('предлагает ≥ 3 клипа в заданном диапазоне длительности', async () => {
    const moments = await new MockLlmProvider().findMoments({
      segments: [],
      scenes: [],
      clipMinS: 10,
      clipMaxS: 15,
      clipsPerVideo: 5,
      durationS: 600,
    });
    expect(moments.length).toBeGreaterThanOrEqual(3);
    for (const m of moments) {
      const lenS = (m.endMs - m.startMs) / 1000;
      expect(lenS).toBeGreaterThanOrEqual(10);
      expect(lenS).toBeLessThanOrEqual(16);
    }
  });
});
