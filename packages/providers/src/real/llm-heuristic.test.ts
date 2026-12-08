import { describe, expect, it } from 'vitest';
import { alignToSentences } from './llm-heuristic.js';

// Реплики «Tears of Steel» вокруг проблемного клипа (мс).
const segs = [
  { startMs: 24490, endMs: 26790 },
  { startMs: 27330, endMs: 29890 },
  { startMs: 30430, endMs: 34250 }, // «Why don't you just admit… robot hand?»
  { startMs: 34610, endMs: 37450 },
  { startMs: 37450, endMs: 39370 },
  { startMs: 39510, endMs: 42430 },
  { startMs: 42430, endMs: 44850 },
];
const T = 734_000;

describe('alignToSentences', () => {
  it('начало в хвосте реплики → начало этой реплики', () => {
    const r = alignToSentences(segs, 33850, 46500, 10_000, 15_000, T);
    expect(r.startMs).toBe(30430 - 150); // с начала «Why don't you…»
  });

  it('конец — по концу реплики, длина не больше max + 3 с', () => {
    const r = alignToSentences(segs, 33850, 46500, 10_000, 15_000, T);
    expect(segs.some((s) => s.endMs + 250 === r.endMs)).toBe(true);
    expect(r.endMs - r.startMs).toBeLessThanOrEqual(18_000 + 400);
    expect(r.endMs - r.startMs).toBeGreaterThanOrEqual(10_000);
  });

  it('начало в паузе — к ближайшей следующей реплике', () => {
    const r = alignToSentences(segs, 26900, 40000, 10_000, 15_000, T);
    expect(r.startMs).toBe(27330 - 150);
  });

  it('без реплик окно не меняется', () => {
    expect(alignToSentences([], 1000, 13000, 10_000, 15_000, T)).toEqual({ startMs: 1000, endMs: 13000 });
  });
});
