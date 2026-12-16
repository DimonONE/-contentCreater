/** Сборка мема: картинки + текст → JPEG 1080×1440 (3:4, фото-пост TikTok). */
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import type { MemeLayout, MemePanel } from '@content-move/shared';

export const MEME_W = 1080;
export const MEME_H = 1440;
const PAD = 56;

let fontsReady = false;
function fonts(): void {
  if (fontsReady) return;
  for (const name of ['Oswald', 'Rubik']) GlobalFonts.registerFromPath(fileURLToPath(new URL(`../assets/${name}.ttf`, import.meta.url)), `Meme${name}`);
  fontsReady = true;
}

/** Размер картинки для генератора под формат (кратно 16). */
export const memeImageSize = (layout: MemeLayout): { width: number; height: number } =>
  layout === 'classic' ? { width: 768, height: 1024 } : layout === 'duo' ? { width: 1024, height: 688 } : { width: 1024, height: 1024 };

/** Перенос по словам; слово длиннее строки режется посимвольно. */
export function wrapMeme(text: string, maxW: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && measure(`${line} ${word}`) <= maxW) {
      line += ` ${word}`;
      continue;
    }
    if (line) lines.push(line);
    while (measure(word) > maxW && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && measure(word.slice(0, n)) > maxW) n -= 1;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Самый крупный кегль, при котором текст помещается в maxH. */
function fit(ctx: SKRSContext2D, text: string, font: (px: number) => string, from: number, maxH: number, lh: number) {
  for (let px = from; ; px -= 4) {
    ctx.font = font(px);
    const lines = wrapMeme(text, MEME_W - PAD * 2, (s) => ctx.measureText(s).width);
    const height = lines.length * px * lh;
    if (height <= maxH || px <= 28) return { px, lines, height };
  }
}

function cover(ctx: SKRSContext2D, img: Image, x: number, y: number, w: number, h: number): void {
  const k = Math.max(w / img.width, h / img.height);
  const sw = w / k;
  const sh = h / k;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/** Белый текст с чёрной обводкой; y — верх блока или низ (bottom). */
function outlined(ctx: SKRSContext2D, text: string, y: number, maxH: number, bottom: boolean): void {
  if (!text) return;
  const t = fit(ctx, text.toUpperCase(), (px) => `700 ${px}px MemeOswald, "Noto Color Emoji"`, 104, maxH, 1.18);
  const top = bottom ? y - t.height : y;
  ctx.lineJoin = 'round';
  ctx.lineWidth = t.px * 0.16;
  ctx.strokeStyle = '#000';
  ctx.fillStyle = '#fff';
  t.lines.forEach((l, i) => {
    const cy = top + (i + 0.5) * t.px * 1.18;
    ctx.strokeText(l, MEME_W / 2, cy);
    ctx.fillText(l, MEME_W / 2, cy);
  });
}

export async function renderMeme(layout: MemeLayout, panels: Pick<MemePanel, 'text' | 'bottomText'>[], images: Buffer[]): Promise<Buffer> {
  fonts();
  const canvas = createCanvas(MEME_W, MEME_H);
  const ctx = canvas.getContext('2d');
  // Шрифты вариативные: жирность из ctx.font Skia к ним не применяет.
  ctx.fontVariationSettings = '"wght" 700';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, MEME_W, MEME_H);
  const imgs = await Promise.all(images.map((b) => loadImage(b)));
  const first = panels[0]!;

  // classic без нижней строки: текст над картинкой, чтобы не закрывал героя.
  if (layout === 'caption' || (layout === 'classic' && !(first.text && first.bottomText))) {
    const t = fit(ctx, [first.text, first.bottomText].filter(Boolean).join(' '), (px) => `600 ${px}px MemeRubik, "Noto Color Emoji"`, 76, 420, 1.22);
    const bar = Math.max(260, Math.round(t.height + PAD * 2));
    ctx.fillStyle = '#111';
    t.lines.forEach((l, i) => ctx.fillText(l, MEME_W / 2, (bar - t.height) / 2 + (i + 0.5) * t.px * 1.22));
    cover(ctx, imgs[0]!, 0, bar, MEME_W, MEME_H - bar);
  } else if (layout === 'classic') {
    cover(ctx, imgs[0]!, 0, 0, MEME_W, MEME_H);
    outlined(ctx, first.text, PAD, 380, false);
    outlined(ctx, first.bottomText ?? '', MEME_H - PAD, 380, true);
  } else {
    const h = MEME_H / 2;
    panels.forEach((p, i) => {
      cover(ctx, imgs[i]!, 0, i * h, MEME_W, h);
      outlined(ctx, p.text, (i + 1) * h - 32, 260, true);
    });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, h - 4, MEME_W, 8);
  }
  return canvas.toBuffer('image/jpeg', 92);
}
