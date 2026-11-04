/**
 * worker-publish (ТЗ 6.6): загрузка в YouTube/TikTok.
 * Идемпотентность через publish:{id} (SET NX). Публикация блокируется, если
 * права на источник не подтверждены. Метка ИИ-контента проставляется всегда
 * (озвучка/субтитры — синтетика).
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decryptToken, prisma, transition } from '@content-move/db';
import { acquirePublishGuard, releasePublishGuard, type WorkerContext } from '@content-move/queue';
import {
  EntityType,
  ErrorCode,
  JobType,
  Platform,
  PublicationStatus,
  Queue,
  rightsConfirmed,
  WorkerError,
} from '@content-move/shared';
import { downloadFile, keys } from '@content-move/media';
import { getPublisher } from '@content-move/providers';
import { enqueue, publisher } from '../runtime.js';

export async function handlePublish(ctx: WorkerContext): Promise<void> {
  const pub = await prisma.publication.findUnique({
    where: { id: ctx.msg.entityId },
    include: {
      account: true,
      variant: { include: { clip: { include: { source: true } } } },
    },
  });
  if (!pub) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'публикация не найдена');

  // Идемпотентность: повторная загрузка запрещена.
  if (pub.externalPostId) return;
  const guard = await acquirePublishGuard(pub.id);
  if (!guard) return; // уже обрабатывается/опубликована

  // Пока платформа не приняла ролик, повтор безопасен: при любой ошибке снимаем защиту,
  // иначе ретрай увидит guard, молча выйдет, а публикация навсегда зависнет в UPLOADING.
  let result: { externalId: string; url: string };
  try {
    // Блокировка без подтверждённых прав — всегда (ТЗ 2).
    if (!rightsConfirmed(pub.variant.clip.source.rightsStatus)) {
      await transition(EntityType.PUBLICATION, pub.id, pub.status, PublicationStatus.FAILED, {
        data: { errorCode: ErrorCode.RIGHTS_NOT_CONFIRMED, errorMessage: 'Права не подтверждены' },
        publisher,
      });
      throw WorkerError.fatal(ErrorCode.RIGHTS_NOT_CONFIRMED, 'Публикация без подтверждённых прав запрещена');
    }

    if (!pub.variant.finalKey) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет финального файла');
    if (!pub.account.accessTokenEnc) throw WorkerError.fatal(ErrorCode.TOKEN_REVOKED, 'нет токена аккаунта');

    // Подготовка до смены статуса: сбой здесь оставляет публикацию в QUEUED.
    let accessToken: string;
    try {
      accessToken = decryptToken(pub.account.accessTokenEnc);
    } catch {
      throw WorkerError.fatal(
        ErrorCode.TOKEN_REVOKED,
        'Не удалось расшифровать токен аккаунта (сменился ENCRYPTION_KEY?) — переподключите аккаунт',
      );
    }
    const localFile = join(tmpdir(), `cm-pub-${pub.id}.mp4`);
    await downloadFile(pub.variant.finalKey, localFile);

    // Ретрай после сорванной загрузки приходит уже в UPLOADING.
    if (pub.status !== PublicationStatus.UPLOADING) {
      await transition(EntityType.PUBLICATION, pub.id, pub.status, PublicationStatus.UPLOADING, {
        data: { attempt: pub.attempt + 1 },
        publisher,
      });
    }
    await ctx.progress('upload', 20);

    const pb = getPublisher(pub.account.platform);

    // TikTok: creator info перед постом (ТЗ 6.6).
    if (pub.account.platform === Platform.TIKTOK && pb.getCreatorInfo) {
      await pb.getCreatorInfo(accessToken);
    }

    result = await pb.publish({
      platform: pub.account.platform,
      accountExternalId: pub.account.externalId,
      accessToken,
      videoPath: localFile,
      title: pub.title,
      description: pub.description,
      hashtags: pub.hashtags,
      privacy: pub.privacy,
      isAiGenerated: true,
      publishAt: null,
    });
  } catch (err) {
    await releasePublishGuard(pub.id);
    throw err;
  }
  await ctx.progress('processing', 70);

  await prisma.publication.update({
    where: { id: pub.id },
    data: { externalPostId: result.externalId, externalUrl: result.url || null },
  });
  await transition(EntityType.PUBLICATION, pub.id, PublicationStatus.UPLOADING, PublicationStatus.PROCESSING, {
    publisher,
  });

  // Опрос статуса обработки на платформе.
  await prisma.$transaction(async (tx) => {
    await enqueue(tx, Queue.PUBLISH_POLL, JobType.PUBLISH_POLL, 'publication', pub.id, { pollAttempt: 0 });
  });
  await ctx.progress('polling', 90);
}
