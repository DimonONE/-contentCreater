import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { prisma, transition } from '@content-move/db';
import { publishEvent } from '@content-move/queue';
import {
  bulkSourceDto,
  createSourceDto,
  EntityType,
  JobStatus,
  JobType,
  patchSourceDto,
  Platform,
  Queue,
  rightsConfirmed,
  RightsStatus,
  scoreCandidate,
  SourceStatus,
} from '@content-move/shared';
import { getDiscoveryProvider } from '@content-move/providers';
import { enqueueJob } from '../common/enqueue.js';
import { parseOrThrow } from '../common/zod.pipe.js';

@Controller('sources')
export class SourcesController {
  @Get()
  async list(
    @Query('status') status?: string,
    @Query('platform') platform?: string,
    @Query('rights') rights?: string,
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit = '20',
  ) {
    const take = Math.min(100, Number(limit) || 20);
    const items = await prisma.sourceVideo.findMany({
      where: {
        status: status as SourceStatus | undefined,
        platform: platform as Platform | undefined,
        rightsStatus: rights as RightsStatus | undefined,
        title: q ? { contains: q, mode: 'insensitive' } : undefined,
      },
      orderBy: [{ score: 'desc' }, { createdAt: 'desc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const nextCursor = items.length > take ? items[take - 1]!.id : null;
    return { items: items.slice(0, take), nextCursor };
  }

  @Post()
  async create(@Body() body: unknown) {
    const dto = parseOrThrow(createSourceDto, body);
    const url = dto.url!;
    const provider = getDiscoveryProvider(url.includes('tiktok') ? Platform.TIKTOK : Platform.YOUTUBE);
    const candidate = await provider.resolveUrl(url);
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
        rightsStatus: dto.rightsStatus ?? RightsStatus.UNKNOWN,
        rightsNote: dto.rightsNote,
        status: SourceStatus.DISCOVERED,
      },
      update: {},
    });
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const src = await prisma.sourceVideo.findUnique({
      where: { id },
      include: { transcript: true, clips: { include: { variants: true } } },
    });
    if (!src) throw new NotFoundException();
    return src;
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() body: unknown) {
    const dto = parseOrThrow(patchSourceDto, body);
    const src = await prisma.sourceVideo.findUnique({ where: { id } });
    if (!src) throw new NotFoundException();

    if (dto.rightsStatus || dto.rightsNote || dto.rightsProofKey) {
      await prisma.sourceVideo.update({
        where: { id },
        data: {
          rightsStatus: dto.rightsStatus ?? undefined,
          rightsNote: dto.rightsNote ?? undefined,
          rightsProofKey: dto.rightsProofKey ?? undefined,
        },
      });
    }

    if (dto.status === 'APPROVED') {
      const fresh = await prisma.sourceVideo.findUnique({ where: { id } });
      if (fresh!.status !== SourceStatus.APPROVED) {
        await transition(EntityType.SOURCE, id, fresh!.status, SourceStatus.APPROVED, { publisher: publishEvent });
      }
      await this.startDownloadIfReady(id);
    } else if (dto.rightsStatus) {
      // Права проставили у уже одобренного источника — запускаем загрузку.
      await this.startDownloadIfReady(id);
    } else if (dto.status === 'REJECTED') {
      await transition(EntityType.SOURCE, id, src.status, SourceStatus.REJECTED, { publisher: publishEvent });
    }
    return prisma.sourceVideo.findUnique({ where: { id } });
  }

  @Post('bulk')
  async bulk(@Body() body: unknown) {
    const dto = parseOrThrow(bulkSourceDto, body);
    if (dto.rightsStatus) {
      await prisma.sourceVideo.updateMany({
        where: { id: { in: dto.ids } },
        data: { rightsStatus: dto.rightsStatus, rightsNote: dto.rightsNote },
      });
    }
    if (dto.status === 'APPROVED') {
      const sources = await prisma.sourceVideo.findMany({ where: { id: { in: dto.ids } } });
      for (const s of sources) {
        if (s.status === SourceStatus.DISCOVERED || s.status === SourceStatus.REJECTED) {
          await transition(EntityType.SOURCE, s.id, s.status, SourceStatus.APPROVED, { publisher: publishEvent }).catch(() => undefined);
        }
        await this.startDownloadIfReady(s.id);
      }
    } else if (dto.rightsStatus) {
      for (const id of dto.ids) await this.startDownloadIfReady(id);
    } else if (dto.status === 'REJECTED') {
      await prisma.sourceVideo.updateMany({ where: { id: { in: dto.ids } }, data: { status: SourceStatus.REJECTED } });
    }
    return { ok: true, count: dto.ids.length };
  }

  /** Ставит загрузку, если источник одобрен, права подтверждены и загрузка ещё не стоит в очереди. */
  private async startDownloadIfReady(id: string): Promise<void> {
    const src = await prisma.sourceVideo.findUnique({ where: { id } });
    if (!src || src.status !== SourceStatus.APPROVED || !rightsConfirmed(src.rightsStatus)) return;
    const pending = await prisma.job.findFirst({
      where: { entityId: id, type: JobType.DOWNLOAD, status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] } },
    });
    if (!pending) await enqueueJob(Queue.SOURCE_DOWNLOAD, JobType.DOWNLOAD, 'source', id);
  }

  @Post(':id/retry')
  async retry(@Param('id') id: string) {
    const src = await prisma.sourceVideo.findUnique({ where: { id } });
    if (!src) throw new NotFoundException();
    // Повтор с последнего успешного шага: по originalKey/transcript понимаем прогресс.
    const transcript = await prisma.transcript.findUnique({ where: { sourceVideoId: id } });
    if (!src.originalKey) {
      await prisma.sourceVideo.update({ where: { id }, data: { status: SourceStatus.APPROVED, errorCode: null, errorMessage: null } });
      await enqueueJob(Queue.SOURCE_DOWNLOAD, JobType.DOWNLOAD, 'source', id);
    } else {
      await prisma.sourceVideo.update({ where: { id }, data: { status: SourceStatus.DOWNLOADED, errorCode: null, errorMessage: null } });
      await enqueueJob(Queue.SOURCE_ANALYZE, JobType.ANALYZE, 'source', id, { reused: Boolean(transcript) });
    }
    return { ok: true };
  }
}
