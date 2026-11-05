import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma, prisma, transition } from '@content-move/db';
import { publishEvent } from '@content-move/queue';
import {
  ClipStatus,
  createManualClipDto,
  createMontageDto,
  EntityType,
  JobType,
  patchClipDto,
  Queue,
} from '@content-move/shared';
import { enqueueJob } from '../common/enqueue.js';
import { deleteClip } from '../common/sources.js';
import { createMontageClip } from './videos.controller.js';
import { parseOrThrow } from '../common/zod.pipe.js';

const BUSY: ClipStatus[] = [ClipStatus.CUTTING, ClipStatus.DUBBING, ClipStatus.RENDERING];
// Шортсы — до 60 с (YouTube Shorts); короче 1 с смысла нет.
const MIN_CLIP_MS = 1_000;
const MAX_CLIP_MS = 60_000;

function validateBounds(startMs: number, endMs: number, sourceDurationS: number | null): void {
  if (endMs - startMs < MIN_CLIP_MS) throw new BadRequestException('Конец клипа должен быть хотя бы на 1 с позже начала');
  if (endMs - startMs > MAX_CLIP_MS) throw new BadRequestException('Клип длиннее 60 с — это уже не шортс');
  if (sourceDurationS && endMs > sourceDurationS * 1000 + 500) {
    throw new BadRequestException('Конец клипа за пределами исходного видео');
  }
}

@Controller('clips')
export class ClipsController {
  @Get()
  list(@Query('status') status?: string, @Query('sourceId') sourceId?: string) {
    return prisma.clip.findMany({
      where: { status: status as ClipStatus | undefined, sourceVideoId: sourceId || undefined },
      include: {
        variants: {
          include: {
            publications: {
              select: { id: true, status: true, scheduledAt: true, externalPostId: true, account: { select: { platform: true, language: true, displayName: true } } },
            },
          },
        },
        // Для редактора границ: исходник для просмотра фрагмента.
        source: { select: { id: true, title: true, originalKey: true, durationS: true, rightsStatus: true } },
      },
      // Сначала новые (раньше — по оценке ИИ, и старые оказывались наверху).
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Эдит: клип из динамичных шотов источника. Сразу одобрен (его заказал оператор) —
   * шоты подберёт cut по анализу динамики; посмотреть можно после рендера.
   */
  @Post('montage')
  async createMontage(@Body() body: unknown) {
    const dto = parseOrThrow(createMontageDto, body);
    const source = await prisma.sourceVideo.findUnique({ where: { id: dto.sourceVideoId } });
    if (!source) throw new NotFoundException('Источник не найден');
    if (!source.originalKey) throw new BadRequestException('Источник ещё не скачан');
    if (dto.music !== 'auto' && dto.music !== 'none') {
      const track = await prisma.musicTrack.findUnique({ where: { id: dto.music } });
      if (!track?.fileKey) throw new BadRequestException('Трек не найден в библиотеке');
    }
    const { sourceVideoId: _src, ...opts } = dto;
    return createMontageClip(source.id, opts);
  }

  /** Пересобрать эдит: новые шоты (например, после смены трека с другим темпом). */
  @Post(':id/remontage')
  async remontage(@Param('id') id: string) {
    const clip = await prisma.clip.findUnique({ where: { id } });
    if (!clip?.montageTargetS) throw new BadRequestException('Это не эдит');
    if (BUSY.includes(clip.status)) throw new ConflictException('Клип уже обрабатывается');
    await prisma.clip.update({ where: { id }, data: { segments: Prisma.DbNull, status: ClipStatus.APPROVED } });
    await enqueueJob(Queue.CLIP_CUT, JobType.CUT, 'clip', id);
    return { ok: true };
  }

  @Post('manual')
  async createManual(@Body() body: unknown) {
    const dto = parseOrThrow(createManualClipDto, body);
    const source = await prisma.sourceVideo.findUnique({ where: { id: dto.sourceVideoId } });
    if (!source) throw new NotFoundException('Источник не найден');
    validateBounds(dto.startMs, dto.endMs, source.durationS);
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
    const clip = await prisma.clip.findUnique({ where: { id }, include: { source: true } });
    if (!clip) throw new NotFoundException();

    const boundsChanged = dto.startMs !== undefined || dto.endMs !== undefined || dto.cropMode !== undefined;
    if (clip.montageTargetS && (dto.startMs !== undefined || dto.endMs !== undefined)) {
      throw new BadRequestException('У эдита границы не правятся — используйте «Пересобрать»');
    }
    if (boundsChanged) {
      // Пока клип режется/озвучивается/рендерится, границы менять нельзя — иначе
      // рендер соберёт смесь старых и новых границ.
      if (BUSY.includes(clip.status)) throw new ConflictException('Клип сейчас обрабатывается — дождитесь окончания');
      if (!clip.montageTargetS) validateBounds(dto.startMs ?? clip.startMs, dto.endMs ?? clip.endMs, clip.source.durationS);
    }

    if (dto.music && !['auto', 'none'].includes(dto.music)) {
      const track = await prisma.musicTrack.findUnique({ where: { id: dto.music } });
      if (!track?.fileKey) throw new BadRequestException('Трек не найден в библиотеке');
    }

    if (dto.startMs !== undefined || dto.endMs !== undefined || dto.title || dto.hookText || dto.cropMode || dto.music || dto.musicMix) {
      await prisma.clip.update({
        where: { id },
        data: {
          startMs: dto.startMs ?? undefined,
          endMs: dto.endMs ?? undefined,
          title: dto.title ?? undefined,
          hookText: dto.hookText ?? undefined,
          cropMode: dto.cropMode ?? undefined,
          music: dto.music ?? undefined,
          musicMix: dto.musicMix ?? undefined,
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

  /** Удалить клип с файлами (опубликованные посты на платформе остаются). */
  @Delete(':id')
  async remove(@Param('id') id: string) {
    await deleteClip(id);
    return { ok: true };
  }

  @Post(':id/rerender')
  async rerender(@Param('id') id: string) {
    // Перерендер: озвучка берётся из кэша, если границы не менялись (ТЗ 9).
    const clip = await prisma.clip.findUnique({ where: { id } });
    if (!clip) throw new NotFoundException();
    if (BUSY.includes(clip.status)) throw new ConflictException('Клип уже обрабатывается');
    // Перерендер — для уже одобренных клипов; предложенный сначала одобряют (ручной шлюз ТЗ 5).
    if (clip.status === ClipStatus.PROPOSED || clip.status === ClipStatus.DISCARDED) {
      throw new BadRequestException('Сначала одобрите клип');
    }
    await prisma.clip.update({ where: { id }, data: { status: ClipStatus.APPROVED } });
    await enqueueJob(Queue.CLIP_CUT, JobType.CUT, 'clip', id);
    return { ok: true };
  }
}
