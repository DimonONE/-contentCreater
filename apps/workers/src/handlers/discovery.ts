/**
 * worker-discovery (ТЗ 6.1): поиск и скоринг кандидатов, дедуп, запись
 * source_video в DISCOVERED. Учёт квоты YouTube в Redis с дневным бюджетом.
 */
import { prisma } from '@content-move/db';
import {
  addYoutubeQuota,
  getYoutubeQuota,
  loadSettings,
  type WorkerContext,
} from '@content-move/queue';
import {
  ChannelScope,
  ErrorCode,
  findAllowedChannel,
  JobType,
  Platform,
  Queue,
  RightsStatus,
  scoreCandidate,
  SourceStatus,
  WorkerError,
  asWorkerError,
  type CandidateVideo,
} from '@content-move/shared';
import { getDiscoveryProvider } from '@content-move/providers';
import { enqueue } from '../runtime.js';
import { logger } from '../logger.js';

function datePt(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
}

export async function handleDiscovery(ctx: WorkerContext): Promise<void> {
  const rule = await prisma.discoveryRule.findUnique({ where: { id: ctx.msg.entityId } });
  if (!rule) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'правило не найдено');

  const settings = await loadSettings();
  await ctx.progress('search', 10);

  // Белый список: источники с этих каналов получают права автоматически;
  // при охвате «allowed» ищем только по ним.
  const allowed = await prisma.allowedChannel.findMany({ where: { platform: rule.platform } });
  const scoped = rule.channelScope === ChannelScope.ALLOWED;
  if (scoped && allowed.length === 0) {
    logger.warn({ ruleId: rule.id }, 'правило «только разрешённые каналы», но белый список пуст — пропуск');
    await prisma.discoveryRule.update({ where: { id: rule.id }, data: { lastRunAt: new Date() } });
    await ctx.progress('done', 100, 'белый список каналов пуст');
    return;
  }

  const provider = getDiscoveryProvider(rule.platform);
  const discoveryCtx = {
    spendQuota: async (units: number) => {
      if (rule.platform !== Platform.YOUTUBE) return;
      const used = await getYoutubeQuota(datePt());
      if (used + units > settings.discovery.youtubeSearchDailyQuota) {
        throw WorkerError.fatal(
          ErrorCode.QUOTA_EXCEEDED,
          `Дневной бюджет квоты YouTube исчерпан (${used}/${settings.discovery.youtubeSearchDailyQuota})`,
        );
      }
      await addYoutubeQuota(units, datePt());
    },
    remainingQuota: async () =>
      settings.discovery.youtubeSearchDailyQuota - (await getYoutubeQuota(datePt())),
  };

  let candidates: CandidateVideo[];
  try {
    candidates = await provider.search(
      {
        platform: rule.platform,
        keywords: rule.keywords,
        region: rule.region,
        language: rule.language,
        minViews: rule.minViews,
        maxAgeDays: rule.maxAgeDays,
        minDurationS: rule.minDurationS,
        maxDurationS: rule.maxDurationS,
        licenseFilter: rule.licenseFilter,
        ...(scoped ? { channelIds: allowed.map((a) => a.channelId) } : {}),
      },
      discoveryCtx,
    );
  } catch (e) {
    if (asWorkerError(e)?.code === ErrorCode.QUOTA_EXCEEDED) {
      logger.warn('правило пропущено: бюджет квоты исчерпан');
      return; // не ошибка пайплайна — просто пропуск
    }
    throw e;
  }

  await ctx.progress('filter+score', 50);
  const now = new Date();
  const blacklist = new Set(settings.discovery.channelBlacklist);
  let saved = 0;

  for (const c of candidates) {
    const ageDays = (now.getTime() - new Date(c.publishedAt).getTime()) / 86_400_000;
    if (c.views < rule.minViews) continue;
    if (ageDays > rule.maxAgeDays) continue;
    if (c.durationS < rule.minDurationS || c.durationS > rule.maxDurationS) continue;
    if (blacklist.has(c.channelId)) continue;

    const score = scoreCandidate(
      {
        views: c.views,
        likes: c.likes,
        comments: c.comments,
        publishedAt: new Date(c.publishedAt),
        hasSpeech: c.hasSpeech,
        now,
      },
      settings.discovery.scoringWeights,
    );

    // Права автоматически: канал из белого списка или Creative Commons (ТЗ 2).
    const allowedChannel = findAllowedChannel(allowed, c);
    const rights = allowedChannel
      ? allowedChannel.rightsStatus
      : c.isCreativeCommons
        ? RightsStatus.CREATIVE_COMMONS
        : RightsStatus.UNKNOWN;
    const rightsNote = allowedChannel
      ? `Канал в белом списке${allowedChannel.note ? `: ${allowedChannel.note}` : ''}`
      : c.isCreativeCommons
        ? `Creative Commons (CC BY), автор: ${c.channelName}. Требуется атрибуция.`
        : undefined;
    const autoApprovable = rule.autoApprove && rights !== RightsStatus.UNKNOWN;

    await prisma.$transaction(async (tx) => {
      const existing = await tx.sourceVideo.findUnique({
        where: { platform_externalId: { platform: c.platform, externalId: c.externalId } },
      });
      if (existing) return; // дедуп по (platform, external_id)

      const src = await tx.sourceVideo.create({
        data: {
          platform: c.platform,
          externalId: c.externalId,
          url: c.url,
          title: c.title,
          channelName: c.channelName,
          channelId: c.channelId,
          views: BigInt(c.views),
          likes: BigInt(c.likes),
          comments: BigInt(c.comments),
          durationS: c.durationS,
          publishedAt: new Date(c.publishedAt),
          score,
          hasSpeech: c.hasSpeech,
          rightsStatus: rights,
          rightsNote,
          status: autoApprovable ? SourceStatus.APPROVED : SourceStatus.DISCOVERED,
          ruleId: rule.id,
        },
      });
      if (autoApprovable) {
        await enqueue(tx, Queue.SOURCE_DOWNLOAD, JobType.DOWNLOAD, 'source', src.id);
      }
      saved += 1;
    });
  }

  await prisma.discoveryRule.update({ where: { id: rule.id }, data: { lastRunAt: now } });
  await ctx.progress('done', 100, `найдено ${saved}`);
  logger.info({ ruleId: rule.id, saved, found: candidates.length }, 'discovery завершён');
}
