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
      const startMs = Math.max(0, Math.round(center - clipLenMs / 2));
      const endMs = Math.min(totalMs, startMs + clipLenMs);
      if (endMs - startMs < req.clipMinS * 1000) continue;
      const bucket = Math.round(startMs / 1000);
      if (seen.has(bucket)) continue;
      seen.add(bucket);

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
