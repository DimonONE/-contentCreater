import { BadRequestException, ConflictException } from '@nestjs/common';
import { deletePrefix } from '@content-move/media';
import { prisma } from '@content-move/db';
import {
  getDiscoveryProvider,
  isMockPlatform,
  isMockUrl,
  resolveDirectMediaUrl,
  resolveViaYtDlp,
} from '@content-move/providers';
import {
  findAllowedChannel,
  JobStatus,
  JobType,
  Platform,
  processingAllowed,
  Queue,
  RightsStatus,
  scoreCandidate,
  SourceStatus,
} from '@content-move/shared';
import { enqueueJob } from './enqueue.js';

/**
 * Ставит загрузку, если источник одобрен, права не «Нет прав» и загрузка ещё не стоит в очереди.
 * Без лицензии ролик готовится, но публикация заблокирована до подтверждения прав.
 */
export async function startDownloadIfReady(id: string): Promise<void> {
  const src = await prisma.sourceVideo.findUnique({ where: { id } });
  if (!src || src.status !== SourceStatus.APPROVED || !processingAllowed(src.rightsStatus)) return;
  const pending = await prisma.job.findFirst({
    where: { entityId: id, type: JobType.DOWNLOAD, status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] } },
  });
  if (!pending) await enqueueJob(Queue.SOURCE_DOWNLOAD, JobType.DOWNLOAD, 'source', id);
}

/**
 * Источник по ссылке (YouTube, TikTok, прямой файл): метаданные, скоринг, права
 * (белый список / CC / указанные оператором). Повторная ссылка — тот же источник.
 */
export async function createSourceFromUrl(url: string, rightsStatusIn?: RightsStatus, rightsNoteIn?: string) {
    // Прямой файл — сразу; адреса заглушки — заглушкой; YouTube с ключом API на реальной
    // платформе — через API; остальное (в т.ч. YouTube без ключа) — метаданные через yt-dlp.
    const platform = url.includes('tiktok') ? Platform.TIKTOK : Platform.YOUTUBE;
    const viaApi = platform === Platform.YOUTUBE && Boolean(process.env.YOUTUBE_API_KEY) && !isMockPlatform(platform);
    const candidate =
      resolveDirectMediaUrl(url) ??
      (isMockUrl(url) || (isMockPlatform(platform) && !/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be|tiktok\.com|vm\.tiktok\.com)\//i.test(url))
        ? await getDiscoveryProvider(platform).resolveUrl(url)
        : viaApi || platform === Platform.TIKTOK
          ? await getDiscoveryProvider(platform).resolveUrl(url)
          : await resolveViaYtDlp(url));
    if (!candidate) throw new BadRequestException('Не удалось разобрать ссылку');

    const score = scoreCandidate(
      {
        views: candidate.views,
        likes: candidate.likes,
        comments: candidate.comments,
        publishedAt: new Date(candidate.publishedAt),
        hasSpeech: candidate.hasSpeech,
      },
      { views: 1, viewsPerDay: 1, engagement: 1, hasSpeech: 1 },
    );

    // Канал из белого списка → права сразу (если оператор не указал свои).
    const allowed = findAllowedChannel(await prisma.allowedChannel.findMany({ where: { platform: candidate.platform } }), candidate);
    const rightsStatus = rightsStatusIn ?? allowed?.rightsStatus ?? (candidate.isCreativeCommons ? RightsStatus.CREATIVE_COMMONS : RightsStatus.UNKNOWN);
    const rightsNote = rightsNoteIn ?? (allowed ? `Канал в белом списке${allowed.note ? `: ${allowed.note}` : ''}` : undefined);

    return prisma.sourceVideo.upsert({
      where: { platform_externalId: { platform: candidate.platform, externalId: candidate.externalId } },
      create: {
        platform: candidate.platform,
        externalId: candidate.externalId,
        url: candidate.url,
        title: candidate.title,
        channelName: candidate.channelName,
        channelId: candidate.channelId,
        views: BigInt(candidate.views),
        likes: BigInt(candidate.likes),
        comments: BigInt(candidate.comments),
        durationS: candidate.durationS,
        publishedAt: new Date(candidate.publishedAt),
        score,
        hasSpeech: candidate.hasSpeech,
        rightsStatus,
        rightsNote,
        status: SourceStatus.DISCOVERED,
      },
      update: {},
    });
}

const CLIP_BUSY = ['CUTTING', 'DUBBING', 'RENDERING'];
const SOURCE_BUSY = ['DOWNLOADING', 'TRANSCRIBING', 'ANALYZING'];
const PUB_BUSY = ['QUEUED', 'UPLOADING', 'PROCESSING'];

/**
 * Удаление клипа с файлами. Нельзя, пока клип в обработке или его публикация уже
 * загружается на платформу. Опубликованные посты на платформе остаются — удаляется
 * только запись и файлы у нас.
 */
export async function deleteClip(id: string): Promise<void> {
  const clip = await prisma.clip.findUnique({
    where: { id },
    include: { variants: { include: { publications: { select: { status: true } } } } },
  });
  if (!clip) return;
  if (CLIP_BUSY.includes(clip.status)) throw new ConflictException('Клип сейчас обрабатывается — удалите после окончания');
  if (clip.variants.some((v) => v.publications.some((p) => PUB_BUSY.includes(p.status)))) {
    throw new ConflictException('Ролик сейчас публикуется — удалите после окончания');
  }
  await prisma.clip.delete({ where: { id } });
  await deletePrefix(`clips/${id}/`).catch(() => undefined);
}

/** Удаление источника со всеми клипами, публикациями и файлами (исходник, клипы, доказательства прав). */
export async function deleteSource(id: string): Promise<void> {
  const src = await prisma.sourceVideo.findUnique({ where: { id }, include: { clips: { select: { id: true, title: true } } } });
  if (!src) return;
  if (SOURCE_BUSY.includes(src.status)) throw new ConflictException('Источник сейчас скачивается или анализируется — удалите после окончания');
  for (const c of src.clips) await deleteClip(c.id); // проверит занятость каждого
  await prisma.sourceVideo.delete({ where: { id } });
  await deletePrefix(`sources/${id}/`).catch(() => undefined);
  await deletePrefix(`rights/${id}/`).catch(() => undefined);
}
