/**
 * Мемы: идеи (LLM) и картинки. Бесплатно:
 *  - Cloudflare Workers AI (10 000 нейронов в день) — CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN;
 *  - без ключа — Pollinations: проще качеством, 1 картинка в 45 с, на ней остаётся логотип сервиса.
 */
import { ErrorCode, isSameJoke, memeText, parseMemeIdeas, WorkerError, type MemeIdea } from '@content-move/shared';

const cf = () => {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  return account && token ? { base: `https://api.cloudflare.com/client/v4/accounts/${account}/ai`, headers: { Authorization: `Bearer ${token}` } } : null;
};
const imageModel = () => process.env.MEME_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-4b';
const textModel = () => process.env.MEME_TEXT_MODEL || '@cf/google/gemma-4-26b-a4b-it';

export const memeProvider = (): 'cloudflare' | 'pollinations' => (cf() ? 'cloudflare' : 'pollinations');

async function failure(name: string, res: Response): Promise<WorkerError> {
  const body = (await res.text().catch(() => '')).slice(0, 300);
  if (res.status === 401 || res.status === 403) return WorkerError.fatal(ErrorCode.IMAGE_FAILED, `${name}: ключ не подошёл (${res.status})`);
  if (res.status === 429 && /neuron|allocation/i.test(body)) {
    return WorkerError.fatal(ErrorCode.QUOTA_EXCEEDED, `${name}: бесплатный лимит на сегодня исчерпан, обновится в 00:00 UTC`);
  }
  return WorkerError.retryable(ErrorCode.IMAGE_FAILED, `${name}: ${res.status} ${body}`);
}

/** Бесплатный лимит Pollinations — 1 картинка в 45 с; воркер рисует по одной и ждёт своей очереди. */
const FREE_INTERVAL_MS = 48_000;
let freeSlotAt = 0;

export async function generateMemeImage(prompt: string, width: number, height: number): Promise<Buffer> {
  const full = `${prompt}. No text, no letters, no captions, no watermark, no logos.`.slice(0, 2000);
  const seed = Math.floor(Math.random() * 1e9);
  const c = cf();
  if (!c) {
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(full.slice(0, 900))}?width=${width}&height=${height}&seed=${seed}&safe=true`;
    await new Promise((r) => setTimeout(r, Math.max(0, freeSlotAt - Date.now())));
    const res = await fetch(url, { signal: AbortSignal.timeout(120_000) }).finally(() => {
      freeSlotAt = Date.now() + FREE_INTERVAL_MS;
    });
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw await failure('Pollinations', res);
    return Buffer.from(await res.arrayBuffer());
  }
  const form = new FormData();
  for (const [k, v] of Object.entries({ prompt: full, width, height, seed })) form.append(k, String(v));
  const res = await fetch(`${c.base}/run/${imageModel()}`, { method: 'POST', headers: c.headers, body: form, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw await failure('Cloudflare', res);
  const data = (await res.json()) as { result?: { image?: string } };
  if (!data.result?.image) throw WorkerError.retryable(ErrorCode.IMAGE_FAILED, 'Cloudflare: пустой ответ');
  return Buffer.from(data.result.image, 'base64');
}

const SYSTEM = `You write original image memes for TikTok. Reply with JSON only.
What makes them work:
- One painfully specific everyday situation the viewer recognises ("when you said 'on my way' from the shower"), never a general observation, pun or moral.
- The text sets up the situation; the picture is the punchline: an expressive reaction or absurd scene. The text never describes the picture, and the picture must obviously answer the text: the subject acts out that exact situation with the right props.
- Up to 12 words per text, spoken language, no emoji, no hashtags, no exclamation marks.
- Pictures: one clear subject with a readable emotion, usually an animal or an object in a human situation, always a realistic candid phone photo, never an illustration, odd details. Describe subject, expression, pose, place and light in English.
- No real people, brands, or characters from films, anime or games. No politics, religion, tragedies, slurs, sex, or jokes about nationality, looks or illness.
Layouts:
- "caption": 1 panel, "text" above the picture. Default choice.
- "classic": 1 panel, "text" on top and "bottomText" at the bottom (setup, then twist).
- "duo": 2 panels, expectation vs reality or before vs after, the same subject in both prompts.
Schema: {"memes":[{"layout":"caption","panels":[{"prompt":"...","text":"...","bottomText":null}],"caption":"short post caption","hashtags":["..."]}]}`;

/** Образцы тона: конкретная ситуация, разговорный язык. Модель берёт стиль, не сами шутки. */
const EXAMPLES = {
  ru: [
    'Я в 3 часа ночи, после «ещё одна серия и спать»',
    'Созвон на пять минут / Второй час созвона',
    'Сказал «уже выхожу», лёжа под одеялом',
    'Когда зашёл в магазин за хлебом, а на кассе 4 700',
    'Мама: «у нас дома есть еда». Еда дома:',
    'Начальник печатает… уже четыре минуты',
  ],
  en: [
    '"On my way!" me:',
    'me at 3am after "one more episode"',
    'quick five minute call / hour two',
    'when the boss has been typing for four minutes',
    'went in for milk, spent $140',
    'me pretending to look for my wallet',
  ],
};

/** Придумать мемы. recent — тексты последних, чтобы не повторяться. */
export async function generateMemeIdeas(p: { topic?: string; lang: 'ru' | 'en'; count: number; recent: string[] }): Promise<MemeIdea[]> {
  const user = [
    // Запас: повторы ниже отбрасываем.
    `Write ${p.count + 4} memes, each about a different situation. Mix the layouts.`,
    `Texts with the right tone (these jokes are taken: match the style, invent other situations):\n${EXAMPLES[p.lang].map((t) => `- ${t}`).join('\n')}`,
    `Language of text, bottomText, caption and hashtags: ${p.lang === 'ru' ? 'Russian, natural and colloquial, not translated from English' : 'English'}. "prompt" is always English.`,
    p.topic ? `Topic: ${p.topic}` : 'Pick different topics: work, sleep, money, food, pets, friends, chats, sport, delivery, studying.',
    p.recent.length ? `Already used, do not repeat these or their ideas:\n${p.recent.map((t) => `- ${t}`).join('\n')}` : '',
  ].join('\n');
  const c = cf();
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: user },
  ];
  const res = await fetch(c ? `${c.base}/v1/chat/completions` : 'https://text.pollinations.ai/openai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...c?.headers },
    body: JSON.stringify({ model: c ? textModel() : 'openai', messages, ...(c ? { max_tokens: 6000, temperature: 1, chat_template_kwargs: { enable_thinking: false } } : {}) }),
    signal: AbortSignal.timeout(55_000),
  });
  if (!res.ok) throw await failure(c ? 'Cloudflare' : 'Pollinations', res);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const used = [...EXAMPLES[p.lang], ...p.recent];
  const ideas: MemeIdea[] = [];
  for (const idea of parseMemeIdeas(data.choices?.[0]?.message?.content ?? '')) {
    const text = memeText(idea.panels);
    if (ideas.length >= p.count || used.some((u) => isSameJoke(u, text))) continue;
    used.push(text);
    ideas.push(idea);
  }
  if (!ideas.length) throw WorkerError.retryable(ErrorCode.LLM_FAILED, 'Модель не вернула подходящих идей — попробуйте ещё раз');
  return ideas;
}
