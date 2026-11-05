import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { prisma, transition } from '@content-move/db';
import { publishEvent } from '@content-move/queue';
import {
  bulkSourceDto,
  createSourceDto,
  EntityType,
  findAllowedChannel,
  JobType,
  patchSourceDto,
  Platform,
  Queue,
  RightsStatus,
  scoreCandidate,
  SourceStatus,
} from '@content-move/shared';
import { enqueueJob } from '../common/enqueue.js';
import { parseOrThrow } from '../common/zod.pipe.js';
import { createSourceFromUrl, deleteSource, startDownloadIfReady } from '../common/sources.js';
import { saveProof } from '../common/upload.js';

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
    @Query('sort') sort = 'new',
  ) {
    const take = Math.min(100, Number(limit) || 20);
    const items = await prisma.sourceVideo.findMany({
      where: {
        status: status as SourceStatus | undefined,
        platform: platform as Platform | undefined,
        rightsStatus: rights as RightsStatus | undefined,
        title: q ? { contains: q, mode: 'insensitive' } : undefined,
      },
      // По умолчанию — сначала новые; sort=score — по рейтингу популярности.
      orderBy: sort === 'score' ? [{ score: 'desc' }, { createdAt: 'desc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const nextCursor = items.length > take ? items[take - 1]!.id : null;
    return { items: items.slice(0, take), nextCursor };
  }

  @Post()
  async create(@Body() body: unknown) {
    const dto = parseOrThrow(createSourceDto, body);
    return createSourceFromUrl(dto.url!, dto.rightsStatus, dto.rightsNote);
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
      await startDownloadIfReady(id);
    } else if (dto.rightsStatus) {
      // Права проставили у уже одобренного источника — запускаем загрузку.
      await startDownloadIfReady(id);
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
        await startDownloadIfReady(s.id);
      }
    } else if (dto.rightsStatus) {
      for (const id of dto.ids) await startDownloadIfReady(id);
    } else if (dto.status === 'REJECTED') {
      await prisma.sourceVideo.updateMany({ where: { id: { in: dto.ids } }, data: { status: SourceStatus.REJECTED } });
    }
    return { ok: true, count: dto.ids.length };
  }

  /** Файл-доказательство прав источника. Тело — application/octet-stream. */
  @Put(':id/rights-proof')
  async rightsProof(@Param('id') id: string, @Query('filename') filename: string | undefined, @Body() body: unknown) {
    const src = await prisma.sourceVideo.findUnique({ where: { id } });
    if (!src) throw new NotFoundException();
    const rightsProofKey = await saveProof(`rights/${id}`, filename, body);
    return prisma.sourceVideo.update({ where: { id }, data: { rightsProofKey } });
  }

  /** Удалить источник со всеми клипами, публикациями и файлами. */
  @Delete(':id')
  async remove(@Param('id') id: string) {
    await deleteSource(id);
    return { ok: true };
  }

  /** Пакетное удаление; занятые (в обработке) пропускаются и возвращаются в skipped. */
  @Post('bulk-delete')
  async bulkDelete(@Body() body: unknown) {
    const { ids } = parseOrThrow(bulkSourceDto.pick({ ids: true }), body);
    const skipped: { id: string; reason: string }[] = [];
    for (const id of ids) {
      await deleteSource(id).catch((e: Error) => skipped.push({ id, reason: e.message }));
    }
    return { ok: true, deleted: ids.length - skipped.length, skipped };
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
