import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

const RIGHTS = ['UNKNOWN', 'OWN', 'LICENSED', 'CREATIVE_COMMONS', 'AUTHOR_PERMISSION', 'REJECTED'];

export default function Sources() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [url, setUrl] = useState('');

  const { data } = useQuery({
    queryKey: ['sources', status],
    queryFn: () => api.get<{ items: any[] }>(`/sources?limit=100${status ? `&status=${status}` : ''}`),
  });

  const addUrl = useMutation({ mutationFn: () => api.post('/sources', { url }), onSuccess: () => { setUrl(''); qc.invalidateQueries(); } });
  const bulk = useMutation({
    mutationFn: (payload: any) => api.post('/sources/bulk', { ids: [...selected], ...payload }),
    onSuccess: () => { setSelected(new Set()); qc.invalidateQueries(); },
  });

  const toggle = (id: string) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };

  const items = data?.items ?? [];
  const blocked = (r: string) => r === 'UNKNOWN' || r === 'REJECTED';
  const waitingRights = (src: any) => src.status === 'APPROVED' && blocked(src.rightsStatus);
  const allSelected = items.length > 0 && items.every((s) => selected.has(s.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(items.map((s) => s.id)));

  return (
    <div>
      <h1 className="page-title">Источники</h1>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <input className="input sm:flex-1" placeholder="Добавить по ссылке…" value={url} onChange={(e) => setUrl(e.target.value)} />
        <div className="flex gap-2">
          <button className="btn btn-dark flex-1 sm:flex-none" disabled={!url} onClick={() => addUrl.mutate()}>Добавить</button>
          <select className="input flex-1 sm:w-48 sm:flex-none" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Все статусы</option>
            {['DISCOVERED', 'APPROVED', 'CLIPS_PROPOSED', 'FAILED'].map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
      </div>

      {selected.size > 0 && (
        <div
          className="fixed inset-x-0 z-20 border-t border-slate-200 bg-slate-100 p-3 shadow-lg sm:static sm:mb-3 sm:rounded sm:border-0 sm:p-2 sm:shadow-none"
          style={{ bottom: 'calc(var(--tabbar-h) + env(safe-area-inset-bottom))' }}
        >
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Выбрано: {selected.size}</span>
            <button className="btn btn-green" onClick={() => bulk.mutate({ status: 'APPROVED' })}>Одобрить</button>
            <button className="btn btn-red" onClick={() => bulk.mutate({ status: 'REJECTED' })}>Отклонить</button>
            <select className="input w-auto flex-1 sm:flex-none" onChange={(e) => e.target.value && bulk.mutate({ rightsStatus: e.target.value })} defaultValue="">
              <option value="" disabled>Проставить права…</option>
              {RIGHTS.map((r) => <option key={r}>{r}</option>)}
            </select>
            <button className="btn btn-ghost" onClick={() => setSelected(new Set())}>Сбросить</button>
          </div>
          <div className="mt-1 text-xs text-slate-500">Одобренный источник обрабатывается сразу; публикация — только после подтверждения прав (лицензии).</div>
        </div>
      )}

      {/* Телефон: карточки */}
      <div className="flex flex-col gap-2 md:hidden">
        {items.length > 0 && (
          <label className="flex min-h-[44px] items-center gap-3 px-1 text-sm text-slate-600">
            <input type="checkbox" className="h-5 w-5" checked={allSelected} onChange={toggleAll} />
            Выбрать все
          </label>
        )}
        {items.map((s) => (
          <div key={s.id} className={`card flex gap-3 ${selected.has(s.id) ? 'ring-2 ring-emerald-500' : ''}`}>
            <label className="-m-3 flex items-start p-3">
              <input type="checkbox" className="h-5 w-5" checked={selected.has(s.id)} onChange={() => toggle(s.id)} aria-label="Выбрать" />
            </label>
            <div className="min-w-0 flex-1">
              <Link className="line-clamp-2 font-medium text-blue-600" to={`/sources/${s.id}`}>{s.title}</Link>
              <div className="mt-0.5 truncate text-xs text-slate-500">
                {s.channelName} · {Number(s.views).toLocaleString()} просм. · score {s.score}
              </div>
              <div className="mt-2 flex flex-wrap gap-1 text-xs">
                <span className="rounded bg-slate-100 px-2 py-0.5">{s.status}</span>
                <span className={`rounded px-2 py-0.5 ${blocked(s.rightsStatus) ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'}`}>права: {s.rightsStatus}</span>
              </div>
              {waitingRights(s) && <div className="mt-1 text-xs text-amber-600">нужна лицензия — ролики готовятся, публикация заблокирована</div>}
            </div>
          </div>
        ))}
        {items.length === 0 && <div className="text-slate-400">Источников нет</div>}
      </div>

      {/* Планшет/десктоп: таблица */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b text-left text-slate-500">
              <th className="p-2"><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Выбрать все" /></th>
              <th className="p-2">Название</th><th className="p-2">Канал</th>
              <th className="p-2">Просмотры</th><th className="p-2">Score</th><th className="p-2">Права</th><th className="p-2">Статус</th>
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.id} className="border-b hover:bg-slate-50">
                <td className="p-2"><input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} /></td>
                <td className="p-2"><Link className="text-blue-600 hover:underline" to={`/sources/${s.id}`}>{s.title}</Link></td>
                <td className="p-2">{s.channelName}</td>
                <td className="p-2">{Number(s.views).toLocaleString()}</td>
                <td className="p-2">{s.score}</td>
                <td className="p-2"><span className={blocked(s.rightsStatus) ? 'text-red-600' : 'text-emerald-600'}>{s.rightsStatus}</span></td>
                <td className="p-2">
                  {s.status}
                  {waitingRights(s) && <div className="text-xs text-amber-600">нужна лицензия — ролики готовятся, публикация заблокирована</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Место под закреплённую панель действий на телефоне */}
      {selected.size > 0 && <div className="h-48 sm:hidden" aria-hidden />}
    </div>
  );
}
