import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { renderMeme, wrapMeme } from './meme.js';

describe('wrapMeme', () => {
  const w = (s: string) => s.length;
  it('переносит по словам', () => expect(wrapMeme('когда сказал уже еду', 12, w)).toEqual(['когда сказал', 'уже еду']));
  it('режет слишком длинное слово', () => expect(wrapMeme('ааааааааа б', 4, w)).toEqual(['аааа', 'аааа', 'а б']));
});

describe('renderMeme', () => {
  const pic = createCanvas(64, 64).toBuffer('image/png');
  it.each(['caption', 'classic', 'duo'] as const)('%s → JPEG 1080×1440', async (layout) => {
    const n = layout === 'duo' ? 2 : 1;
    const out = await loadImage(await renderMeme(layout, Array(n).fill({ text: 'Текст '.repeat(20), bottomText: 'Низ' }), Array(n).fill(pic)));
    expect([out.width, out.height]).toEqual([1080, 1440]);
  });
});
