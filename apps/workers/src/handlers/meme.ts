/**
 * worker-meme: картинки для панелей (если ещё нет) → наложение текста → JPEG.
 * Правка текста не перегенерирует картинку. Повтор после сбоя берёт уже готовые панели.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Prisma, prisma } from '@content-move/db';
import type { WorkerContext } from '@content-move/queue';
import { ErrorCode, WorkerError, type MemeLayout, type MemePanel } from '@content-move/shared';
import { downloadFile, memeImageSize, renderMeme, uploadBuffer } from '@content-move/media';
import { generateMemeImage, memeProvider } from '@content-move/providers';

export async function handleMeme(ctx: WorkerContext): Promise<void> {
  const id = ctx.msg.entityId;
  const meme = await prisma.meme.findUnique({ where: { id } });
  if (!meme) return; // удалён, пока ждал в очереди
  const layout = meme.layout as MemeLayout;
  const panels = meme.panels as unknown as MemePanel[];
  const stamp = Date.now();
  const images: Buffer[] = [];
  let provider = meme.provider;

  for (const [i, panel] of panels.entries()) {
    await ctx.progress('image', 10 + i * 40);
    if (panel.imageKey) {
      images.push(await readFile(await downloadFile(panel.imageKey, join(ctx.tmpDir, `panel-${i}`))));
      continue;
    }
    const { width, height } = memeImageSize(layout);
    const img = await generateMemeImage(panel.prompt, width, height);
    provider = memeProvider();
    panel.imageKey = await uploadBuffer(`memes/${id}/panel-${i}-${stamp}.img`, img);
    images.push(img);
    // Мем могли изменить, пока рисовалась картинка: тогда его доделает новая задача.
    const saved = await prisma.meme.updateMany({ where: { id, updatedAt: meme.updatedAt }, data: { panels: panels as unknown as Prisma.InputJsonValue, provider } });
    if (!saved.count) return;
    meme.updatedAt = (await prisma.meme.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } })).updatedAt;
  }

  const jpeg = await renderMeme(layout, panels, images).catch((e: Error) => {
    throw WorkerError.fatal(ErrorCode.RENDER_FAILED, `Не удалось собрать мем: ${e.message}`);
  });
  const imageKey = await uploadBuffer(`memes/${id}/final-${stamp}.jpg`, jpeg, 'image/jpeg');
  await prisma.meme.updateMany({
    where: { id, updatedAt: meme.updatedAt },
    data: { imageKey, status: 'READY', errorCode: null, errorMessage: null },
  });
  await ctx.progress('done', 100);
}
