import { Controller, Get } from '@nestjs/common';
import { prisma } from '@content-move/db';
import { fetchQueueStats, getElevenlabsBudget, getYoutubeQuota, loadSettings } from '@content-move/queue';
import type { DashboardSummary } from '@content-move/shared';

@Controller('dashboard')
export class DashboardController {
  @Get('summary')
  async summary(): Promise<DashboardSummary> {
    const settings = await loadSettings();
    const [sources, clips, variants, pubs] = await Promise.all([
      prisma.sourceVideo.groupBy({ by: ['status'], _count: true }),
      prisma.clip.groupBy({ by: ['status'], _count: true }),
      prisma.clipVariant.groupBy({ by: ['status'], _count: true }),
      prisma.publication.groupBy({ by: ['status'], _count: true }),
    ]);

    const stages: Record<string, number> = {};
    for (const g of sources) stages[`source.${g.status}`] = g._count;
    for (const g of clips) stages[`clip.${g.status}`] = g._count;
    for (const g of variants) stages[`variant.${g.status}`] = g._count;
    for (const g of pubs) stages[`publication.${g.status}`] = g._count;

    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endToday = new Date(startToday.getTime() + 86_400_000);
    const endTomorrow = new Date(endToday.getTime() + 86_400_000);

    const [postsToday, postsTomorrow, errors24h] = await Promise.all([
      prisma.publication.count({ where: { scheduledAt: { gte: startToday, lt: endToday } } }),
      prisma.publication.count({ where: { scheduledAt: { gte: endToday, lt: endTomorrow } } }),
      prisma.job.count({ where: { status: 'FAILED', finishedAt: { gte: new Date(now.getTime() - 86_400_000) } } }),
    ]);

    const datePt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
    const month = now.toISOString().slice(0, 7);

    return {
      stages,
      postsToday,
      postsTomorrow,
      errors24h,
      youtubeQuota: {
        used: await getYoutubeQuota(datePt),
        budget: settings.discovery.youtubeSearchDailyQuota,
      },
      elevenlabsBudget: {
        usedMinutes: await getElevenlabsBudget(month),
        budgetMinutes: settings.dubbing.monthlyBudgetMinutes,
      },
      queues: await fetchQueueStats(),
    };
  }
}
