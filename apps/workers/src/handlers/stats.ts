/**
 * stats.collect (ТЗ 6.6, опционально): сбор просмотров/лайков/комментариев
 * через 24 и 72 ч после публикации.
 */
import { decryptToken, prisma } from '@content-move/db';
import { type WorkerContext } from '@content-move/queue';
import { ErrorCode, WorkerError } from '@content-move/shared';
import { getPublisher } from '@content-move/providers';

export async function handleStats(ctx: WorkerContext): Promise<void> {
  const pub = await prisma.publication.findUnique({
    where: { id: ctx.msg.entityId },
    include: { account: true },
  });
  if (!pub || !pub.externalPostId) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет поста для статистики');

  const pb = getPublisher(pub.account.platform);
  if (!pb.fetchStats) return;

  const accessToken = decryptToken(pub.account.accessTokenEnc ?? '');
  const window = String(ctx.msg.payload.window ?? '24h');
  const stats = await pb.fetchStats(pub.externalPostId, accessToken);

  const existing = (pub.stats as Record<string, unknown> | null) ?? {};
  await prisma.publication.update({
    where: { id: pub.id },
    data: { stats: { ...existing, [window]: stats } as object },
  });
  await ctx.progress('stats', 100, `window=${window}`);
}
