/**
 * Статусы и enum, общие для БД (Postgres enum через Prisma) и TypeScript.
 * Единственный источник истины — здесь; Prisma schema повторяет эти значения.
 */

export const Platform = {
  YOUTUBE: 'YOUTUBE',
  TIKTOK: 'TIKTOK',
} as const;
export type Platform = (typeof Platform)[keyof typeof Platform];

export const Language = {
  RU: 'ru',
  EN: 'en',
} as const;
export type Language = (typeof Language)[keyof typeof Language];
export const LANGUAGES: Language[] = [Language.RU, Language.EN];

/** Статус прав на источник. Публикация блокируется при UNKNOWN и REJECTED. */
export const RightsStatus = {
  UNKNOWN: 'UNKNOWN',
  OWN: 'OWN',
  LICENSED: 'LICENSED',
  CREATIVE_COMMONS: 'CREATIVE_COMMONS',
  AUTHOR_PERMISSION: 'AUTHOR_PERMISSION',
  REJECTED: 'REJECTED',
} as const;
export type RightsStatus = (typeof RightsStatus)[keyof typeof RightsStatus];

/** Статусы, при которых обработка/публикация запрещена (всегда, без переключателя). */
export const BLOCKING_RIGHTS: RightsStatus[] = [RightsStatus.UNKNOWN, RightsStatus.REJECTED];

/**
 * Публикация разрешена только с подтверждёнными правами (ТЗ 2) — проверяется на всех
 * уровнях: автоплан, создание/возврат публикации, «опубликовать сейчас», воркер.
 */
export function rightsConfirmed(status: RightsStatus): boolean {
  return !BLOCKING_RIGHTS.includes(status);
}

/**
 * Подготовка (загрузка, нарезка, рендер) — для всего, кроме явного «Нет прав»:
 * ролик можно собрать до получения лицензии и показать правообладателю.
 */
export function processingAllowed(status: RightsStatus): boolean {
  return status !== RightsStatus.REJECTED;
}

// ─── Стейт-машина источника ────────────────────────────────────────────────
export const SourceStatus = {
  DISCOVERED: 'DISCOVERED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  DOWNLOADING: 'DOWNLOADING',
  DOWNLOADED: 'DOWNLOADED',
  TRANSCRIBING: 'TRANSCRIBING',
  ANALYZING: 'ANALYZING',
  CLIPS_PROPOSED: 'CLIPS_PROPOSED',
  FAILED: 'FAILED',
} as const;
export type SourceStatus = (typeof SourceStatus)[keyof typeof SourceStatus];

// ─── Стейт-машина клипа ────────────────────────────────────────────────────
export const ClipStatus = {
  PROPOSED: 'PROPOSED',
  APPROVED: 'APPROVED',
  DISCARDED: 'DISCARDED',
  CUTTING: 'CUTTING',
  DUBBING: 'DUBBING',
  RENDERING: 'RENDERING',
  READY: 'READY',
  FAILED: 'FAILED',
} as const;
export type ClipStatus = (typeof ClipStatus)[keyof typeof ClipStatus];

// ─── Стейт-машина языкового варианта клипа ─────────────────────────────────
// DUBBING → READY живут на варианте (см. ТЗ 5).
export const ClipVariantStatus = {
  PENDING: 'PENDING',
  DUBBING: 'DUBBING',
  RENDERING: 'RENDERING',
  READY: 'READY',
  FAILED: 'FAILED',
} as const;
export type ClipVariantStatus = (typeof ClipVariantStatus)[keyof typeof ClipVariantStatus];

// ─── Стейт-машина публикации ───────────────────────────────────────────────
export const PublicationStatus = {
  DRAFT: 'DRAFT',
  SCHEDULED: 'SCHEDULED',
  QUEUED: 'QUEUED',
  UPLOADING: 'UPLOADING',
  PROCESSING: 'PROCESSING',
  PUBLISHED: 'PUBLISHED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type PublicationStatus = (typeof PublicationStatus)[keyof typeof PublicationStatus];

export const DubMode = {
  DUBBING: 'dubbing',
  VOICEOVER: 'voiceover',
  /** Без озвучки: у всех языковых версий исходная дорожка (голоса оригинала). */
  ORIGINAL: 'original',
} as const;
export type DubMode = (typeof DubMode)[keyof typeof DubMode];

export const CropMode = {
  CENTER_CROP: 'center_crop',
  BLUR_FILL: 'blur_fill',
  FIT_LETTERBOX: 'fit_letterbox',
} as const;
export type CropMode = (typeof CropMode)[keyof typeof CropMode];

export const LicenseFilter = {
  ANY: 'any',
  CREATIVE_COMMONS: 'creativeCommon',
} as const;
export type LicenseFilter = (typeof LicenseFilter)[keyof typeof LicenseFilter];

/** Лицензии треков фоновой музыки (без лицензии трек в библиотеку не попадает). */
export const MusicLicense = {
  CC0: 'CC0',
  CC_BY: 'CC-BY',
  PIXABAY: 'PIXABAY',
  OWN: 'OWN',
  LICENSED: 'LICENSED',
} as const;
export type MusicLicense = (typeof MusicLicense)[keyof typeof MusicLicense];
/** Лицензии, требующие указать автора в описании поста. */
export const ATTRIBUTION_LICENSES: string[] = [MusicLicense.CC_BY];

export const MusicMood = {
  EPIC: 'epic',
  DRIVE: 'drive',
  LYRICAL: 'lyrical',
  CALM: 'calm',
  FUNNY: 'funny',
} as const;
export type MusicMood = (typeof MusicMood)[keyof typeof MusicMood];

/** Как музыка сводится с клипом: под звуком (приглушение на речи) или вместо него. */
export const MusicMix = {
  DUCK: 'duck',
  REPLACE: 'replace',
} as const;
export type MusicMix = (typeof MusicMix)[keyof typeof MusicMix];

/** Охват правила поиска: все каналы или только белый список (allowed_channels). */
export const ChannelScope = {
  ANY: 'any',
  ALLOWED: 'allowed',
} as const;
export type ChannelScope = (typeof ChannelScope)[keyof typeof ChannelScope];

export const AccountStatus = {
  ACTIVE: 'ACTIVE',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED',
} as const;
export type AccountStatus = (typeof AccountStatus)[keyof typeof AccountStatus];

export const AuditMode = {
  PRIVATE_ONLY: 'PRIVATE_ONLY',
  PUBLIC: 'PUBLIC',
} as const;
export type AuditMode = (typeof AuditMode)[keyof typeof AuditMode];

export const Privacy = {
  PUBLIC: 'PUBLIC',
  PRIVATE: 'PRIVATE',
  UNLISTED: 'UNLISTED',
} as const;
export type Privacy = (typeof Privacy)[keyof typeof Privacy];

export const JobStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];

/** Классификация ошибок воркеров (ТЗ 7.1). */
export const ErrorKind = {
  RETRYABLE: 'retryable',
  FATAL: 'fatal',
} as const;
export type ErrorKind = (typeof ErrorKind)[keyof typeof ErrorKind];

export const ErrorCode = {
  RIGHTS_NOT_CONFIRMED: 'RIGHTS_NOT_CONFIRMED',
  IMAGE_FAILED: 'IMAGE_FAILED',
  DOWNLOAD_FAILED: 'DOWNLOAD_FAILED',
  INVALID_FILE: 'INVALID_FILE',
  STT_FAILED: 'STT_FAILED',
  LLM_FAILED: 'LLM_FAILED',
  RENDER_FAILED: 'RENDER_FAILED',
  DUB_FAILED: 'DUB_FAILED',
  BUDGET_EXCEEDED: 'BUDGET_EXCEEDED',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  TOKEN_REVOKED: 'TOKEN_REVOKED',
  UPLOAD_FAILED: 'UPLOAD_FAILED',
  SPAM_RISK: 'SPAM_RISK',
  ACTIVE_USER_CAP: 'ACTIVE_USER_CAP',
  UNAUDITED_PRIVATE_ONLY: 'UNAUDITED_PRIVATE_ONLY',
  TIMEOUT: 'TIMEOUT',
  UNKNOWN: 'UNKNOWN',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
