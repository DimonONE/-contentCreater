/**
 * Точка входа воркеров (ТЗ 3): один пакет, тип выбирается WORKER_TYPE.
 * Каждый тип подписывается на свои очереди с нужным prefetch.
 */
import { prisma } from '@content-move/db';
import { assertTopology } from '@content-move/queue';
import { Queue } from '@content-move/shared';
import { registerQueue } from './runtime.js';
import { logger } from './logger.js';
import { handleDiscovery } from './handlers/discovery.js';
import { handleDownload } from './handlers/download.js';
import { handleAnalyze } from './handlers/analyze.js';
import { handleCut } from './handlers/cut.js';
import { handleDub } from './handlers/dub.js';
import { handleDubPoll } from './handlers/dub-poll.js';
import { handleRender } from './handlers/render.js';
import { handlePublish } from './handlers/publish.js';
import { handlePublishPoll } from './handlers/publish-poll.js';
import { handleMeme } from './handlers/meme.js';
import { handleStats } from './handlers/stats.js';

type EntityKind = 'source' | 'clip' | 'clip_variant' | 'publication' | 'meme';

const modelFor: Record<EntityKind, { updateMany: (a: unknown) => Promise<{ count: number }> }> = {
  source: prisma.sourceVideo as never,
  clip: prisma.clip as never,
  clip_variant: prisma.clipVariant as never,
  publication: prisma.publication as never,
  meme: prisma.meme as never,
};

function markFailed(entityKind: EntityKind) {
  return async (entityId: string, errorCode: string, message: string): Promise<void> => {
    await modelFor[entityKind].updateMany({
      where: { id: entityId },
      data: { status: 'FAILED', errorCode, errorMessage: message },
    } as never);
  };
}

interface QueueReg {
  queue: string;
  type: string;
  prefetch: number;
  handler: Parameters<typeof registerQueue>[0]['handler'];
  entity: EntityKind;
}

const WORKER_QUEUES: Record<string, QueueReg[]> = {
  discovery: [
    { queue: Queue.DISCOVERY_RUN, type: 'discovery', prefetch: 1, handler: handleDiscovery, entity: 'source' },
  ],
  download: [
    { queue: Queue.SOURCE_DOWNLOAD, type: 'download', prefetch: 2, handler: handleDownload, entity: 'source' },
  ],
  analyze: [
    { queue: Queue.SOURCE_ANALYZE, type: 'analyze', prefetch: 2, handler: handleAnalyze, entity: 'source' },
  ],
  render: [
    { queue: Queue.CLIP_CUT, type: 'cut', prefetch: 1, handler: handleCut, entity: 'clip' },
    { queue: Queue.CLIP_RENDER, type: 'render', prefetch: 1, handler: handleRender, entity: 'clip_variant' },
  ],
  dub: [
    { queue: Queue.CLIP_DUB, type: 'dub', prefetch: 3, handler: handleDub, entity: 'clip_variant' },
    { queue: Queue.CLIP_DUB_POLL, type: 'dub.poll', prefetch: 3, handler: handleDubPoll, entity: 'clip_variant' },
  ],
  meme: [{ queue: Queue.MEME_GENERATE, type: 'meme', prefetch: 1, handler: handleMeme, entity: 'meme' }],
  publish: [
    { queue: Queue.PUBLISH_YOUTUBE, type: 'publish', prefetch: 2, handler: handlePublish, entity: 'publication' },
    { queue: Queue.PUBLISH_TIKTOK, type: 'publish', prefetch: 2, handler: handlePublish, entity: 'publication' },
    { queue: Queue.PUBLISH_POLL, type: 'publish.poll', prefetch: 4, handler: handlePublishPoll, entity: 'publication' },
    { queue: Queue.STATS_COLLECT, type: 'stats', prefetch: 4, handler: handleStats, entity: 'publication' },
  ],
};

async function main(): Promise<void> {
  const type = process.env.WORKER_TYPE ?? '';
  const regs = WORKER_QUEUES[type];
  if (!regs) {
    logger.error({ type, available: Object.keys(WORKER_QUEUES) }, 'неизвестный WORKER_TYPE');
    process.exit(1);
  }

  await assertTopology();
  for (const r of regs) {
    await registerQueue({
      queue: r.queue,
      type: r.type,
      prefetch: r.prefetch,
      handler: r.handler,
      onDeadMarkFailed: markFailed(r.entity),
    });
    logger.info({ queue: r.queue, prefetch: r.prefetch }, 'подписка на очередь');
  }
  logger.info({ type }, 'worker запущен');
}

main().catch((e) => {
  logger.error({ err: e }, 'worker crashed');
  process.exit(1);
});
