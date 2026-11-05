import { BadRequestException, Body, Controller, Get, NotFoundException, Post } from '@nestjs/common';
import { Prisma, prisma, transition } from '@content-move/db';
import { publishEvent } from '@content-move/queue';
import {
  ClipStatus,
  createVideoDto,
  EntityType,
  JobType,
  Queue,
  RightsStatus,
  SourceStatus,
  type CreateMontageDto,
} from '@content-move/shared';
import { enqueueJob } from '../common/enqueue.js';
import { parseOrThrow } from '../common/zod.pipe.js';
import { createSourceFromUrl, startDownloadIfReady } from '../common/sources.js';

type MontageOpts = Omit<CreateMontageDto, 'sourceVideoId'>;

/** Клип-эдит (одобрен сразу — его заказал оператор); шоты подберёт cut. */
export async function createMontageClip(sourceVideoId: string, m: MontageOpts) {
  const clip = await prisma.clip.create({
    data: {
      sourceVideoId,
      startMs: 0,
      endMs: m.targetS * 1000,
      title: m.title,
      hookText: m.hookText,
      aiScore: 0,
      status: ClipStatus.APPROVED,
      music: m.music,
      musicMix: m.musicMix,
      cropMode: m.cropMode,
      montageTargetS: m.targetS,
    },
  });
  await enqueueJob(Queue.CLIP_CUT, JobType.CUT, 'clip', clip.id);
  return clip;
}

/**
 * «Создать видео прямо сейчас»: одной кнопкой — источник (по ссылке или скачанный),
 * одобрение, права (если оператор подтвердил) и сам ролик. Если исходник ещё не
 * скачан, заказ эдита запоминается у источника — воркер загрузки создаст клип сам.
 */
@Controller('videos')
export class VideosController {
  @Post()
  async create(@Body() body: unknown) {
    const dto = parseOrThrow(createVideoDto, body);
    let src = dto.sourceId
      ? await prisma.sourceVideo.findUnique({ where: { id: dto.sourceId } })
      : await createSourceFromUrl(
          dto.url!,
          dto.licensed ? RightsStatus.LICENSED : undefined,
          dto.licensed ? 'Права подтверждены оператором при создании видео' : undefined,
        );
    if (!src) throw new NotFoundException('Источник не найден');
    if (src.rightsStatus === RightsStatus.REJECTED && !dto.licensed) {
      throw new BadRequestException('Источник отмечен «Нет прав» — его нельзя обрабатывать');
    }
    if (dto.licensed && (src.rightsStatus === RightsStatus.UNKNOWN || src.rightsStatus === RightsStatus.REJECTED)) {
      src = await prisma.sourceVideo.update({
        where: { id: src.id },
        data: { rightsStatus: RightsStatus.LICENSED, rightsNote: src.rightsNote ?? 'Права подтверждены оператором при создании видео' },
      });
    }

    // Одобрение источника → загрузка (если ещё не скачан).
    if (src.status === SourceStatus.DISCOVERED || src.status === SourceStatus.REJECTED) {
      await transition(EntityType.SOURCE, src.id, src.status, SourceStatus.APPROVED, { publisher: publishEvent });
    } else if (src.status === SourceStatus.FAILED && !src.originalKey) {
      await prisma.sourceVideo.update({ where: { id: src.id }, data: { status: SourceStatus.APPROVED, errorCode: null, errorMessage: null } });
    }
    await startDownloadIfReady(src.id);

    if (dto.kind !== 'montage') {
      // auto — система сама предложит клипы после анализа; manual — фрагмент в карточке источника.
      return { sourceId: src.id, clipId: null, pending: !src.originalKey, next: 'source' };
    }
    if (src.originalKey) {
      const clip = await createMontageClip(src.id, dto.montage);
      return { sourceId: src.id, clipId: clip.id, pending: false, next: 'clips' };
    }
    await prisma.sourceVideo.update({ where: { id: src.id }, data: { pendingMontage: dto.montage as object } });
    return { sourceId: src.id, clipId: null, pending: true, next: 'clips' };
  }

  /** Заказы, которые ждут скачивания исходника — для раздела «В работе». */
  @Get('pending')
  pending() {
    return prisma.sourceVideo.findMany({
      where: { pendingMontage: { not: Prisma.DbNull } },
      select: { id: true, title: true, status: true, errorMessage: true, pendingMontage: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }
}
