/**
 * Эдит: быстрая нарезка самых динамичных моментов источника под музыку.
 * Чистые функции — выбор шотов по анализу динамики (громкость + смены сцен).
 */

export interface SourceAnalysis {
  /** Шаг сетки громкости, мс */
  stepMs: number;
  /** Громкость (RMS, dBFS) на каждый шаг; тишина ≈ −90 */
  loudDb: number[];
  /** Моменты смены сцены, мс */
  scenesMs: number[];
}

export interface Segment {
  startMs: number;
  endMs: number;
}

const MIN_SHOT_MS = 1200;
const MAX_SHOT_MS = 2600;
const DEFAULT_SHOT_MS = 2000;

/**
 * Длина шота: целое число долей такта (склейки попадают в бит, если трек начинается
 * с сильной доли), в пределах 1.2–2.6 с. Без BPM — 2 с.
 */
export function shotLengthMs(bpm?: number | null): number {
  if (!bpm || bpm < 40 || bpm > 240) return DEFAULT_SHOT_MS;
  const beat = 60_000 / bpm;
  for (const beats of [4, 2, 8, 1]) {
    const ms = beat * beats;
    if (ms >= MIN_SHOT_MS && ms <= MAX_SHOT_MS) return Math.round(ms);
  }
  return DEFAULT_SHOT_MS;
}

/** Оценка окна [t, t+len): средняя громкость + бонус за смены сцен внутри (динамика монтажа). */
function windowScore(a: SourceAnalysis, t: number, len: number): number {
  const from = Math.floor(t / a.stepMs);
  const to = Math.max(from + 1, Math.ceil((t + len) / a.stepMs));
  const vals = a.loudDb.slice(from, to).map((v) => (Number.isFinite(v) ? Math.max(v, -90) : -90));
  if (vals.length === 0) return -Infinity;
  const loud = vals.reduce((s, v) => s + v, 0) / vals.length;
  // Почти тишина (титры, паузы) — не эпик.
  if (loud < -50) return -Infinity;
  const cuts = a.scenesMs.filter((s) => s > t && s < t + len).length;
  return loud + 4 * Math.min(cuts, 3);
}

/**
 * Шоты для эдита длиной ~targetMs:
 *  - кандидаты — сразу после смен сцен (шот не начинается посреди плана) и сетка каждые 0.5 с;
 *  - пропускаем первые 2 с и последние 10 % (заставки, титры);
 *  - жадно берём лучшие, не ближе minGap друг к другу (без повторов одного плана);
 *  - первым — самый сильный (хук), остальные — по ходу сюжета.
 */
export function planMontage(a: SourceAnalysis, durationMs: number, targetMs: number, shotMs: number): Segment[] {
  const count = Math.max(1, Math.round(targetMs / shotMs));
  const lo = 2000;
  const hi = durationMs * 0.9 - shotMs;
  if (hi <= lo) return [];

  const starts = new Set<number>();
  for (const s of a.scenesMs) if (s + 80 >= lo && s + 80 <= hi) starts.add(s + 80);
  for (let t = lo; t <= hi; t += 500) starts.add(t);

  const scored = [...starts]
    .map((t) => ({ t, score: windowScore(a, t, shotMs) }))
    .filter((c) => Number.isFinite(c.score))
    .sort((x, y) => y.score - x.score);

  const minGap = shotMs * 1.5;
  const picked: { t: number; score: number }[] = [];
  for (const c of scored) {
    if (picked.length >= count) break;
    if (picked.every((p) => Math.abs(p.t - c.t) >= minGap)) picked.push(c);
  }
  if (picked.length === 0) return [];

  const [hook, ...rest] = picked; // picked отсортирован по силе: первый — сильнейший
  const ordered = [hook!, ...rest.sort((x, y) => x.t - y.t)];
  return ordered.map((p) => ({ startMs: Math.round(p.t), endMs: Math.round(p.t + shotMs) }));
}
