/**
 * Генерация ASS-субтитров по словам (ТЗ 6.4). Таймкоды берутся из переведённого
 * транскрипта (SRT из ElevenLabs или из STT). Стиль — крупный, по центру.
 */
import type { Word } from '@content-move/shared';

function assTime(ms: number): string {
  const cs = Math.round(ms / 10);
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

export interface SubtitleStyleOptions {
  fontName?: string;
  fontSize?: number;
  primaryColour?: string; // &HAABBGGRR
  outline?: number;
  marginV?: number;
}

/**
 * Собирает слова в фразы (по ~5 слов или паузе) и рендерит ASS, подсвечивая
 * текущее слово. offsetMs — сдвиг, если субтитры строятся относительно начала клипа.
 */
export function buildAss(words: Word[], opts: SubtitleStyleOptions = {}, offsetMs = 0): string {
  const style = {
    fontName: opts.fontName ?? 'Arial',
    fontSize: opts.fontSize ?? 72,
    primaryColour: opts.primaryColour ?? '&H00FFFFFF',
    outline: opts.outline ?? 3,
    marginV: opts.marginV ?? 220,
  };

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Default,${style.fontName},${style.fontSize},${style.primaryColour},&H00000000,&H64000000,1,${style.outline},1,2,60,60,${style.marginV}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  // Группируем в короткие фразы (по 3 слова) — для вертикали 9:16 они помещаются
  // в одну-две строки по центру; при длинных словах WrapStyle 0 переносит сам.
  const lines: string[] = [];
  const groupSize = 3;
  for (let i = 0; i < words.length; i += groupSize) {
    const group = words.slice(i, i + groupSize);
    if (group.length === 0) continue;
    const start = Math.max(0, group[0]!.startMs - offsetMs);
    const end = Math.max(start + 1, group[group.length - 1]!.endMs - offsetMs);
    const text = group.map((w) => w.text).join(' ').replace(/\n/g, ' ');
    lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Default,,0,0,0,,${text}`);
  }

  return header + lines.join('\n') + '\n';
}

/** Парсинг SRT (из ElevenLabs Dubbing) в список слов для buildAss. */
export function parseSrtToWords(srt: string): Word[] {
  const words: Word[] = [];
  const blocks = srt.split(/\r?\n\r?\n/);
  const toMs = (t: string): number => {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(t);
    if (!m) return 0;
    return (+m[1]! * 3600 + +m[2]! * 60 + +m[3]!) * 1000 + +m[4]!;
  };
  for (const block of blocks) {
    const lines = block.trim().split(/\r?\n/);
    const timeLine = lines.find((l) => l.includes('-->'));
    if (!timeLine) continue;
    const [a, b] = timeLine.split('-->').map((s) => s.trim());
    const start = toMs(a!);
    const end = toMs(b!);
    const text = lines.slice(lines.indexOf(timeLine) + 1).join(' ').trim();
    const tokens = text.split(/\s+/).filter(Boolean);
    const per = tokens.length ? (end - start) / tokens.length : 0;
    tokens.forEach((tk, i) => {
      words.push({ text: tk, startMs: Math.round(start + per * i), endMs: Math.round(start + per * (i + 1)) });
    });
  }
  return words;
}
