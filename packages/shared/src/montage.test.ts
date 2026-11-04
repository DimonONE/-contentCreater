import { describe, expect, it } from 'vitest';
import { planMontage, shotLengthMs, type SourceAnalysis } from './montage.js';

/** 100 с источника: тихо, кроме «экшена» на 20–30 с и 60–70 с; титры с 90 с. */
function analysis(): SourceAnalysis {
  const loudDb = Array.from({ length: 200 }, (_, i) => {
    const t = i * 500;
    if ((t >= 20_000 && t < 30_000) || (t >= 60_000 && t < 70_000)) return -12;
    if (t >= 90_000) return -10; // громкие титры — должны отсекаться
    return -35;
  });
  return { stepMs: 500, loudDb, scenesMs: [21_000, 23_500, 26_000, 61_000, 64_000, 95_000] };
}

describe('shotLengthMs', () => {
  it('целое число долей в пределах 1.2–2.6 с', () => {
    expect(shotLengthMs(120)).toBe(2000); // 4 доли
    expect(shotLengthMs(90)).toBe(1333); // 2 доли (4 = 2.67 с — длинно)
    expect(shotLengthMs(null)).toBe(2000);
  });
});

describe('planMontage', () => {
  const segs = planMontage(analysis(), 100_000, 10_000, 2000);

  it('нужное число шотов заданной длины', () => {
    expect(segs).toHaveLength(5);
    expect(segs.every((s) => s.endMs - s.startMs === 2000)).toBe(true);
  });

  it('берёт громкие моменты, а не тишину и не титры', () => {
    for (const s of segs) {
      const inAction = (s.startMs >= 19_000 && s.endMs <= 31_000) || (s.startMs >= 59_000 && s.endMs <= 71_000);
      expect(inAction).toBe(true);
      expect(s.startMs).toBeLessThan(90_000);
    }
  });

  it('шоты не повторяют один план; после хука — по порядку', () => {
    const starts = segs.map((s) => s.startMs);
    for (let i = 0; i < starts.length; i += 1)
      for (let j = i + 1; j < starts.length; j += 1) expect(Math.abs(starts[i]! - starts[j]!)).toBeGreaterThanOrEqual(3000);
    const rest = starts.slice(1);
    expect([...rest].sort((a, b) => a - b)).toEqual(rest);
  });

  it('предпочитает начинать сразу после смены сцены', () => {
    expect(segs.some((s) => [21_080, 23_580, 26_080, 61_080, 64_080].includes(s.startMs))).toBe(true);
  });

  it('слишком короткий источник — пусто', () => {
    expect(planMontage(analysis(), 3000, 10_000, 2000)).toEqual([]);
  });
});
