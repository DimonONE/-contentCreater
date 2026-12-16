import { memeText, type MemePanel } from '@content-move/shared';
import { prisma } from './client.js';

/** Тексты последних мемов на языке — передаём модели, чтобы не повторялась. */
export async function recentMemeTexts(lang: string, take = 40): Promise<string[]> {
  const rows = await prisma.meme.findMany({ where: { lang }, orderBy: { createdAt: 'desc' }, take, select: { panels: true } });
  return rows.map((m) => memeText(m.panels as unknown as MemePanel[]));
}
