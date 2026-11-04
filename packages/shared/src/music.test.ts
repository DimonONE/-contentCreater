import { describe, expect, it } from 'vitest';
import { musicAttribution, pickMusicTrack } from './music.js';

const t = (id: string, mood: string, extra: object = {}) => ({
  id, title: id, artist: 'A', license: 'CC0', mood, fileKey: `music/${id}.mp3`, enabled: true, ...extra,
});
const tracks = [t('e1', 'epic'), t('e2', 'epic'), t('c1', 'calm'), t('off', 'epic', { enabled: false }), t('nofile', 'epic', { fileKey: null })];
const on = { enabled: true, defaultMood: 'epic' };

describe('pickMusicTrack', () => {
  it('none — без музыки; явный id — даже при выключенной музыке', () => {
    expect(pickMusicTrack('none', tracks, on, 'x')).toBeNull();
    expect(pickMusicTrack('c1', tracks, { ...on, enabled: false }, 'x')?.id).toBe('c1');
  });
  it('выключенный трек или без файла не выбирается даже явно', () => {
    expect(pickMusicTrack('off', tracks, on, 'x')).toBeNull();
    expect(pickMusicTrack('nofile', tracks, on, 'x')).toBeNull();
  });
  it('auto — только при включённой музыке, по настроению и стабильно для клипа', () => {
    expect(pickMusicTrack('auto', tracks, { ...on, enabled: false }, 'clip-1')).toBeNull();
    const a = pickMusicTrack('auto', tracks, on, 'clip-1');
    expect(['e1', 'e2']).toContain(a?.id);
    expect(pickMusicTrack('auto', tracks, on, 'clip-1')?.id).toBe(a?.id);
  });
  it('нет треков нужного настроения — любой доступный', () => {
    expect(pickMusicTrack('auto', tracks, { enabled: true, defaultMood: 'funny' }, 's')).not.toBeNull();
  });
});

describe('musicAttribution', () => {
  it('CC BY требует атрибуцию, CC0 — нет', () => {
    expect(musicAttribution({ title: 'Heroic Age', artist: 'Kevin MacLeod', license: 'CC-BY', sourceUrl: 'https://incompetech.com' }))
      .toBe('Музыка: «Heroic Age» — Kevin MacLeod (CC BY 4.0) https://incompetech.com');
    expect(musicAttribution({ title: 'X', artist: 'Y', license: 'CC0' })).toBeNull();
  });
});
