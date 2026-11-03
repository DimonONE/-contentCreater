/**
 * E2E-прогон пайплайна с MOCK_PROVIDERS=true (критерий приёмки ТЗ 12):
 * полный путь discovery → PUBLISHED в одном процессе. Запускает все обработчики
 * воркеров, минимальный scheduler (outbox-релей, диспетчер публикаций, автоплан)
 * и ждёт, пока появится опубликованная публикация.
 *
 * Требует запущенные Postgres, Redis, RabbitMQ (в CI — через services).
 * Запуск: MOCK_PROVIDERS=true tsx scripts/e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { prisma } from '@content-move/db';
import {
  assertTopology,
  loadSettings,
  publishJob,
  saveSettings,
} from '@content-move/queue';
import { JobType, PublicationStatus, Queue, type JobMessage } from '@content-move/shared';
import { registerQueue } from '../apps/workers/src/runtime.js';
import { handleDiscovery } from '../apps/workers/src/handlers/discovery.js';
import { handleDownload } from '../apps/workers/src/handlers/download.js';
import { handleAnalyze } from '../apps/workers/src/handlers/analyze.js';
import { handleCut } from '../apps/workers/src/handlers/cut.js';
import { handleDub } from '../apps/workers/src/handlers/dub.js';
import { handleDubPoll } from '../apps/workers/src/handlers/dub-poll.js';
import { handleRender } from '../apps/workers/src/handlers/render.js';
import { handlePublish } from '../apps/workers/src/handlers/publish.js';
import { handlePublishPoll } from '../apps/workers/src/handlers/publish-poll.js';
import { handleStats } from '../apps/workers/src/handlers/stats.js';
import { autoplanReadyVariants } from '../apps/scheduler/src/autoplan.js';

const noopFailed = async () => {};

function msg(type: string, entityType: string, entityId: string): JobMessage {
  return {
    jobId: randomUUID(),
    type,
    entityType,
    entityId,
    attempt: 0,
    traceId: randomUUID(),
    payload: {},
    createdAt: new Date().toISOString(),
  };
}

async function relayOutbox(): Promise<void> {
  const rows = await prisma.outbox.findMany({ where: { sentAt: null }, take: 100 });
  for (const r of rows) {
    await publishJob(r.routingKey, r.payload as unknown as JobMessage);
    await prisma.outbox.update({ where: { id: r.id }, data: { sentAt: new Date() } });
  }
}

async function dispatchPublications(): Promise<void> {
  // В e2e публикуем все SCHEDULED немедленно (в проде диспетчер фильтрует по времени слота).
  const due = await prisma.publication.findMany({
    where: { status: PublicationStatus.SCHEDULED },
    include: { account: true },
    take: 50,
  });
  for (const p of due) {
    await prisma.publication.update({ where: { id: p.id }, data: { status: PublicationStatus.QUEUED } });
    const q = p.account.platform === 'YOUTUBE' ? Queue.PUBLISH_YOUTUBE : Queue.PUBLISH_TIKTOK;
    await publishJob(q, msg(JobType.PUBLISH, 'publication', p.id));
  }
}

async function main(): Promise<void> {
  if (process.env.MOCK_PROVIDERS !== 'true') {
    console.error('E2E требует MOCK_PROVIDERS=true');
    process.exit(1);
  }
  await assertTopology();

  // Форсируем авто-одобрение + планирование, чтобы прогон шёл без ручных шлюзов.
  const s = await loadSettings();
  s.automation.autoApproveSources = true;
  s.automation.autoApproveClips = true;
  s.publishing.autoScheduleReadyClips = true;
  s.clipping.clipsPerVideo = 3;
  await saveSettings(s);

  // Регистрируем все обработчики в одном процессе.
  const regs: Array<[string, string, (c: any) => Promise<void>]> = [
    [Queue.DISCOVERY_RUN, 'discovery', handleDiscovery],
    [Queue.SOURCE_DOWNLOAD, 'download', handleDownload],
    [Queue.SOURCE_ANALYZE, 'analyze', handleAnalyze],
    [Queue.CLIP_CUT, 'cut', handleCut],
    [Queue.CLIP_DUB, 'dub', handleDub],
    [Queue.CLIP_DUB_POLL, 'dub.poll', handleDubPoll],
    [Queue.CLIP_RENDER, 'render', handleRender],
    [Queue.PUBLISH_YOUTUBE, 'publish', handlePublish],
    [Queue.PUBLISH_TIKTOK, 'publish', handlePublish],
    [Queue.PUBLISH_POLL, 'publish.poll', handlePublishPoll],
    [Queue.STATS_COLLECT, 'stats', handleStats],
  ];
  for (const [queue, type, handler] of regs) {
    await registerQueue({ queue, type, prefetch: 4, handler, onDeadMarkFailed: noopFailed });
  }

  // Минимальный scheduler.
  const timers = [
    setInterval(() => void relayOutbox(), 500),
    setInterval(() => void dispatchPublications(), 1000),
    setInterval(() => void autoplanReadyVariants().catch(() => {}), 1000),
  ];

  // Создаём правило и запускаем поиск.
  // licenseFilter=creativeCommon → mock-источники получают права CREATIVE_COMMONS
  // автоматически, поэтому авто-одобрение проходит блокировку прав.
  const rule = await prisma.discoveryRule.create({
    data: {
      name: 'E2E rule',
      platform: 'YOUTUBE',
      keywords: ['e2e'],
      minViews: 10_000_000,
      autoApprove: true,
      enabled: true,
      licenseFilter: 'creativeCommon',
    },
  });
  await publishJob(Queue.DISCOVERY_RUN, msg(JobType.DISCOVERY, 'rule', rule.id));

  // Ждём публикацию в PUBLISHED.
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const published = await prisma.publication.count({ where: { status: PublicationStatus.PUBLISHED } });
    if (published > 0) {
      console.log(`✅ E2E успех: опубликовано публикаций = ${published}`);
      timers.forEach(clearInterval);
      await prisma.$disconnect();
      process.exit(0);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  console.error('❌ E2E таймаут: ни одна публикация не достигла PUBLISHED');
  const counts = await prisma.publication.groupBy({ by: ['status'], _count: true });
  console.error('Публикации по статусам:', counts);
  process.exit(1);
}

main().catch((e) => {
  console.error('E2E crashed', e);
  process.exit(1);
});
