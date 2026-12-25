/**
 * worker-publish (ТЗ 6.6): загрузка в YouTube/TikTok.
 * Идемпотентность через publish:{id} (SET NX). Публикация блокируется, если
 * права на источник не подтверждены. Метка ИИ-контента проставляется мемам и YouTube;
 * для роликов TikTok временно отключена (см. isAiGenerated ниже).
 */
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
import { getPublisher, type PublishInput } from '@content-move/providers';
import { enqueue, publisher } from '../runtime.js';

/** TikTok скачивает картинку сам — нужен публичный https-адрес без редиректов. */
const memePublicUrl = (id: string): string => `${(process.env.PUBLIC_BASE_URL ?? '').replace(/\/$/, '')}/api/v1/memes/${id}/image.jpg`;

export async function handlePublish(ctx: WorkerContext): Promise<void> {
  const pub = await prisma.publication.findUnique({
    where: { id: ctx.msg.entityId },
    include: {
      account: true,
      meme: true,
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
    // Мемы — собственный контент (картинка сгенерирована), источника с правами у них нет.
    if (!pub.meme && !(pub.variant && rightsConfirmed(pub.variant.clip.source.rightsStatus))) {
      await transition(EntityType.PUBLICATION, pub.id, pub.status, PublicationStatus.FAILED, {
        data: { errorCode: ErrorCode.RIGHTS_NOT_CONFIRMED, errorMessage: 'Права не подтверждены' },
        publisher,
      });
      throw WorkerError.fatal(ErrorCode.RIGHTS_NOT_CONFIRMED, 'Публикация без подтверждённых прав запрещена');
    }

    if (pub.meme && pub.meme.status !== 'READY') throw WorkerError.fatal(ErrorCode.UNKNOWN, 'Мем ещё не готов — дождитесь картинки и повторите');
    const finalKey = pub.meme?.imageKey ?? pub.variant?.finalKey;
    if (!finalKey) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет финального файла');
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
    const localFile = join(ctx.tmpDir, `cm-pub-${pub.id}.mp4`);
    if (!pub.meme) await downloadFile(finalKey, localFile);

    // Ретрай после сорванной загрузки приходит уже в UPLOADING.
    if (pub.status !== PublicationStatus.UPLOADING) {
      await transition(EntityType.PUBLICATION, pub.id, pub.status, PublicationStatus.UPLOADING, {
        data: { attempt: pub.attempt + 1 },
        publisher,
      });
    }
    await ctx.progress('upload', 20);

    const pb = getPublisher(pub.account.platform, ctx.msg.payload.via);

    // TikTok: creator_info (доступная приватность) запрашивает сам публикатор (ТЗ 6.6).
    result = await pb.publish({
      jobId: ctx.msg.jobId,
      platform: pub.account.platform,
      accountExternalId: pub.account.externalId,
      accessToken,
      videoPath: localFile,
      imageUrls: pub.meme ? [memePublicUrl(pub.meme.id)] : undefined,
      title: pub.title,
      description: pub.description,
      hashtags: pub.hashtags,
      privacy: pub.privacy,
      // ВРЕМЕННО: ролики TikTok уходят без метки ИИ — браузерный загрузчик ещё не умеет её включать.
      // Вернуть true, когда научится: озвучка и перевод — синтетика, TikTok требует их помечать.
      isAiGenerated: Boolean(pub.meme) || pub.account.platform !== Platform.TIKTOK,
      publishAt: null,
      // Кнопка проверки через браузер предупреждает, что настройки панели не применяются.
      tiktok: ctx.msg.payload.via === 'browser' ? null : ((pub.platformSettings as PublishInput['tiktok']) ?? null),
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
    await enqueue(tx, Queue.PUBLISH_POLL, JobType.PUBLISH_POLL, 'publication', pub.id, { pollAttempt: 0, via: ctx.msg.payload.via });
  });
  await ctx.progress('polling', 90);
}
