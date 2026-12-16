/**
 * Zod-схемы DTO для REST API (ТЗ 9). Одни схемы на фронте и бэке.
 */
import { z } from 'zod';
import {
  ChannelScope,
  CropMode,
  MusicLicense,
  MusicMix,
  MusicMood,
  Language,
  LicenseFilter,
  Platform,
  Privacy,
  RightsStatus,
} from './enums.js';

export const loginDto = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export type LoginDto = z.infer<typeof loginDto>;

export const createDiscoveryRuleDto = z.object({
  name: z.string().min(1),
  platform: z.nativeEnum(Platform),
  keywords: z.array(z.string()).default([]),
  region: z.string().default('US'),
  language: z.string().default('en'),
  minViews: z.number().int().nonnegative().default(10_000_000),
  maxAgeDays: z.number().int().positive().default(365),
  minDurationS: z.number().int().positive().default(60),
  maxDurationS: z.number().int().positive().default(3600),
  licenseFilter: z.nativeEnum(LicenseFilter).default(LicenseFilter.ANY),
  channelScope: z.nativeEnum(ChannelScope).default(ChannelScope.ANY),
  cron: z.string().default('0 */6 * * *'),
  autoApprove: z.boolean().default(false),
  enabled: z.boolean().default(true),
});
export type CreateDiscoveryRuleDto = z.infer<typeof createDiscoveryRuleDto>;
export const updateDiscoveryRuleDto = createDiscoveryRuleDto.partial();

export const createSourceDto = z
  .object({
    url: z.string().url().optional(),
    rightsStatus: z.nativeEnum(RightsStatus).optional(),
    rightsNote: z.string().optional(),
  })
  .refine((v) => v.url !== undefined, { message: 'url обязателен (или загрузите файл)' });
export type CreateSourceDto = z.infer<typeof createSourceDto>;

export const patchSourceDto = z.object({
  status: z.enum(['APPROVED', 'REJECTED']).optional(),
  rightsStatus: z.nativeEnum(RightsStatus).optional(),
  rightsNote: z.string().optional(),
  rightsProofKey: z.string().optional(),
});
export type PatchSourceDto = z.infer<typeof patchSourceDto>;

/** Пакетное одобрение/права на экране «Источники». */
export const bulkSourceDto = z.object({
  ids: z.array(z.string()).min(1),
  status: z.enum(['APPROVED', 'REJECTED']).optional(),
  rightsStatus: z.nativeEnum(RightsStatus).optional(),
  rightsNote: z.string().optional(),
});
export type BulkSourceDto = z.infer<typeof bulkSourceDto>;

/** Права, которые можно выдать каналу из белого списка (UNKNOWN/REJECTED — нет смысла). */
export const GRANTABLE_RIGHTS = [
  RightsStatus.AUTHOR_PERMISSION,
  RightsStatus.LICENSED,
  RightsStatus.OWN,
] as const;

export const createAllowedChannelDto = z.object({
  platform: z.nativeEnum(Platform),
  /** Ссылка на канал, @handle или ID */
  channel: z.string().min(1),
  rightsStatus: z.enum(GRANTABLE_RIGHTS).default(RightsStatus.AUTHOR_PERMISSION),
  note: z.string().max(1000).optional(),
});
export type CreateAllowedChannelDto = z.infer<typeof createAllowedChannelDto>;

export const patchAllowedChannelDto = z.object({
  rightsStatus: z.enum(GRANTABLE_RIGHTS).optional(),
  note: z.string().max(1000).optional(),
});

export const createMusicTrackDto = z.object({
  title: z.string().min(1).max(200),
  artist: z.string().min(1).max(200),
  license: z.nativeEnum(MusicLicense),
  sourceUrl: z.string().url().optional(),
  mood: z.nativeEnum(MusicMood).default(MusicMood.EPIC),
  bpm: z.number().int().min(40).max(240).optional(),
  /** Прямая ссылка на аудиофайл — сервер скачает сам (иначе загрузка файлом). */
  fileUrl: z.string().url().optional(),
});
export type CreateMusicTrackDto = z.infer<typeof createMusicTrackDto>;

export const patchMusicTrackDto = z.object({
  bpm: z.number().int().min(40).max(240).nullable().optional(),
  title: z.string().min(1).max(200).optional(),
  artist: z.string().min(1).max(200).optional(),
  mood: z.nativeEnum(MusicMood).optional(),
  enabled: z.boolean().optional(),
});

export const patchClipDto = z.object({
  status: z.enum(['APPROVED', 'DISCARDED']).optional(),
  startMs: z.number().int().nonnegative().optional(),
  endMs: z.number().int().positive().optional(),
  title: z.string().max(100).optional(),
  hookText: z.string().max(120).optional(),
  cropMode: z.nativeEnum(CropMode).optional(),
  /** auto | none | id трека */
  music: z.string().min(1).max(64).optional(),
  musicMix: z.nativeEnum(MusicMix).optional(),
});
export type PatchClipDto = z.infer<typeof patchClipDto>;

/** Эдит: быстрая нарезка динамичных моментов источника под музыку. */
export const createMontageDto = z.object({
  sourceVideoId: z.string(),
  targetS: z.number().int().min(10).max(60).default(30),
  music: z.string().min(1).max(64).default('auto'),
  musicMix: z.nativeEnum(MusicMix).default(MusicMix.DUCK),
  cropMode: z.nativeEnum(CropMode).default(CropMode.CENTER_CROP),
  title: z.string().max(100).default('Эдит'),
  hookText: z.string().max(120).default(''),
});
export type CreateMontageDto = z.infer<typeof createMontageDto>;

/** «Создать видео»: ссылка или скачанный источник + что из него сделать. */
export const createVideoDto = z
  .object({
    url: z.string().url().optional(),
    sourceId: z.string().optional(),
    /** montage — эдит из ярких моментов; auto — система предложит клипы; manual — фрагмент вручную */
    kind: z.enum(['montage', 'auto', 'manual']).default('montage'),
    /** Оператор подтверждает права/лицензию — иначе ролик готовится, но не публикуется */
    licensed: z.boolean().default(false),
    montage: createMontageDto.omit({ sourceVideoId: true }).default({}),
  })
  .refine((v) => Boolean(v.url) !== Boolean(v.sourceId), { message: 'Укажите ссылку или выберите скачанное видео' });
export type CreateVideoDto = z.infer<typeof createVideoDto>;

export const createManualClipDto = z.object({
  sourceVideoId: z.string(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  title: z.string().max(100).default('Клип'),
  hookText: z.string().max(120).default(''),
});
export type CreateManualClipDto = z.infer<typeof createManualClipDto>;

export const createPublicationDto = z.object({
  clipVariantId: z.string(),
  platformAccountId: z.string().optional(),
  scheduledAt: z.string().datetime().optional(),
  slot: z.literal('next').optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  hashtags: z.array(z.string()).optional(),
  privacy: z.nativeEnum(Privacy).optional(),
});
export type CreatePublicationDto = z.infer<typeof createPublicationDto>;

export const patchPublicationDto = z.object({
  scheduledAt: z.string().datetime().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  hashtags: z.array(z.string()).optional(),
  /** CANCELLED — отмена; DRAFT — снять с расписания (время сохраняется); SCHEDULED — вернуть. */
  status: z.enum(['CANCELLED', 'DRAFT', 'SCHEDULED']).optional(),
});
/**
 * Экран «Опубликовать в TikTok» (правила Direct Post): приватность выбирает пользователь
 * из creator_info (без значения по умолчанию), взаимодействия выключены по умолчанию,
 * раскрытие рекламы — «Ваш бренд» / «Брендированный контент», явное согласие.
 */
export const tiktokPostDto = z
  .object({
    caption: z.string().max(2200),
    /** direct — сразу в профиль; inbox — во входящие TikTok, музыку и видимость выбирают там (мемы) */
    mode: z.enum(['direct', 'inbox']).default('direct'),
    /** Мемы: TikTok сам добавит рекомендованную музыку */
    autoMusic: z.boolean().default(true),
    privacyLevel: z.string(),
    allowComment: z.boolean(),
    allowDuet: z.boolean(),
    allowStitch: z.boolean(),
    disclose: z.boolean(),
    brandOrganic: z.boolean(),
    brandedContent: z.boolean(),
    /** null — опубликовать сейчас; ISO — в это время */
    publishAt: z.string().datetime().nullable(),
  })
  .refine((v) => v.mode === 'inbox' || v.privacyLevel, { message: 'Выберите, кто может смотреть публикацию' })
  .refine((v) => !v.disclose || v.brandOrganic || v.brandedContent, {
    message: 'Укажите, что продвигает контент: ваш бренд, сторонний бренд или оба',
  })
  .refine((v) => !(v.disclose && v.brandedContent && v.privacyLevel === 'SELF_ONLY'), {
    message: 'Брендированный контент нельзя публиковать с видимостью «Только я»',
  });
export type TiktokPostDto = z.infer<typeof tiktokPostDto>;

export interface TiktokPostSettings {
  mode?: 'direct' | 'inbox';
  autoMusic?: boolean;
  privacyLevel: string;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  brandOrganic: boolean;
  brandedContent: boolean;
  consentAt: string;
}

export type PatchPublicationDto = z.infer<typeof patchPublicationDto>;

export const cursorQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

export interface DashboardSummary {
  stages: Record<string, number>;
  postsToday: number;
  postsTomorrow: number;
  errors24h: number;
  youtubeQuota: { used: number; budget: number };
  elevenlabsBudget: { usedMinutes: number; budgetMinutes: number };
  queues: { name: string; messages: number; consumers: number }[];
}
