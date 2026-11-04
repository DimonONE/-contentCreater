/**
 * Фоновая музыка: выбор трека для клипа и текст атрибуции.
 * Чистые функции — используются рендером (выбор) и автопланом (описание поста).
 */
import { ATTRIBUTION_LICENSES } from './enums.js';

export interface MusicTrackLike {
  id: string;
  title: string;
  artist: string;
  license: string;
  sourceUrl?: string | null;
  mood: string;
  fileKey?: string | null;
  enabled: boolean;
}

/**
 * clipMusic: auto | none | id трека.
 *  - id — явный выбор оператора, работает даже при выключенной музыке в настройках;
 *  - auto — только если музыка включена: трек настроения по умолчанию (иначе любой),
 *    стабильно для клипа (seed), чтобы перерендер не менял музыку.
 */
export function pickMusicTrack<T extends MusicTrackLike>(
  clipMusic: string,
  tracks: T[],
  opts: { enabled: boolean; defaultMood: string },
  seed: string,
): T | null {
  const usable = tracks.filter((t) => t.enabled && t.fileKey);
  if (clipMusic === 'none') return null;
  if (clipMusic !== 'auto') return usable.find((t) => t.id === clipMusic) ?? null;
  if (!opts.enabled || usable.length === 0) return null;
  const byMood = usable.filter((t) => t.mood === opts.defaultMood);
  const pool = byMood.length ? byMood : usable;
  return pool[hash(seed) % pool.length]!;
}

/** «Музыка: «Title» — Artist (CC BY) url» для лицензий с обязательной атрибуцией. */
export function musicAttribution(track: Pick<MusicTrackLike, 'title' | 'artist' | 'license' | 'sourceUrl'>): string | null {
  if (!ATTRIBUTION_LICENSES.includes(track.license)) return null;
  const license = track.license === 'CC-BY' ? 'CC BY 4.0' : track.license;
  return `Музыка: «${track.title}» — ${track.artist} (${license})${track.sourceUrl ? ` ${track.sourceUrl}` : ''}`;
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
