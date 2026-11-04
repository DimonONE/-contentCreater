/**
 * Доменные типы, общие для провайдеров, воркеров и API.
 */
import { z } from 'zod';
import { Language, Platform } from './enums.js';

/** Кандидат из поиска (DiscoveryProvider.search). */
export const candidateVideoSchema = z.object({
  platform: z.nativeEnum(Platform),
  externalId: z.string(),
  url: z.string(),
  title: z.string(),
  channelName: z.string(),
  channelId: z.string(),
  views: z.number().int().nonnegative(),
  likes: z.number().int().nonnegative().default(0),
  comments: z.number().int().nonnegative().default(0),
  durationS: z.number().int().positive(),
  publishedAt: z.string(), // ISO
  isCreativeCommons: z.boolean().default(false),
  hasSpeech: z.boolean().default(true),
  thumbnailUrl: z.string().optional(),
});
export type CandidateVideo = z.infer<typeof candidateVideoSchema>;

/** Слово с таймкодом (STT, уровень слов). */
export const wordSchema = z.object({
  text: z.string(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  speaker: z.string().optional(),
});
export type Word = z.infer<typeof wordSchema>;

export const transcriptSegmentSchema = z.object({
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  text: z.string(),
  speaker: z.string().optional(),
  words: z.array(wordSchema).default([]),
});
export type TranscriptSegment = z.infer<typeof transcriptSegmentSchema>;

export const transcriptResultSchema = z.object({
  language: z.nativeEnum(Language).or(z.string()),
  segments: z.array(transcriptSegmentSchema),
});
export type TranscriptResult = z.infer<typeof transcriptResultSchema>;

/** Яркий момент от LLM (ТЗ 6.3) — строгий JSON, валидируется zod. */
export const clipMomentSchema = z.object({
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  title: z.string().min(1).max(100),
  hookText: z.string().min(1).max(120),
  reason: z.string(),
  score: z.number().min(0).max(100),
});
export type ClipMoment = z.infer<typeof clipMomentSchema>;
export const clipMomentsSchema = z.array(clipMomentSchema);

/** Пики громкости / смены сцен (детекция в worker-analyze). */
export const sceneMarkerSchema = z.object({
  tMs: z.number().int().nonnegative(),
  kind: z.enum(['scene_cut', 'loud_peak']),
  intensity: z.number().optional(),
});
export type SceneMarker = z.infer<typeof sceneMarkerSchema>;

/** Метаданные медиа из ffprobe. */
export const mediaInfoSchema = z.object({
  durationS: z.number(),
  width: z.number().int(),
  height: z.number().int(),
  fps: z.number(),
  hasAudio: z.boolean(),
});
export type MediaInfo = z.infer<typeof mediaInfoSchema>;

/** Результат публикации (Publisher.publish). */
export interface PublishResult {
  externalId: string;
  url: string;
}
export interface PublishStatus {
  state: 'processing' | 'published' | 'failed';
  url?: string;
  /** ID опубликованного поста (у TikTok отличается от publish_id) */
  postId?: string;
  error?: string;
}
