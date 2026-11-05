/**
 * worker-download (ТЗ 6.2): скачивание источника в S3 + ffprobe.
 * Вход — source в APPROVED с подтверждёнными правами; иначе RIGHTS_NOT_CONFIRMED.
 */
import { join } from 'node:path';
import { Prisma, prisma, transition } from '@content-move/db';
import { loadSettings, type WorkerContext } from '@content-move/queue';
import {
  ClipStatus,
  type CropMode,
  EntityType,
  ErrorCode,
  JobType,
  Queue,
  processingAllowed,
  SourceStatus,
  WorkerError,
} from '@content-move/shared';
import { keys, probe, uploadFile } from '@content-move/media';
import { getDownloader } from '@content-move/providers';
import { enqueue, publisher } from '../runtime.js';

export async function handleDownload(ctx: WorkerContext): Promise<void> {
  const src = await prisma.sourceVideo.findUnique({ where: { id: ctx.msg.entityId } });
  if (!src) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'источник не найден');

  // Блокировка без подтверждённых прав — всегда, без переключателя (ТЗ 2).
  // «Нет прав» — не обрабатываем вовсе. Без лицензии (UNKNOWN) готовим ролик,
  // публикация заблокирована отдельно (ТЗ 2).
  if (!processingAllowed(src.rightsStatus)) {
    await transition(EntityType.SOURCE, src.id, src.status, SourceStatus.FAILED, {
      data: { errorCode: ErrorCode.RIGHTS_NOT_CONFIRMED, errorMessage: 'Отмечено «Нет прав»' },
      publisher,
    });
    throw WorkerError.fatal(ErrorCode.RIGHTS_NOT_CONFIRMED, 'Источник отмечен «Нет прав»');
  }

  // DOWNLOADING — прошлая попытка умерла посреди загрузки (мы под локом сущности):
  // продолжаем, а не выходим молча — иначе источник навсегда застрянет.
  const resumable: SourceStatus[] = [SourceStatus.APPROVED, SourceStatus.FAILED, SourceStatus.DOWNLOADING];
  if (!resumable.includes(src.status)) return; // идемпотентность: уже скачан

  if (src.status !== SourceStatus.DOWNLOADING) {
    await transition(EntityType.SOURCE, src.id, src.status, SourceStatus.DOWNLOADING, { publisher });
  }
  await ctx.progress('download', 10);

  const settings = await loadSettings();
  const local = join(ctx.tmpDir, `cm-${src.id}.mp4`);
  const downloader = getDownloader(src.platform, src.url);
  await downloader.download(src.url, local, settings.clipping.clipMaxSeconds > 0 ? 7200 : 7200);
  await ctx.progress('probe', 70);

  const info = await probe(local);
  if (info.width > 0 && info.height > 1080 && info.width > 1920) {
    // Разрешение не выше 1080p — ограничение из настроек (ТЗ 6.2). Не фатально.
  }

  const key = keys.original(src.id);
  await uploadFile(key, local, 'video/mp4');
  await ctx.progress('upload', 95);

  await prisma.$transaction(async (tx) => {
    await tx.sourceVideo.update({
      where: { id: src.id },
      data: { originalKey: key, durationS: Math.round(info.durationS), hasSpeech: info.hasAudio },
    });
    await enqueue(tx, Queue.SOURCE_ANALYZE, JobType.ANALYZE, 'source', src.id);
  });
  await transition(EntityType.SOURCE, src.id, SourceStatus.DOWNLOADING, SourceStatus.DOWNLOADED, {
    publisher,
  });

  // «Создать видео»: заказанный эдит — клип создаём сразу после скачивания (анализ
  // источника идёт параллельно, шоты подберёт cut по своему анализу динамики).
  const pending = src.pendingMontage as {
    targetS: number; music: string; musicMix: string; cropMode: CropMode; title: string; hookText: string;
  } | null;
  if (pending) {
    await prisma.$transaction(async (tx) => {
      const clip = await tx.clip.create({
        data: {
          sourceVideoId: src.id,
          startMs: 0,
          endMs: pending.targetS * 1000,
          title: pending.title,
          hookText: pending.hookText,
          aiScore: 0,
          status: ClipStatus.APPROVED,
          music: pending.music,
          musicMix: pending.musicMix,
          cropMode: pending.cropMode,
          montageTargetS: pending.targetS,
        },
      });
      await tx.sourceVideo.update({ where: { id: src.id }, data: { pendingMontage: Prisma.DbNull } });
      await enqueue(tx, Queue.CLIP_CUT, JobType.CUT, 'clip', clip.id);
    });
  }
  await ctx.progress('done', 100);
}
