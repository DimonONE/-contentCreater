/**
 * Zod-схемы DTO для REST API (ТЗ 9). Одни схемы на фронте и бэке.
 */
import { z } from 'zod';
import {
  ChannelScope,
  CropMode,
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

export const patchClipDto = z.object({
  status: z.enum(['APPROVED', 'DISCARDED']).optional(),
  startMs: z.number().int().nonnegative().optional(),
  endMs: z.number().int().positive().optional(),
  title: z.string().max(100).optional(),
  hookText: z.string().max(120).optional(),
  cropMode: z.nativeEnum(CropMode).optional(),
});
export type PatchClipDto = z.infer<typeof patchClipDto>;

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
  status: z.literal('CANCELLED').optional(),
});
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
