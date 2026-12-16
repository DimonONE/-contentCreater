import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useMediaUrl } from '../lib/media.js';
import { PUB_STATUS } from '../lib/publications.js';
import { ConfirmButton, fmtWhen } from '../components/ConfirmButton.js';
import { Sheet } from '../components/Sheet.js';
import { PublicationSheet } from '../components/PublicationSheet.js';
import { TikTokPostSheet } from '../components/TikTokPostSheet.js';

type Layout = 'caption' | 'classic' | 'duo';
interface Panel { prompt: string; text: string; bottomText?: string | null }
interface Idea { layout: Layout; panels: Panel[]; caption: string; hashtags: string[] }
interface Meme extends Idea {
  id: string;
  lang: string;
  topic: string | null;
  imageKey: string | null;
  status: 'GENERATING' | 'READY' | 'FAILED';
  errorMessage: string | null;
  createdAt: string;
  publications: { id: string; status: string }[];
}

const LAYOUTS: [Layout, string][] = [
  ['caption', 'Текст над картинкой'],
  ['classic', 'Текст сверху и снизу'],
  ['duo', 'Две картинки'],
];
const EMPTY: Idea = { layout: 'caption', panels: [{ prompt: '', text: '' }], caption: '', hashtags: [] };

function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  const raw = (error as Error).message;
  let msg = raw;
  try {
    msg = JSON.parse(raw).message ?? raw;
  } catch {
    /* текст как есть */
  }
  return <div className="text-sm text-red-600">{msg}</div>;
}

/** Мемы: придумать пачку или собрать свой → поправить текст → TikTok или скачать. */
export default function Memes() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['memes'],
    queryFn: () => api.get<{ items: Meme[]; provider: string }>('/memes'),
    refetchInterval: (q) => (q.state.data?.items.some((m) => m.status === 'GENERATING') ? 3000 : 20_000),
  });
  const [topic, setTopic] = useState('');
  const [lang, setLang] = useState<'ru' | 'en'>('ru');
  const [count, setCount] = useState(4);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const generate = useMutation({
    mutationFn: () => api.post('/memes/generate', { topic: topic.trim() || undefined, lang, count }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['memes'] }),
  });
  const open = data?.items.find((m) => m.id === openId);

  return (
    <div>
      <h1 className="page-title">Мемы</h1>
      <div className="card mb-4 flex flex-col gap-3">
        <input className="input" maxLength={200} placeholder="Тема: работа, коты, сессия… (можно не указывать)" value={topic} onChange={(e) => setTopic(e.target.value)} />
        <div className="flex gap-2">
          <select aria-label="Язык" className="input" value={lang} onChange={(e) => setLang(e.target.value as 'ru' | 'en')}>
            <option value="ru">На русском</option>
            <option value="en">На английском</option>
          </select>
          <select aria-label="Количество" className="input" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[1, 2, 4, 6].map((n) => <option key={n} value={n}>{n} шт.</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button className="btn btn-dark flex-1" disabled={generate.isPending} onClick={() => generate.mutate()}>
            {generate.isPending ? 'Придумываю, до минуты…' : 'Придумать мемы'}
          </button>
          <button className="btn btn-ghost" onClick={() => setCreating(true)}>Собрать свой</button>
        </div>
        <ErrorText error={generate.error} />
        <Daily />
        {data?.provider === 'pollinations' && (
          <p className="text-xs text-amber-700">Картинки рисует сервис без ключа: около минуты на каждую, в углу его логотип. С бесплатным ключом Cloudflare быстрее и без логотипа.</p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {data?.items.map((m) => <MemeCard key={m.id} meme={m} onOpen={() => setOpenId(m.id)} />)}
      </div>
      {data?.items.length === 0 && <div className="py-8 text-center text-slate-500">Мемов пока нет. Нажмите «Придумать мемы».</div>}

      <Sheet open={Boolean(open)} title="Мем" onClose={() => setOpenId(null)} wide>
        {open && <MemeBody key={open.id} meme={open} onClose={() => setOpenId(null)} />}
      </Sheet>
      <Sheet open={creating} title="Свой мем" onClose={() => setCreating(false)} wide>
        <MemeForm initial={EMPTY} lang={lang} submitLabel="Создать" save={(idea, l) => api.post('/memes', { lang: l, idea })} onSaved={() => setCreating(false)} />
      </Sheet>
    </div>
  );
}

/** Пачка по расписанию. Часовой пояс берём из браузера при сохранении. */
function Daily() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<any>('/settings') });
  const save = useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      const fresh = await api.get<any>('/settings');
      return api.put('/settings', { ...fresh, memes: { ...fresh.memes, ...patch, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
  const s = data?.memes;
  if (!s) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-slate-200 pt-3 text-sm">
      <span className="text-slate-500">Новые мемы каждый день</span>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <select aria-label="Сколько мемов в день" className="input" disabled={save.isPending} value={s.dailyCount} onChange={(e) => save.mutate({ dailyCount: Number(e.target.value) })}>
          <option value={0}>Выключено</option>
          {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} шт.</option>)}
        </select>
        {s.dailyCount > 0 && (
          <>
            <select aria-label="Время" className="input" disabled={save.isPending} value={s.time} onChange={(e) => save.mutate({ time: e.target.value })}>
              {Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`).map((t) => <option key={t} value={t}>в {t}</option>)}
            </select>
            <select aria-label="Язык ежедневных мемов" className="input" disabled={save.isPending} value={s.lang} onChange={(e) => save.mutate({ lang: e.target.value })}>
              <option value="ru">На русском</option>
              <option value="en">На английском</option>
            </select>
          </>
        )}
      </div>
      <ErrorText error={save.error} />
    </div>
  );
}

function MemeCard({ meme, onOpen }: { meme: Meme; onOpen: () => void }) {
  const url = useMediaUrl(meme.imageKey);
  const pub = meme.publications[0];
  return (
    <button className="overflow-hidden rounded-lg border border-slate-200 bg-white text-left" onClick={onOpen}>
      <div className="relative aspect-[3/4] bg-slate-100">
        {url && <img src={url} alt={meme.panels.map((p) => p.text).join(' ')} loading="lazy" className="h-full w-full object-cover" />}
        {meme.status !== 'READY' && (
          <div className={`absolute inset-0 flex items-center justify-center bg-white/80 p-3 text-center text-sm ${meme.status === 'FAILED' ? 'text-red-700' : 'text-slate-600'}`}>
            {meme.status === 'FAILED' ? 'Не получилось' : 'Рисую…'}
          </div>
        )}
      </div>
      <div className="flex justify-between gap-2 p-2 text-xs text-slate-500">
        <span>{meme.lang.toUpperCase()} · {fmtWhen(meme.createdAt)}</span>
        {pub && <span className="truncate">{PUB_STATUS[pub.status]?.label}</span>}
      </div>
    </button>
  );
}

function MemeBody({ meme, onClose }: { meme: Meme; onClose: () => void }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['memes'] });
  const url = useMediaUrl(meme.imageKey);
  const [postId, setPostId] = useState<string | null>(null);
  const [pubId, setPubId] = useState<string | null>(null);
  const regenerate = useMutation({ mutationFn: () => api.post(`/memes/${meme.id}/regenerate`), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: () => api.del(`/memes/${meme.id}`),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const publish = useMutation({
    mutationFn: () => api.post<{ id: string; status: string }>(`/memes/${meme.id}/publish`),
    onSuccess: (p) => {
      refresh();
      // Черновик — сразу экран TikTok; уже отправленный — карточка со статусом.
      if (p.status === 'DRAFT') setPostId(p.id);
      else setPubId(p.id);
    },
  });
  const ready = meme.status === 'READY';

  return (
    <div className="flex flex-col gap-4">
      {url && <img src={url} alt="" className={`mx-auto max-h-[55vh] rounded border border-slate-200 ${ready ? '' : 'opacity-40'}`} />}
      {meme.status === 'GENERATING' && <div className="text-center text-sm text-slate-500">Рисую…</div>}
      {meme.status === 'FAILED' && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{meme.errorMessage ?? 'Не удалось собрать мем'}</div>}
      <button className="btn btn-dark w-full" disabled={!ready || publish.isPending} onClick={() => publish.mutate()}>
        {meme.publications.some((p) => !['DRAFT', 'CANCELLED'].includes(p.status)) ? 'Открыть публикацию' : 'Опубликовать в TikTok'}
      </button>
      <div className="grid grid-cols-2 gap-2">
        <a className={`btn btn-ghost ${ready && url ? '' : 'pointer-events-none opacity-50'}`} href={url} download={`meme-${meme.id.slice(0, 8)}.jpg`}>Скачать</a>
        <button className="btn btn-ghost" disabled={meme.status === 'GENERATING' || regenerate.isPending} onClick={() => regenerate.mutate()}>Другая картинка</button>
      </div>
      <ErrorText error={publish.error ?? regenerate.error ?? remove.error} />
      <details className="rounded border border-slate-200 p-3" open={meme.status === 'FAILED'}>
        <summary className="cursor-pointer text-sm font-medium">Изменить текст и картинку</summary>
        <div className="mt-3">
          <MemeForm initial={meme} submitLabel="Сохранить" save={(idea) => api.patch(`/memes/${meme.id}`, { idea })} />
        </div>
      </details>
      <ConfirmButton className="btn btn-ghost w-full text-red-600" disabled={remove.isPending} onConfirm={() => remove.mutate()}>Удалить мем</ConfirmButton>
      <TikTokPostSheet id={postId} onClose={() => setPostId(null)} />
      <PublicationSheet id={pubId} onClose={() => setPubId(null)} />
    </div>
  );
}

function MemeForm({ initial, lang, submitLabel, save, onSaved }: {
  initial: Idea;
  /** Задан — показываем выбор языка (новый мем) */
  lang?: 'ru' | 'en';
  submitLabel: string;
  save: (idea: Idea, lang: string) => Promise<unknown>;
  onSaved?: () => void;
}) {
  const qc = useQueryClient();
  const [f, setF] = useState<Idea>({ layout: initial.layout, panels: initial.panels, caption: initial.caption, hashtags: initial.hashtags });
  const [tags, setTags] = useState(initial.hashtags.join(' '));
  const [l, setL] = useState<string>(lang ?? 'ru');
  const submit = useMutation({
    mutationFn: () =>
      save(
        { ...f, panels: f.panels.map(({ prompt, text, bottomText }) => ({ prompt, text, bottomText: f.layout === 'classic' ? bottomText : null })), hashtags: tags.split(/[\s,]+/).filter(Boolean) },
        l,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['memes'] });
      onSaved?.();
    },
  });
  const setPanel = (i: number, p: Partial<Panel>) => setF({ ...f, panels: f.panels.map((x, n) => (n === i ? { ...x, ...p } : x)) });
  const setLayout = (layout: Layout) =>
    setF({ ...f, layout, panels: layout === 'duo' ? [f.panels[0]!, f.panels[1] ?? { prompt: '', text: '' }] : [f.panels[0]!] });
  const valid = f.panels.every((p) => p.prompt.trim().length >= 3 && (p.text.trim() || (f.layout === 'classic' && p.bottomText?.trim())));

  return (
    <div className="flex flex-col gap-3 text-sm">
      {lang && (
        <select aria-label="Язык" className="input" value={l} onChange={(e) => setL(e.target.value)}>
          <option value="ru">На русском</option>
          <option value="en">На английском</option>
        </select>
      )}
      <select aria-label="Формат" className="input" value={f.layout} onChange={(e) => setLayout(e.target.value as Layout)}>
        {LAYOUTS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      {f.panels.map((p, i) => (
        <div key={i} className="flex flex-col gap-2">
          <label>
            <span className="text-slate-500">{f.layout === 'duo' ? `Текст на картинке ${i + 1}` : f.layout === 'classic' ? 'Текст сверху' : 'Текст'}</span>
            <textarea className="input mt-1 py-2" rows={2} maxLength={160} value={p.text} onChange={(e) => setPanel(i, { text: e.target.value })} />
          </label>
          {f.layout === 'classic' && (
            <label>
              <span className="text-slate-500">Текст снизу</span>
              <textarea className="input mt-1 py-2" rows={2} maxLength={160} value={p.bottomText ?? ''} onChange={(e) => setPanel(i, { bottomText: e.target.value })} />
            </label>
          )}
          <label>
            <span className="text-slate-500">Что нарисовать (лучше на английском)</span>
            <textarea className="input mt-1 py-2" rows={3} maxLength={1200} value={p.prompt} onChange={(e) => setPanel(i, { prompt: e.target.value })} />
          </label>
        </div>
      ))}
      <label>
        <span className="text-slate-500">Подпись к посту</span>
        <input className="input mt-1" maxLength={300} value={f.caption} onChange={(e) => setF({ ...f, caption: e.target.value })} />
      </label>
      <label>
        <span className="text-slate-500">Хэштеги через пробел</span>
        <input className="input mt-1" value={tags} onChange={(e) => setTags(e.target.value)} />
      </label>
      <ErrorText error={submit.error} />
      <button className="btn btn-dark w-full" disabled={!valid || submit.isPending} onClick={() => submit.mutate()}>{submitLabel}</button>
    </div>
  );
}
