/**
 * Схема настроек оператора (ТЗ 10.2) со значениями по умолчанию.
 * Одни схемы на фронте и бэке. Настройки хранятся в таблице settings (JSONB)
 * и кэшируются в Redis; меняются без рестарта (инвалидация при PUT /settings).
 */
import { z } from 'zod';
import { CropMode, DubMode, Language, MusicMood } from './enums.js';

const timeWindow = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

/** Окна публикации по дням недели (0 = воскресенье … 6 = суббота). */
export const scheduleWindowsSchema = z.object({
  mon: z.array(timeWindow),
  tue: z.array(timeWindow),
  wed: z.array(timeWindow),
  thu: z.array(timeWindow),
  fri: z.array(timeWindow),
  sat: z.array(timeWindow),
  sun: z.array(timeWindow),
});
export type ScheduleWindows = z.infer<typeof scheduleWindowsSchema>;

const defaultWindows: ScheduleWindows = {
  mon: ['09:00', '13:00', '19:00'],
  tue: ['09:00', '13:00', '19:00'],
  wed: ['09:00', '13:00', '19:00'],
  thu: ['09:00', '13:00', '19:00'],
  fri: ['09:00', '13:00', '19:00'],
  sat: ['09:00', '13:00', '19:00'],
  sun: ['09:00', '13:00', '19:00'],
};

export const publishingSettingsSchema = z.object({
  windows: scheduleWindowsSchema.default(defaultWindows),
  maxPostsPerDay: z.number().int().positive().default(3),
  minIntervalMinutes: z.number().int().nonnegative().default(120),
  jitterMinutes: z.number().int().nonnegative().default(10),
  autoScheduleReadyClips: z.boolean().default(true),
  youtubeNativeSchedule: z.boolean().default(false),
  uploadLeadMinutes: z.number().int().nonnegative().default(60),
  maxDelayMinutes: z.number().int().nonnegative().default(30),
  maxClipsPerSourcePerDay: z.number().int().positive().default(2),
  descriptionTemplate: z
    .string()
    .default('{title}\n\n{hashtags}\n\nИсточник: {source_author} — {source_url}'),
  defaultPrivacy: z.enum(['PUBLIC', 'PRIVATE', 'UNLISTED']).default('PUBLIC'),
});

export const clippingSettingsSchema = z.object({
  clipMinSeconds: z.number().int().positive().default(10),
  clipMaxSeconds: z.number().int().positive().default(15),
  clipsPerVideo: z.number().int().positive().default(5),
  minAiScore: z.number().int().min(0).max(100).default(60),
  cropMode: z.nativeEnum(CropMode).default(CropMode.BLUR_FILL),
  subtitles: z.boolean().default(true),
  subtitleStyle: z.string().default('word-by-word-large'),
  hookText: z.boolean().default(true),
  logoKey: z.string().nullable().default(null),
});

/** Фоновая музыка (библиотека треков с лицензией, см. music_tracks). */
export const musicSettingsSchema = z.object({
  // Выключено по умолчанию: клип без явного выбора трека рендерится без музыки.
  enabled: z.boolean().default(false),
  defaultMood: z.nativeEnum(MusicMood).default(MusicMood.EPIC),
  // Громкость музыки под звуком клипа (dB) и в режиме «только музыка».
  duckVolumeDb: z.number().min(-40).max(0).default(-12),
  replaceVolumeDb: z.number().min(-20).max(0).default(-3),
  fadeOutS: z.number().min(0).max(10).default(2),
});

export const dubbingSettingsSchema = z.object({
  targetLanguages: z.array(z.nativeEnum(Language)).default([Language.RU, Language.EN]),
  // По умолчанию — voiceover (бесплатный локальный TTS, ТЗ п.4). Для ElevenLabs
  // Dubbing переключите на 'dubbing' и задайте DUB_PROVIDER=elevenlabs.
  mode: z.nativeEnum(DubMode).default(DubMode.VOICEOVER),
  voiceoverVoiceId: z.string().nullable().default(null),
  keepBackgroundMusic: z.boolean().default(true),
  monthlyBudgetMinutes: z.number().int().nonnegative().default(600),
});

export const discoverySettingsSchema = z.object({
  youtubeSearchDailyQuota: z.number().int().positive().default(3000),
  tiktokProvider: z.string().default('mock'),
  tiktokApiKey: z.string().default(''),
  scoringWeights: z
    .object({
      views: z.number().default(1),
      viewsPerDay: z.number().default(1),
      engagement: z.number().default(1),
      hasSpeech: z.number().default(1),
    })
    .default({ views: 1, viewsPerDay: 1, engagement: 1, hasSpeech: 1 }),
  channelBlacklist: z.array(z.string()).default([]),
});

export const automationSettingsSchema = z.object({
  autoApproveSources: z.boolean().default(false),
  autoApproveClips: z.boolean().default(false),
});

export const systemSettingsSchema = z.object({
  maxAttempts: z.number().int().positive().default(3),
  retentionDays: z.number().int().positive().default(14),
  concurrency: z
    .object({
      download: z.number().int().positive().default(2),
      analyze: z.number().int().positive().default(2),
      render: z.number().int().positive().default(1),
      dub: z.number().int().positive().default(3),
      publish: z.number().int().positive().default(2),
    })
    .default({ download: 2, analyze: 2, render: 1, dub: 3, publish: 2 }),
});

/** Ежедневная пачка мемов; dailyCount 0 — выключено. */
export const memesSettingsSchema = z.object({
  dailyCount: z.number().int().min(0).max(6).default(6),
  lang: z.enum(['ru', 'en']).default('ru'),
  time: timeWindow.default('08:00'),
  timezone: z
    .string()
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Неизвестный часовой пояс')
    .default('Europe/Prague'),
});
export type MemesSettings = z.infer<typeof memesSettingsSchema>;

export const settingsSchema = z.object({
  publishing: publishingSettingsSchema.default({}),
  clipping: clippingSettingsSchema.default({}),
  music: musicSettingsSchema.default({}),
  dubbing: dubbingSettingsSchema.default({}),
  discovery: discoverySettingsSchema.default({}),
  memes: memesSettingsSchema.default({}),
  automation: automationSettingsSchema.default({}),
  system: systemSettingsSchema.default({}),
  // Блокировка обработки без подтверждённых прав — всегда, не отключается (ТЗ 10.2).
  rightsBlockingEnabled: z.literal(true).default(true),
});

export type Settings = z.infer<typeof settingsSchema>;
export type PublishingSettings = z.infer<typeof publishingSettingsSchema>;
export type ClippingSettings = z.infer<typeof clippingSettingsSchema>;
export type DubbingSettings = z.infer<typeof dubbingSettingsSchema>;
export type DiscoverySettings = z.infer<typeof discoverySettingsSchema>;
export type SystemSettings = z.infer<typeof systemSettingsSchema>;

/** Полные настройки по умолчанию. */
export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({});
