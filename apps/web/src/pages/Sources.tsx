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

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Источники</h1>
      <div className="mb-4 flex gap-2">
        <input className="flex-1 rounded border px-3 py-2" placeholder="Добавить по ссылке…" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="rounded bg-slate-900 px-4 text-white" onClick={() => addUrl.mutate()}>Добавить</button>
        <select className="rounded border px-3" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Все статусы</option>
          {['DISCOVERED', 'APPROVED', 'CLIPS_PROPOSED', 'FAILED'].map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>

      {selected.size > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded bg-slate-100 p-2 text-sm">
          <span>Выбрано: {selected.size}</span>
          <button className="rounded bg-emerald-600 px-3 py-1 text-white" onClick={() => bulk.mutate({ status: 'APPROVED' })}>Одобрить</button>
          <button className="rounded bg-red-600 px-3 py-1 text-white" onClick={() => bulk.mutate({ status: 'REJECTED' })}>Отклонить</button>
          <select className="rounded border px-2 py-1" onChange={(e) => e.target.value && bulk.mutate({ rightsStatus: e.target.value })} defaultValue="">
            <option value="" disabled>Проставить права…</option>
            {RIGHTS.map((r) => <option key={r}>{r}</option>)}
          </select>
        </div>
      )}

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-slate-500">
            <th className="p-2"></th><th className="p-2">Название</th><th className="p-2">Канал</th>
            <th className="p-2">Просмотры</th><th className="p-2">Score</th><th className="p-2">Права</th><th className="p-2">Статус</th>
          </tr>
        </thead>
        <tbody>
          {(data?.items ?? []).map((s) => (
            <tr key={s.id} className="border-b hover:bg-slate-50">
              <td className="p-2"><input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} /></td>
              <td className="p-2"><Link className="text-blue-600 hover:underline" to={`/sources/${s.id}`}>{s.title}</Link></td>
              <td className="p-2">{s.channelName}</td>
              <td className="p-2">{Number(s.views).toLocaleString()}</td>
              <td className="p-2">{s.score}</td>
              <td className="p-2"><span className={s.rightsStatus === 'UNKNOWN' || s.rightsStatus === 'REJECTED' ? 'text-red-600' : 'text-emerald-600'}>{s.rightsStatus}</span></td>
              <td className="p-2">{s.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
