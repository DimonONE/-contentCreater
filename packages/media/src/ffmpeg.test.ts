import { describe, expect, it } from 'vitest';
import { wrapText } from './ffmpeg.js';

describe('wrapText', () => {
  it('переносит хук по словам в пределах лимита', () => {
    const lines = wrapText('Ты не поверишь, что было дальше #1', 26);
    expect(lines).toEqual(['Ты не поверишь, что было', 'дальше #1']);
    expect(lines.every((l) => l.length <= 26)).toBe(true);
  });

  it('короткий текст остаётся одной строкой, длинное слово не режется', () => {
    expect(wrapText('  Смотри  до конца ', 26)).toEqual(['Смотри до конца']);
    expect(wrapText('a supercalifragilisticexpialidocious b', 10)).toEqual(['a', 'supercalifragilisticexpialidocious', 'b']);
  });
});
