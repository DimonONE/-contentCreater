import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { prisma, transition } from '@content-move/db';
import { publishEvent } from '@content-move/queue';
import {
  ClipStatus,
  createManualClipDto,
  EntityType,
  JobType,
  patchClipDto,
  Queue,
} from '@content-move/shared';
import { enqueueJob } from '../common/enqueue.js';
import { parseOrThrow } from '../common/zod.pipe.js';

@Controller('clips')
export class ClipsController {
  @Get()
  list(@Query('status') status?: string, @Query('sourceId') sourceId?: string) {
    return prisma.clip.findMany({
      where: { status: status as ClipStatus | undefined, sourceVideoId: sourceId || undefined },
      include: { variants: true },
      orderBy: { aiScore: 'desc' },
    });
  }

  @Post('manual')
  async createManual(@Body() body: unknown) {
    const dto = parseOrThrow(createManualClipDto, body);
    return prisma.clip.create({
      data: {
        sourceVideoId: dto.sourceVideoId,
        startMs: dto.startMs,
        endMs: dto.endMs,
        title: dto.title,
        hookText: dto.hookText,
        aiScore: 0,
        status: ClipStatus.PROPOSED,
      },
    });
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const clip = await prisma.clip.findUnique({ where: { id }, include: { variants: true, source: true } });
    if (!clip) throw new NotFoundException();
    return clip;
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() body: unknown) {
    const dto = parseOrThrow(patchClipDto, body);
    const clip = await prisma.clip.findUnique({ where: { id } });
    if (!clip) throw new NotFoundException();

    if (dto.startMs !== undefined || dto.endMs !== undefined || dto.title || dto.hookText || dto.cropMode) {
      await prisma.clip.update({
        where: { id },
        data: {
          startMs: dto.startMs ?? undefined,
          endMs: dto.endMs ?? undefined,
          title: dto.title ?? undefined,
          hookText: dto.hookText ?? undefined,
          cropMode: dto.cropMode ?? undefined,
        },
      });
    }

    if (dto.status === 'APPROVED') {
      await transition(EntityType.CLIP, id, clip.status, ClipStatus.APPROVED, { publisher: publishEvent });
      await enqueueJob(Queue.CLIP_CUT, JobType.CUT, 'clip', id);
    } else if (dto.status === 'DISCARDED') {
      await transition(EntityType.CLIP, id, clip.status, ClipStatus.DISCARDED, { publisher: publishEvent });
    }
    return prisma.clip.findUnique({ where: { id }, include: { variants: true } });
  }

  @Post(':id/rerender')
  async rerender(@Param('id') id: string) {
    // Перерендер: озвучка берётся из кэша, если границы не менялись (ТЗ 9).
    await prisma.clip.update({ where: { id }, data: { status: ClipStatus.APPROVED } });
    await enqueueJob(Queue.CLIP_CUT, JobType.CUT, 'clip', id);
    return { ok: true };
  }
}
