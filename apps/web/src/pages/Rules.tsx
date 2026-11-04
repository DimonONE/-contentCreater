import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export default function Rules() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['rules'], queryFn: () => api.get<any[]>('/discovery-rules') });
  const [name, setName] = useState('');
  const [keywords, setKeywords] = useState('');
  const [platform, setPlatform] = useState('YOUTUBE');

  const create = useMutation({
    mutationFn: () => api.post('/discovery-rules', { name, platform, keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean) }),
    onSuccess: () => { setName(''); setKeywords(''); qc.invalidateQueries(); },
  });
  const run = useMutation({ mutationFn: (id: string) => api.post(`/discovery-rules/${id}/run`), onSuccess: () => qc.invalidateQueries() });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/discovery-rules/${id}`), onSuccess: () => qc.invalidateQueries() });

  return (
    <div>
      <h1 className="page-title">Правила поиска</h1>
      <div className="mb-4 flex flex-col gap-2 md:flex-row">
        <input className="input md:w-48" placeholder="Название" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input md:flex-1" placeholder="Ключевые слова через запятую" value={keywords} onChange={(e) => setKeywords(e.target.value)} />
        <div className="flex gap-2">
          <select className="input flex-1 md:w-36 md:flex-none" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option>YOUTUBE</option><option>TIKTOK</option>
          </select>
          <button className="btn btn-dark" disabled={!name} onClick={() => create.mutate()}>Создать</button>
        </div>
      </div>
      {/* Телефон: карточки */}
      <div className="flex flex-col gap-2 md:hidden">
        {(data ?? []).map((r) => (
          <div key={r.id} className="card">
            <div className="font-medium">{r.name}</div>
            <div className="text-xs text-slate-500">
              {r.platform} · от {Number(r.minViews).toLocaleString()} просм. · cron {r.cron}
            </div>
            <div className="text-xs text-slate-400">Посл. запуск: {r.lastRunAt ? new Date(r.lastRunAt).toLocaleString() : '—'}</div>
            <div className="mt-2 flex gap-2">
              <button className="btn-sm btn-blue flex-1" onClick={() => run.mutate(r.id)}>Запустить</button>
              <button className="btn-sm btn-ghost flex-1 text-red-600" onClick={() => remove.mutate(r.id)}>Удалить</button>
            </div>
          </div>
        ))}
      </div>
      <table className="hidden w-full text-sm md:table">
        <thead><tr className="border-b text-left text-slate-500"><th className="p-2">Название</th><th className="p-2">Платформа</th><th className="p-2">min_views</th><th className="p-2">Cron</th><th className="p-2">Посл. запуск</th><th className="p-2"></th></tr></thead>
        <tbody>
          {(data ?? []).map((r) => (
            <tr key={r.id} className="border-b">
              <td className="p-2">{r.name}</td>
              <td className="p-2">{r.platform}</td>
              <td className="p-2">{Number(r.minViews).toLocaleString()}</td>
              <td className="p-2">{r.cron}</td>
              <td className="p-2 text-xs">{r.lastRunAt ? new Date(r.lastRunAt).toLocaleString() : '—'}</td>
              <td className="p-2 flex gap-1">
                <button className="btn-sm btn-blue" onClick={() => run.mutate(r.id)}>Запустить</button>
                <button className="btn-sm btn-red" onClick={() => remove.mutate(r.id)}>Удалить</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
