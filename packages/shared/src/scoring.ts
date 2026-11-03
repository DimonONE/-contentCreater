/**
 * Скоринг кандидатов (ТЗ 6.1):
 *   score = w1·log10(views) + w2·views_per_day + w3·engagement_rate + w4·(есть речь)
 * Веса — из настроек (discovery.scoringWeights).
 */
import type { DiscoverySettings } from './settings.js';

export interface ScoreInput {
  views: number;
  likes: number;
  comments: number;
  publishedAt: Date;
  hasSpeech: boolean;
  now?: Date;
}

export function scoreCandidate(
  input: ScoreInput,
  weights: DiscoverySettings['scoringWeights'],
): number {
  const now = input.now ?? new Date();
  const ageDays = Math.max(1, (now.getTime() - input.publishedAt.getTime()) / 86_400_000);
  const views = Math.max(0, input.views);

  const logViews = Math.log10(views + 1);
  const viewsPerDay = views / ageDays;
  // Нормируем views_per_day в тот же диапазон, что и log10(views), чтобы веса были сопоставимы.
  const viewsPerDayNorm = Math.log10(viewsPerDay + 1);
  const engagement = views > 0 ? (input.likes + input.comments) / views : 0;
  const speechBonus = input.hasSpeech ? 1 : 0;

  const raw =
    weights.views * logViews +
    weights.viewsPerDay * viewsPerDayNorm +
    weights.engagement * (engagement * 10) +
    weights.hasSpeech * speechBonus;

  // Приводим к 0..100 (log10 от миллиардов ≈ 9–10).
  return Math.round(Math.min(100, Math.max(0, raw * 5)) * 100) / 100;
}
