/**
 * Бесплатный LLM-провайдер без внешних API (ТЗ п.4 «всё бесплатно»).
 * Поиск моментов — эвристика по транскрипту, сценам и пикам громкости.
 * Перевод — passthrough (для бесплатного перевода подключите LibreTranslate).
 * Метаданные — по шаблону.
 */
import { Language, type ClipMoment, type TranscriptSegment } from '@content-move/shared';
import type { GeneratedMeta, LlmProvider, MomentRequest } from '../types.js';

export class HeuristicLlmProvider implements LlmProvider {
  readonly name = 'heuristic';

  async findMoments(req: MomentRequest): Promise<ClipMoment[]> {
    const clipLenMs = ((req.clipMinS + req.clipMaxS) / 2) * 1000;
    const totalMs = req.durationS * 1000;

    // Кандидатные центры: пики громкости + смены сцен; если их мало — равномерно.
    const centers = req.scenes
      .filter((s) => s.kind === 'loud_peak' || s.kind === 'scene_cut')
      .map((s) => s.tMs);
    while (centers.length < req.clipsPerVideo) {
      const i = centers.length + 1;
      centers.push(Math.round((totalMs * i) / (req.clipsPerVideo + 1)));
    }

    const seen = new Set<number>();
    const moments: ClipMoment[] = [];
    for (const center of centers) {
      let startMs = Math.max(0, Math.round(center - clipLenMs / 2));
      let endMs = Math.min(totalMs, startMs + clipLenMs);
      if (endMs - startMs < req.clipMinS * 1000) continue;
      const bucket = Math.round(startMs / 1000);
      if (seen.has(bucket)) continue;
      seen.add(bucket);

      // Границы — по репликам: клип не начинается с хвоста фразы и не обрывает её.
      ({ startMs, endMs } = alignToSentences(req.segments, startMs, endMs, req.clipMinS * 1000, req.clipMaxS * 1000, totalMs));
      const text = excerpt(req.segments, startMs, endMs);
      // Оценка: больше речи + ближе к пику громкости → выше score.
      const density = Math.min(1, text.length / 120);
      const isPeak = req.scenes.some((s) => s.kind === 'loud_peak' && Math.abs(s.tMs - center) < 2000);
      const score = Math.round(55 + density * 30 + (isPeak ? 10 : 0));

      moments.push({
        startMs,
        endMs,
        title: text ? capitalize(text.split(/[.!?]/)[0]!.slice(0, 60)) : 'Яркий момент',
        hookText: text ? `«${text.slice(0, 40)}…»` : 'Смотри до конца',
        reason: isPeak ? 'Пик громкости и активная речь' : 'Смысловой фрагмент с речью',
        score: Math.min(100, score),
      });
      if (moments.length >= req.clipsPerVideo) break;
    }
    return moments.sort((a, b) => b.score - a.score);
  }

  async translate(text: string, targetLang: Language): Promise<string> {
    // Бесплатный перевод: подключите self-hosted LibreTranslate (LIBRETRANSLATE_URL).
    const url = process.env.LIBRETRANSLATE_URL;
    if (url) {
      try {
        const res = await fetch(`${url}/translate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: text, source: 'auto', target: targetLang, format: 'text' }),
        });
        if (res.ok) return ((await res.json()) as { translatedText: string }).translatedText;
      } catch {
        /* fallthrough */
      }
    }
    return text; // без переводчика оставляем исходный текст
  }

  async generateMeta(params: {
    title: string;
    targetLang: Language;
    sourceAuthor: string;
  }): Promise<GeneratedMeta> {
    const ru = params.targetLang === Language.RU;
    return {
      title: params.title.slice(0, 100),
      description: ru ? 'Смотри до конца! 🔥' : 'Watch till the end! 🔥',
      hashtags: ru ? ['#шортс', '#вирусное', '#топ'] : ['#shorts', '#viral', '#fyp'],
    };
  }
}

const SNAP_FORWARD_MS = 3000; // начало в паузе — до следующей реплики, если она близко
const LENGTH_TOLERANCE_MS = 3000; // ради целой фразы клип может быть чуть длиннее настройки
const PAD_START_MS = 150;
const PAD_END_MS = 250;
const HARD_MAX_MS = 60_000;

/**
 * Выравнивание окна клипа по репликам транскрипта: начало — на начало реплики,
 * конец — на конец реплики; длина в пределах [min, max + допуск] (лишние реплики в конце
 * отбрасываются). Без реплик рядом окно не меняется.
 */
export function alignToSentences(
  segments: { startMs: number; endMs: number }[],
  startMs: number,
  endMs: number,
  minMs: number,
  maxMs: number,
  totalMs: number,
): { startMs: number; endMs: number } {
  const segs = [...segments].sort((a, b) => a.startMs - b.startMs);
  if (segs.length === 0) return { startMs, endMs };
  const limit = Math.min(HARD_MAX_MS, maxMs + LENGTH_TOLERANCE_MS);

  let start = startMs;
  const inStart = segs.find((s) => s.startMs <= start && start < s.endMs);
  if (inStart) start = inStart.startMs;
  else {
    const next = segs.find((s) => s.startMs >= start);
    if (next && next.startMs - start <= SNAP_FORWARD_MS) start = next.startMs;
  }

  // Реплики, начинающиеся в окне; конец — по последней, что укладывается в лимит.
  const inside = segs.filter((s) => s.startMs >= start && s.startMs < Math.max(endMs, start + 1));
  let end = endMs;
  const fitting = inside.filter((s) => s.endMs - start <= limit);
  if (fitting.length) end = Math.max(...fitting.map((s) => s.endMs));
  else end = Math.min(endMs, start + limit);

  // Слишком коротко — добираем следующие реплики, пока в лимите.
  for (const s of segs) {
    if (end - start >= minMs) break;
    if (s.startMs >= end && s.endMs - start <= limit) end = s.endMs;
  }

  start = Math.max(0, start - PAD_START_MS);
  end = Math.min(totalMs, end + PAD_END_MS, start + HARD_MAX_MS);
  return { startMs: Math.round(start), endMs: Math.round(end) };
}

function excerpt(segments: TranscriptSegment[], startMs: number, endMs: number): string {
  return segments
    .filter((s) => s.endMs > startMs && s.startMs < endMs)
    .map((s) => s.text)
    .join(' ')
    .trim();
}

function capitalize(s: string): string {
  return s.length ? s[0]!.toUpperCase() + s.slice(1) : s;
}
