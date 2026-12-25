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
- Pictures: one clear subject with a readable emotion that fits the situation (use the cast given for each meme), always a realistic candid phone photo, never an illustration, odd details. Describe subject, expression, pose, place and light in English.
- No real people, brands, or characters from films, anime or games. No politics, religion, tragedies, slurs, sex, or jokes about nationality, looks or illness.
Layouts:
- "caption": 1 panel, "text" above the picture. Default choice.
- "classic": 1 panel, "text" on top and "bottomText" at the bottom (setup, then twist).
- "duo": 2 panels, expectation vs reality or before vs after, the same subject in both prompts.
Schema: {"memes":[{"slot":1,"cast":"...","layout":"caption","panels":[{"prompt":"...","text":"...","bottomText":null}],"caption":"short post caption","hashtags":["..."]}]}`;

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

/** Герои картинок: без подсказки модель почти всегда рисует кошек и собак. */
const CASTS = [
  'an ordinary office worker',
  'a student',
  'a grandmother',
  'a dad in his forties',
  'a teenager',
  'a delivery courier',
  'a tired young mother',
  'a gym guy',
  'a cashier',
  'a household object with a human expression',
  'food acting like a person',
  'a car or a bus',
  'a place or a room, no characters',
  'an animal',
];

const now = () => {
  const d = new Date();
  return { ru: d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), en: d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) };
};

const pick = <T,>(list: T[], n: number): T[] => [...list].sort(() => Math.random() - 0.5).slice(0, n);

/** Дневные тренды Google (бесплатно, без ключа); кэш на 3 часа, при сбое — без трендов. */
const trendsCache = new Map<string, { at: number; items: string[] }>();
export async function fetchTrends(lang: 'ru' | 'en'): Promise<string[]> {
  const geo = lang === 'ru' ? 'RU' : 'US';
  const hit = trendsCache.get(geo);
  if (hit && Date.now() - hit.at < 3 * 3600_000) return hit.items;
  try {
    const res = await fetch(`https://trends.google.com/trending/rss?geo=${geo}`, { signal: AbortSignal.timeout(8000) });
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>\s*<title>([^<]+)<\/title>/g)].map((m) => m[1]!.replace(/&apos;/g, "'").replace(/&amp;/g, '&')).slice(0, 20);
    trendsCache.set(geo, { at: Date.now(), items });
    return items;
  } catch {
    return hit?.items ?? [];
  }
}

/** Сезонные поводы по месяцам (0 — январь): что сейчас у всех в голове. */
const SEASON: Record<'ru' | 'en', string[][]> = {
  ru: [
    ['новогодние каникулы', 'первый рабочий день после праздников', 'доедаем оливье', 'зимняя сессия'],
    ['холод и гололёд', '23 февраля: подарок коллегам', 'день святого Валентина'],
    ['8 марта: выбор подарка', 'весна, а снег не тает', 'смена времени года в гардеробе'],
    ['весенняя уборка', 'дача открывается', 'погода меняется каждый час'],
    ['майские праздники и шашлыки', 'дача', 'подготовка к экзаменам'],
    ['начало лета и отпуск', 'выпускные', 'жара'],
    ['отпуск и море', 'жара в офисе без кондиционера'],
    ['конец лета', 'сборы в школу', 'последний отпуск'],
    ['1 сентября', 'снова на работу после отпуска', 'осенняя хандра'],
    ['дожди', 'включили отопление', 'тыквенный латте'],
    ['ноябрьская тьма в 16:00', 'чёрная пятница', 'первый снег'],
    ['подготовка к Новому году', 'новогодние подарки', 'корпоратив', 'годовые отчёты и дедлайны', 'обещания на следующий год', 'зимняя сессия'],
  ],
  en: [
    ['New Year resolutions', 'first week back at work', 'January payday wait'],
    ['Valentine\'s Day', 'cold and flu season', 'Super Bowl snacks'],
    ['spring break', 'clocks going forward', 'March Madness'],
    ['taxes', 'spring cleaning', 'weather changing every hour'],
    ['Mother\'s Day', 'finals week', 'first barbecue'],
    ['start of summer', 'graduations', 'Father\'s Day'],
    ['summer vacation', 'heat wave', 'Fourth of July'],
    ['back to school shopping', 'end of summer', 'last vacation'],
    ['back to school', 'pumpkin spice everything', 'fall'],
    ['Halloween costumes', 'cozy season', 'clocks going back'],
    ['Thanksgiving with family', 'Black Friday', 'dark at 4:30pm'],
    ['Christmas shopping', 'office holiday party', 'year-end deadlines', 'gift wrapping', 'New Year plans'],
  ],
};
const EVERYDAY: Record<'ru' | 'en', string[]> = {
  ru: ['работа и начальник', 'деньги до зарплаты', 'еда и готовка', 'семья и родители', 'друзья и чаты', 'учёба', 'магазины и доставка', 'транспорт и пробки', 'сон', 'спорт и попытки начать'],
  en: ['work and the boss', 'money before payday', 'food and cooking', 'family', 'friends and group chats', 'school', 'shopping and delivery', 'commute', 'sleep', 'trying to get fit'],
};
const ANIMAL = /\b(cats?|kittens?|dogs?|pupp(y|ies)|hamsters?|owls?|turtles?|tortoises?|capybaras?|pugs?|retrievers?|bulldogs?|corgis?|parrots?|raccoons?|foxes|fox|bears?|rabbits?|bunn(y|ies)|animals?|pets?|sloths?|penguins?|monkeys?)\b/i;

/** Ячейки пачки: у каждого мема свои герой и тема. Иначе модель рисует одних котов про одно и то же. */
export function memeSlots(lang: 'ru' | 'en', n: number, topic: string | undefined, trends: string[], now = new Date()) {
  const season = SEASON[lang][now.getMonth()]!;
  const themes = topic
    ? Array(n).fill(topic)
    : pick([...pick(season, Math.ceil(n / 2)), ...pick(EVERYDAY[lang], n)], n);
  // Животные — не больше одного на пачку.
  const people = pick(CASTS.filter((c) => c !== 'an animal'), n);
  const casts = [...people.slice(0, n - 1), Math.random() < 0.5 ? 'an animal' : people[n - 1] ?? 'an animal'];
  return pick(casts, n).map((cast, i) => ({ slot: i + 1, cast, theme: themes[i % themes.length]! }));
}

/** Придумать мемы. recent — тексты последних, чтобы не повторяться. */
export async function generateMemeIdeas(p: { topic?: string; lang: 'ru' | 'en'; count: number; recent: string[] }): Promise<MemeIdea[]> {
  const trends = p.topic ? [] : await fetchTrends(p.lang);
  // Запас: повторы и мемы не с тем героем ниже отбрасываем.
  const slots = memeSlots(p.lang, p.count + 3, p.topic, trends);
  // По 3 ячейки на запрос, параллельно: один большой запрос модель пишет дольше минуты.
  const groups = Array.from({ length: Math.ceil(slots.length / 3) }, (_, i) => slots.slice(i * 3, i * 3 + 3));
  const results = await Promise.allSettled(groups.map((g, i) => askIdeas(p, g, i === 0 ? trends : [])));
  const raw = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (!raw.length && failed) throw failed.reason;

  const used = [...EXAMPLES[p.lang], ...p.recent];
  const ideas: MemeIdea[] = [];
  const animalOk = slots.some((s) => s.cast === 'an animal') ? 1 : 0;
  let animals = 0;
  for (const idea of raw) {
    const text = memeText(idea.panels);
    if (ideas.length >= p.count || used.some((u) => isSameJoke(u, text))) continue;
    const isAnimal = idea.panels.some((x) => ANIMAL.test(x.prompt));
    if (isAnimal && animals >= animalOk) continue;
    animals += Number(isAnimal);
    used.push(text);
    ideas.push(idea);
  }
  if (!ideas.length) throw WorkerError.retryable(ErrorCode.LLM_FAILED, 'Модель не вернула подходящих идей — попробуйте ещё раз');
  return ideas;
}

async function askIdeas(p: { lang: 'ru' | 'en'; recent: string[] }, slots: ReturnType<typeof memeSlots>, trends: string[]): Promise<MemeIdea[]> {
  const user = [
    `Fill each slot with one meme, in order. The picture's main subject MUST be the slot's cast, and the joke MUST be about the slot's theme. Mix the layouts.`,
    `Slots:\n${slots.map((s, i) => `${i + 1}. cast: ${s.cast}; theme: ${s.theme}`).join('\n')}`,
    `Return "slot" and "cast" in every meme exactly as given.`,
    `Texts with the right tone (these jokes are taken: match the style, invent other situations):\n${EXAMPLES[p.lang].map((t) => `- ${t}`).join('\n')}`,
    `Language of text, bottomText, caption and hashtags: ${p.lang === 'ru' ? 'Russian, natural and colloquial, not translated from English' : 'English'}. "prompt" is always English.`,
    `Today is ${p.lang === 'ru' ? now().ru : now().en}.`,
    trends.length
      ? `Trending searches today. You may swap the theme of one slot for one of these, only if a harmless everyday joke fits; skip people, sport results, politics, war, crime and disasters:\n${trends.join('; ')}`
      : '',
    p.recent.length ? `Already used, do not repeat these or their ideas:\n${p.recent.slice(0, 25).map((t) => `- ${t}`).join('\n')}` : '',
  ].join('\n');
  const c = cf();
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: user },
  ];
  const res = await fetch(c ? `${c.base}/v1/chat/completions` : 'https://text.pollinations.ai/openai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...c?.headers },
    body: JSON.stringify({ model: c ? textModel() : 'openai', messages, ...(c ? { max_tokens: 2500, temperature: 1, chat_template_kwargs: { enable_thinking: false } } : {}) }),
    signal: AbortSignal.timeout(50_000),
  });
  if (!res.ok) throw await failure(c ? 'Cloudflare' : 'Pollinations', res);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return parseMemeIdeas(data.choices?.[0]?.message?.content ?? '');
}
