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

describe('musicAudioGraph', () => {
  it('duck: обе дорожки выравниваются до сведения, музыка ниже и с затуханием', async () => {
    const { musicAudioGraph } = await import('./ffmpeg.js');
    const g = musicAudioGraph({ path: 'm.mp3', mix: 'duck', volumeDb: -16, fadeOutS: 2 }, 58);
    const [music, voice] = g.split(';');
    expect(music).toMatch(/^\[2:a\].*loudnorm=I=-16.*volume=-16dB.*afade=t=out:st=56\.00:d=2\[m\]$/);
    expect(voice).toMatch(/^\[1:a\].*loudnorm=I=-16.*asplit/);
    expect(g).toContain('sidechaincompress');
    expect(g.endsWith('loudnorm=I=-14:TP=-1.5:LRA=11[aout]')).toBe(true);
  });

  it('replace: только музыка, без дорожки клипа', async () => {
    const { musicAudioGraph } = await import('./ffmpeg.js');
    const g = musicAudioGraph({ path: 'm.mp3', mix: 'replace', volumeDb: -3, fadeOutS: 2 }, 30);
    expect(g).not.toContain('[1:a]');
    expect(g.endsWith('[aout]')).toBe(true);
  });
});
