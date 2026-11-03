import { describe, expect, it } from 'vitest';
import { buildAss, parseSrtToWords } from './subtitles.js';

describe('subtitles', () => {
  it('парсит SRT в слова с таймкодами', () => {
    const srt = `1\n00:00:00,000 --> 00:00:02,000\nПривет мир\n\n2\n00:00:02,000 --> 00:00:04,000\nкак дела`;
    const words = parseSrtToWords(srt);
    expect(words.length).toBe(4);
    expect(words[0]!.text).toBe('Привет');
    expect(words[0]!.startMs).toBe(0);
    expect(words[3]!.endMs).toBeLessThanOrEqual(4000);
  });

  it('строит валидный ASS с заголовком и диалогами', () => {
    const ass = buildAss([
      { text: 'a', startMs: 0, endMs: 500 },
      { text: 'b', startMs: 500, endMs: 1000 },
    ]);
    expect(ass).toContain('[Script Info]');
    expect(ass).toContain('Dialogue:');
    expect(ass).toContain('PlayResX: 1080');
  });
});
