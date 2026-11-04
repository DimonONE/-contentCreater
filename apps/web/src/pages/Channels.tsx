import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useMediaUrl } from '../lib/media.js';

const RIGHTS: [string, string][] = [
  ['AUTHOR_PERMISSION', 'Разрешение автора'],
  ['LICENSED', 'Лицензия'],
  ['OWN', 'Свой контент'],
];
const RIGHTS_LABEL = Object.fromEntries(RIGHTS);

function ProofLink({ k }: { k?: string | null }) {
  const url = useMediaUrl(k);
  return url ? (
    <a className="text-blue-600 underline" href={url} target="_blank" rel="noreferrer">файл</a>
  ) : null;
}

/**
 * Белый список: авторы, разрешившие нарезку (программы клиппинга, договорённости,
 * свой контент). Источники с этих каналов получают права автоматически.
 */
export default function Channels() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['allowed-channels'], queryFn: () => api.get<any[]>('/allowed-channels') });
  const [platform, setPlatform] = useState('YOUTUBE');
  const [channel, setChannel] = useState('');
  const [rights, setRights] = useState('AUTHOR_PERMISSION');
  const [note, setNote] = useState('');
  const [result, setResult] = useState('');

  const add = useMutation({
    mutationFn: () => api.post<any>('/allowed-channels', { platform, channel, rightsStatus: rights, note: note || undefined }),
    onSuccess: (ch) => {
      setChannel('');
      setNote('');
      setResult(`Добавлен ${ch.channelName}${ch.applied ? ` — права проставлены ${ch.applied} найденным видео` : ''}`);
      qc.invalidateQueries();
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/allowed-channels/${id}`), onSuccess: () => qc.invalidateQueries() });
  const upload = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => api.upload(`/allowed-channels/${id}/proof`, file),
    onSuccess: () => qc.invalidateQueries(),
  });
  const error = (add.error ?? remove.error ?? upload.error) as Error | null;

  return (
    <div>
      <h1 className="page-title">Разрешённые каналы</h1>
      <p className="mb-4 text-sm text-slate-500">
        Авторы, которые разрешили нарезку своих видео: программы клиппинга, личная договорённость, ваш собственный канал.
        Видео с этих каналов сразу получают права — их можно одобрять и публиковать. В правиле поиска выберите
        «только разрешённые каналы», чтобы искать свежие ролики именно у них.
      </p>

      <div className="card mb-4 flex flex-col gap-2">
        <div className="flex flex-col gap-2 md:flex-row">
          <select className="input md:w-36" value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Платформа">
            <option>YOUTUBE</option>
            <option>TIKTOK</option>
          </select>
          <input
            className="input md:flex-1"
            placeholder={platform === 'YOUTUBE' ? 'Ссылка на канал, @handle или UC…' : 'Ссылка на профиль или @username'}
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
          />
          <select className="input md:w-52" value={rights} onChange={(e) => setRights(e.target.value)} aria-label="Основание">
            {RIGHTS.map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>
        <input className="input" placeholder="Основание: ссылка на программу клиппинга, где договорились…" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn btn-dark md:self-start" disabled={!channel || add.isPending} onClick={() => add.mutate()}>
          {add.isPending ? 'Проверяю канал…' : 'Добавить канал'}
        </button>
        {result && <div className="text-sm text-emerald-700">{result}</div>}
        {error && <div className="text-sm text-red-600">{error.message}</div>}
      </div>

      <div className="flex flex-col gap-2">
        {(data ?? []).map((c) => (
          <div key={c.id} className="card flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {c.channelName} <span className="text-xs font-normal text-slate-400">{c.platform}</span>
              </div>
              <div className="text-xs text-slate-500">
                {RIGHTS_LABEL[c.rightsStatus] ?? c.rightsStatus} · найдено видео: {c.sources}
                {c.proofKey && <> · <ProofLink k={c.proofKey} /></>}
              </div>
              {c.note && <div className="mt-0.5 break-words text-xs text-slate-400">{c.note}</div>}
            </div>
            <div className="flex gap-2">
              <label className="btn-sm btn-ghost flex-1 cursor-pointer sm:flex-none">
                📎 Доказательство
                <input
                  type="file"
                  className="hidden"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.eml,.doc,.docx"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) upload.mutate({ id: c.id, file });
                    e.target.value = '';
                  }}
                />
              </label>
              <button className="btn-sm btn-ghost flex-1 text-red-600 sm:flex-none" onClick={() => remove.mutate(c.id)}>Убрать</button>
            </div>
          </div>
        ))}
        {data && data.length === 0 && <div className="text-slate-400">Список пуст</div>}
      </div>
    </div>
  );
}
