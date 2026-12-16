/**
 * Автопланирование публикаций (ТЗ 6.6, 7.2). Клип в READY при включённом
 * автопланировании сразу получает публикации SCHEDULED в ближайшие свободные
 * слоты, иначе — DRAFT.
 *
 * Распределение: вариант клипа публикуется ровно в один аккаунт своего языка на
 * платформе; при нескольких аккаунтах — чередование (least-loaded).
 */
import { prisma } from '@content-move/db';
import { loadSettings, publishEvent } from '@content-move/queue';
import {
  BLOCKING_RIGHTS,
  ClipVariantStatus,
  Platform,
  PublicationStatus,
  musicAttribution,
  type Settings,
} from '@content-move/shared';
import { planSlot } from './plan-slots.js';
import { logger } from './logger.js';

const PLATFORMS: string[] = [Platform.YOUTUBE, Platform.TIKTOK];

export async function autoplanReadyVariants(now = new Date()): Promise<number> {
  const settings = await loadSettings();

  // READY-варианты без публикаций.
  const variants = await prisma.clipVariant.findMany({
    // Без подтверждённых прав в расписание не ставим: ролик ждёт лицензию (ТЗ 2).
    // Как только права проставят — подхватится здесь же (публикаций у варианта ещё нет).
    where: {
      status: ClipVariantStatus.READY,
      publications: { none: {} },
      clip: { source: { rightsStatus: { notIn: BLOCKING_RIGHTS } } },
    },
    include: { clip: { include: { source: true } } },
    take: 100,
  });

  let created = 0;
  for (const variant of variants) {
    for (const platform of PLATFORMS) {
      const account = await pickAccount(platform, variant.lang);
      if (!account) {
        logger.warn({ platform, lang: variant.lang }, 'нет аккаунта для языка — пропуск');
        continue;
      }

      const track = variant.musicTrackId ? await prisma.musicTrack.findUnique({ where: { id: variant.musicTrackId } }) : null;
      const meta = buildMeta(
        settings,
        variant.clip.title,
        variant.clip.hookText,
        variant.clip.source.channelName,
        variant.clip.source.url,
        variant.clip.source.rightsStatus,
        track ? musicAttribution(track) : null,
      );

      if (!settings.publishing.autoScheduleReadyClips) {
        await createDraft(variant.id, account.id, meta);
        created += 1;
        continue;
      }

      const existing = await prisma.publication.findMany({
        where: {
          platformAccountId: account.id,
          status: { in: [PublicationStatus.SCHEDULED, PublicationStatus.QUEUED] },
        },
        include: { variant: { include: { clip: true } } },
      });

      const slot = planSlot({
        now,
        timezone: account.timezone,
        windows: settings.publishing.windows,
        maxPostsPerDay: settings.publishing.maxPostsPerDay,
        minIntervalMinutes: settings.publishing.minIntervalMinutes,
        jitterMinutes: settings.publishing.jitterMinutes,
        maxClipsPerSourcePerDay: settings.publishing.maxClipsPerSourcePerDay,
        sourceId: variant.clip.sourceVideoId,
        existing: existing.map((p) => ({
          scheduledAt: p.scheduledAt ?? now,
          sourceId: p.variant?.clip.sourceVideoId ?? `meme:${p.memeId}`,
        })),
      });

      if (!slot) {
        await createDraft(variant.id, account.id, meta);
        created += 1;
        continue;
      }

      const pub = await prisma.publication.create({
        data: {
          clipVariantId: variant.id,
          platformAccountId: account.id,
          scheduledAt: slot,
          // TikTok (Direct Post): видимость и взаимодействия выбирает пользователь на экране
          // публикации — поэтому черновик с предложенным временем, а не сразу в расписание.
          status: platform === Platform.TIKTOK ? PublicationStatus.DRAFT : PublicationStatus.SCHEDULED,
          title: meta.title,
          description: meta.description,
          hashtags: meta.hashtags,
          privacy: forcedPrivacy(settings, account.auditMode),
        },
      });
      created += 1;
      await publishEvent({
        type: 'entity.status',
        entityType: 'publication',
        entityId: pub.id,
        from: 'DRAFT',
        to: pub.status,
        at: new Date().toISOString(),
      });
    }
  }
  if (created) logger.info({ created }, 'автопланирование: создано публикаций');
  return created;
}

/** Аккаунт нужного языка с наименьшей загрузкой предстоящих публикаций. */
async function pickAccount(platform: string, lang: string) {
  const accounts = await prisma.platformAccount.findMany({
    where: { platform: platform as Platform, language: lang, status: 'ACTIVE' },
  });
  if (accounts.length === 0) return null;
  const counts = await Promise.all(
    accounts.map((a) =>
      prisma.publication.count({
        where: {
          platformAccountId: a.id,
          status: { in: [PublicationStatus.SCHEDULED, PublicationStatus.QUEUED] },
        },
      }),
    ),
  );
  let best = 0;
  for (let i = 1; i < accounts.length; i += 1) if (counts[i]! < counts[best]!) best = i;
  return accounts[best]!;
}

interface Meta {
  title: string;
  description: string;
  hashtags: string[];
}

export function buildMeta(
  settings: Settings,
  title: string,
  _hook: string,
  sourceAuthor: string,
  sourceUrl: string,
  rightsStatus?: string,
  musicCredit?: string | null,
): Meta {
  const hashtags = ['#shorts', '#viral'];
  const description = settings.publishing.descriptionTemplate
    .replace('{title}', title)
    .replace('{hashtags}', hashtags.join(' '))
    .replace('{source_author}', sourceAuthor)
    .replace('{source_url}', sourceUrl);
  // Creative Commons (CC BY) требует атрибуции — даже если шаблон её не содержит (ТЗ 2).
  const needsAttribution = rightsStatus === 'CREATIVE_COMMONS' && !description.includes(sourceUrl);
  let full = needsAttribution ? `${description}\n\nАвтор: ${sourceAuthor} — ${sourceUrl} (CC BY)` : description;
  // Музыка под CC BY — атрибуция обязательна (ТЗ 2).
  if (musicCredit) full += `\n${musicCredit}`;
  return { title, description: full, hashtags };
}

/** Приватность: до аудита аккаунта — принудительно private (ТЗ 2, 10.2). */
function forcedPrivacy(settings: Settings, auditMode: string) {
  if (auditMode === 'PRIVATE_ONLY') return 'PRIVATE' as const;
  return settings.publishing.defaultPrivacy;
}

async function createDraft(variantId: string, accountId: string, meta: Meta): Promise<void> {
  await prisma.publication.create({
    data: {
      clipVariantId: variantId,
      platformAccountId: accountId,
      status: PublicationStatus.DRAFT,
      title: meta.title,
      description: meta.description,
      hashtags: meta.hashtags,
      privacy: 'PRIVATE',
    },
  });
}
