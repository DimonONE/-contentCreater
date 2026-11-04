import { prisma } from '@content-move/db';
import { JobStatus, JobType, processingAllowed, Queue, SourceStatus } from '@content-move/shared';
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
