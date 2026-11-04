import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useMediaUrl } from '../lib/media.js';

export const MOODS: [string, string][] = [
  ['epic', 'Эпик'],
  ['drive', 'Драйв'],
  ['lyrical', 'Лирика'],
  ['calm', 'Спокойная'],
  ['funny', 'Весёлая'],
];
const MOOD_LABEL = Object.fromEntries(MOODS);
const LICENSES: [string, string][] = [
  ['CC0', 'CC0 (без атрибуции)'],
  ['PIXABAY', 'Pixabay License'],
  ['CC-BY', 'CC BY (нужна атрибуция)'],
  ['OWN', 'Своя музыка'],
  ['LICENSED', 'Купленная лицензия'],
];

function Player({ k }: { k?: string | null }) {
  const url = useMediaUrl(k);
  return url ? <audio src={url} controls preload="none" className="h-10 w-full sm:w-72" /> : <span className="text-xs text-amber-600">нет файла</span>;
}

/** Библиотека фоновой музыки — только треки с лицензией на использование. */
export default function Music() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['music'], queryFn: () => api.get<any[]>('/music') });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<any>('/settings') });
  const [form, setForm] = useState({ title: '', artist: '', license: 'CC0', mood: 'epic', sourceUrl: '', fileUrl: '' });
  const [file, setFile] = useState<File | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  const add = useMutation({
    mutationFn: async () => {
      const track = await api.post<any>('/music', {
        title: form.title,
        artist: form.artist,
        license: form.license,
        mood: form.mood,
        ...(form.sourceUrl ? { sourceUrl: form.sourceUrl } : {}),
        ...(!file && form.fileUrl ? { fileUrl: form.fileUrl } : {}),
      });
      if (file) await api.upload(`/music/${track.id}/file`, file);
    },
    onSuccess: () => {
      setForm({ ...form, title: '', artist: '', sourceUrl: '', fileUrl: '' });
      setFile(null);
      qc.invalidateQueries();
    },
  });
  const patch = useMutation({ mutationFn: ({ id, ...body }: any) => api.patch(`/music/${id}`, body), onSuccess: () => qc.invalidateQueries() });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/music/${id}`), onSuccess: () => qc.invalidateQueries() });
  const toggleAuto = useMutation({
    mutationFn: (enabled: boolean) => api.put('/settings', { ...settings, music: { ...settings.music, enabled } }),
    onSuccess: () => qc.invalidateQueries(),
  });
  const error = (add.error ?? patch.error ?? remove.error) as Error | null;

  return (
    <div>
      <h1 className="page-title">Музыка</h1>
      <p className="mb-4 text-sm text-slate-500">
        Фоновые треки для клипов. Только музыка с лицензией: CC0 и Pixabay (Pixabay Music, Free Music Archive), CC BY
        (например, Kevin MacLeod / incompetech — автор указывается в описании поста автоматически), своя или купленная.
        Хиты и музыку из аниме сюда не добавляйте: их распознаёт Content ID.
      </p>

      {settings && (
        <label className="card mb-4 flex min-h-[44px] items-center gap-3 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={settings.music?.enabled ?? false} onChange={(e) => toggleAuto.mutate(e.target.checked)} />
          <span>
            Авто-музыка для всех клипов — трек настроения «{MOOD_LABEL[settings.music?.defaultMood] ?? '—'}». Если выключено,
            музыка только у клипов с явно выбранным треком.
          </span>
        </label>
      )}

      <div className="card mb-4 flex flex-col gap-2">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <input className="input" placeholder="Название трека" value={form.title} onChange={set('title')} />
          <input className="input" placeholder="Автор" value={form.artist} onChange={set('artist')} />
          <select className="input" value={form.license} onChange={set('license')} aria-label="Лицензия">
            {LICENSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="input" value={form.mood} onChange={set('mood')} aria-label="Настроение">
            {MOODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input className="input md:col-span-2" placeholder="Страница трека / лицензии (для атрибуции)" value={form.sourceUrl} onChange={set('sourceUrl')} />
          <input className="input" placeholder="Прямая ссылка на mp3 (или выберите файл)" value={form.fileUrl} onChange={set('fileUrl')} disabled={Boolean(file)} />
          <label className="btn btn-ghost cursor-pointer truncate">
            {file ? `🎵 ${file.name}` : '📎 Файл с устройства'}
            <input type="file" className="hidden" accept=".mp3,.m4a,.aac,.wav,.ogg,.oga,.flac,.opus,audio/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        </div>
        <button
          className="btn btn-dark md:self-start"
          disabled={!form.title || !form.artist || (!file && !form.fileUrl) || add.isPending}
          onClick={() => add.mutate()}
        >
          {add.isPending ? 'Загружаю…' : 'Добавить трек'}
        </button>
        {error && <div className="text-sm text-red-600">{error.message}</div>}
      </div>

      <div className="flex flex-col gap-2">
        {(data ?? []).map((t) => (
          <div key={t.id} className={`card flex flex-col gap-2 lg:flex-row lg:items-center ${t.enabled ? '' : 'opacity-60'}`}>
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {t.title} <span className="font-normal text-slate-500">— {t.artist}</span>
              </div>
              <div className="text-xs text-slate-500">
                {t.license}
                {t.durationS ? ` · ${Math.floor(t.durationS / 60)}:${String(t.durationS % 60).padStart(2, '0')}` : ''}
                {t.sourceUrl && (
                  <>
                    {' · '}
                    <a className="text-blue-600 underline" href={t.sourceUrl} target="_blank" rel="noreferrer">источник</a>
                  </>
                )}
              </div>
            </div>
            <Player k={t.fileKey} />
            <div className="flex gap-2">
              <input
                type="number"
                inputMode="numeric"
                className="input w-24"
                placeholder="BPM"
                title="Темп трека — склейки эдита попадают в бит"
                defaultValue={t.bpm ?? ''}
                onBlur={(e) => {
                  const bpm = e.target.value ? Number(e.target.value) : null;
                  if (bpm !== (t.bpm ?? null)) patch.mutate({ id: t.id, bpm });
                }}
              />
              <select className="input w-auto" value={t.mood} onChange={(e) => patch.mutate({ id: t.id, mood: e.target.value })} aria-label="Настроение">
                {MOODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <button className="btn-sm btn-ghost" onClick={() => patch.mutate({ id: t.id, enabled: !t.enabled })}>{t.enabled ? 'Выкл' : 'Вкл'}</button>
              <button className="btn-sm btn-ghost text-red-600" onClick={() => remove.mutate(t.id)}>Удалить</button>
            </div>
          </div>
        ))}
        {data && data.length === 0 && <div className="text-slate-400">Библиотека пуста</div>}
      </div>
    </div>
  );
}
