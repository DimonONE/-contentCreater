/** Мемы: форматы, схема идеи от LLM и DTO. */
import { z } from 'zod';

export const MEME_LAYOUTS = ['caption', 'classic', 'duo'] as const;
export type MemeLayout = (typeof MEME_LAYOUTS)[number];

export const memePanelSchema = z.object({
  /** Описание картинки для генератора (на английском, без текста на изображении) */
  prompt: z.string().trim().min(3).max(1200),
  text: z.string().trim().max(160).default(''),
  /** Только classic: нижняя строка */
  bottomText: z.string().trim().max(160).nullish(),
});
export type MemePanel = z.infer<typeof memePanelSchema> & { imageKey?: string };

const ideaShape = z.object({
  layout: z.enum(MEME_LAYOUTS),
  panels: z.array(memePanelSchema).min(1).max(2),
  caption: z.string().trim().max(300).default(''),
  hashtags: z.array(z.string()).max(10).default([]),
});
export const memeIdeaSchema = ideaShape
  .refine((m) => m.panels.length === (m.layout === 'duo' ? 2 : 1), { message: 'Формату «две картинки» нужно две картинки, остальным — одна' })
  .refine((m) => m.panels.every((p) => p.text || p.bottomText), { message: 'Добавьте текст мема' });
export type MemeIdea = z.infer<typeof memeIdeaSchema>;

export const normalizeHashtags = (tags: string[]): string[] => [
  ...new Set(tags.map((t) => `#${t.replace(/[^\p{L}\p{N}_]/gu, '')}`).filter((t) => t.length > 1)),
];

/** Основы слов (первые 4 буквы, ё = е) — чтобы «печатает» и «печатал» совпадали. */
const stems = (t: string): Set<string> => new Set((t.toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]{3,}/gu) ?? []).map((w) => w.slice(0, 4)));

/** Та же шутка другими словами: совпало больше половины основ более короткого текста. */
export function isSameJoke(a: string, b: string): boolean {
  const [x, y] = [stems(a), stems(b)];
  const min = Math.min(x.size, y.size);
  return min >= 2 && [...x].filter((w) => y.has(w)).length / min > 0.5;
}

export const memeText = (panels: { text: string; bottomText?: string | null }[]): string =>
  panels.map((p) => [p.text, p.bottomText].filter(Boolean).join(' / ')).join(' | ');

/**
 * Ответ LLM → идеи. Модели оборачивают JSON в текст и ```; битые идеи отбрасываем,
 * чтобы одна ошибка не губила всю пачку.
 */
export function parseMemeIdeas(raw: string): MemeIdea[] {
  const start = raw.search(/[[{]/);
  const end = Math.max(raw.lastIndexOf(']'), raw.lastIndexOf('}'));
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = Array.isArray(data) ? data : (data as { memes?: unknown }).memes;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const r = memeIdeaSchema.safeParse(item);
    return r.success ? [{ ...r.data, hashtags: normalizeHashtags(r.data.hashtags) }] : [];
  });
}

export const generateMemesDto = z.object({
  topic: z.string().trim().max(200).optional(),
  lang: z.enum(['ru', 'en']),
  count: z.number().int().min(1).max(6),
});
export const createMemeDto = z.object({ lang: z.enum(['ru', 'en']), idea: memeIdeaSchema });
export const patchMemeDto = z.object({ idea: memeIdeaSchema });
