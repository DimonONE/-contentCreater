import { describe, expect, it } from 'vitest';
import { scoreCandidate } from './scoring.js';
import { canTransition, SOURCE_TRANSITIONS } from './state-machines.js';
import { SourceStatus } from './enums.js';

const equalWeights = { views: 1, viewsPerDay: 1, engagement: 1, hasSpeech: 1 };

describe('scoreCandidate', () => {
  it('ранжирует более просматриваемое видео выше', () => {
    const now = new Date('2026-01-10T00:00:00Z');
    const base = { likes: 1000, comments: 100, publishedAt: new Date('2026-01-01T00:00:00Z'), hasSpeech: true, now };
    const low = scoreCandidate({ ...base, views: 1_000_000 }, equalWeights);
    const high = scoreCandidate({ ...base, views: 500_000_000 }, equalWeights);
    expect(high).toBeGreaterThan(low);
  });

  it('держит score в диапазоне 0..100', () => {
    const s = scoreCandidate(
      { views: 2_000_000_000, likes: 10_000_000, comments: 1_000_000, publishedAt: new Date('2026-01-09T00:00:00Z'), hasSpeech: true, now: new Date('2026-01-10T00:00:00Z') },
      equalWeights,
    );
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThanOrEqual(100);
  });

  it('даёт бонус за наличие речи', () => {
    const base = { views: 10_000_000, likes: 1000, comments: 100, publishedAt: new Date('2026-01-01T00:00:00Z'), now: new Date('2026-01-10T00:00:00Z') };
    const withSpeech = scoreCandidate({ ...base, hasSpeech: true }, equalWeights);
    const noSpeech = scoreCandidate({ ...base, hasSpeech: false }, equalWeights);
    expect(withSpeech).toBeGreaterThan(noSpeech);
  });
});

describe('state machine', () => {
  it('разрешает DISCOVERED → APPROVED', () => {
    expect(canTransition(SOURCE_TRANSITIONS, SourceStatus.DISCOVERED, SourceStatus.APPROVED)).toBe(true);
  });
  it('запрещает DISCOVERED → DOWNLOADED', () => {
    expect(canTransition(SOURCE_TRANSITIONS, SourceStatus.DISCOVERED, SourceStatus.DOWNLOADED)).toBe(false);
  });
  it('позволяет из FAILED вернуться на шаг загрузки', () => {
    expect(canTransition(SOURCE_TRANSITIONS, SourceStatus.FAILED, SourceStatus.DOWNLOADING)).toBe(true);
  });
});
