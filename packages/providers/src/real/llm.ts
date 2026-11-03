/**
 * LLM-адаптер (ТЗ 4, 6.3): Claude или OpenAI через общий интерфейс, строгий
 * JSON-ответ по схеме (валидируется zod на стороне воркера). Поиск моментов,
 * перевод, заголовки/описания/хештеги.
 */
import { clipMomentsSchema, Language, type ClipMoment } from '@content-move/shared';
import type { GeneratedMeta, LlmProvider, MomentRequest } from '../types.js';

type Provider = 'anthropic' | 'openai';

export class RealLlmProvider implements LlmProvider {
  readonly name: string;
  constructor(
    private readonly provider: Provider = (process.env.LLM_PROVIDER as Provider) ?? 'anthropic',
    private readonly apiKey = process.env.LLM_API_KEY ?? '',
  ) {
    this.name = provider;
  }

  private async complete(system: string, user: string): Promise<string> {
    if (this.provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: 'claude-opus-4-8',
          max_tokens: 2048,
          system,
          messages: [{ role: 'user', content: user }],
        }),
      });
      if (!res.ok) throw new Error(`anthropic ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as { content: { text: string }[] };
      return data.content.map((c) => c.text).join('');
    }
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) throw new Error(`openai ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as { choices: { message: { content: string } }[] };
    return data.choices[0]?.message.content ?? '';
  }

  async findMoments(req: MomentRequest): Promise<ClipMoment[]> {
    const transcript = req.segments
      .map((s) => `[${s.startMs}-${s.endMs}] ${s.text}`)
      .join('\n')
      .slice(0, 12000);
    const system =
      'Ты — редактор коротких вертикальных видео. Находишь самые яркие моменты для Shorts/TikTok. ' +
      'Отвечай ТОЛЬКО валидным JSON-массивом объектов {start_ms,end_ms,title,hook_text,reason,score}.';
    const user =
      `Транскрипт с таймкодами (мс):\n${transcript}\n\n` +
      `Пики/сцены: ${req.scenes.map((s) => s.tMs).join(', ')}\n` +
      `Ограничения: длительность клипа ${req.clipMinS}-${req.clipMaxS} c, ` +
      `количество ${req.clipsPerVideo}. Границы не должны резать слова. score 0-100.`;
    const raw = await this.complete(system, user);
    const json = JSON.parse(extractJson(raw)) as unknown[];
    // Нормализуем snake_case → camelCase перед валидацией.
    const normalized = (json as Record<string, unknown>[]).map((m) => ({
      startMs: m.start_ms ?? m.startMs,
      endMs: m.end_ms ?? m.endMs,
      title: m.title,
      hookText: m.hook_text ?? m.hookText,
      reason: m.reason,
      score: m.score,
    }));
    return clipMomentsSchema.parse(normalized);
  }

  async translate(text: string, targetLang: Language): Promise<string> {
    const raw = await this.complete(
      `Переведи текст на ${targetLang === Language.RU ? 'русский' : 'английский'}. Верни только перевод.`,
      text,
    );
    return raw.trim();
  }

  async generateMeta(params: {
    title: string;
    transcriptExcerpt: string;
    targetLang: Language;
    sourceAuthor: string;
  }): Promise<GeneratedMeta> {
    const lang = params.targetLang === Language.RU ? 'русском' : 'английском';
    const raw = await this.complete(
      `Сгенерируй для короткого видео заголовок (≤100 символов), описание и 3-5 хештегов на ${lang} языке. ` +
        'Ответ — JSON {title, description, hashtags:[]}.',
      `Тема: ${params.title}\nФрагмент: ${params.transcriptExcerpt.slice(0, 1000)}`,
    );
    const data = JSON.parse(extractJson(raw)) as GeneratedMeta;
    return {
      title: data.title.slice(0, 100),
      description: data.description,
      hashtags: data.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)),
    };
  }
}

function extractJson(raw: string): string {
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(raw);
  if (fence) return fence[1]!.trim();
  const arr = raw.indexOf('[');
  const obj = raw.indexOf('{');
  const start = arr === -1 ? obj : obj === -1 ? arr : Math.min(arr, obj);
  return start === -1 ? raw : raw.slice(start);
}
