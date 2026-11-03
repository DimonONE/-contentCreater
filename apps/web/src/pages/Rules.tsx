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
      <h1 className="mb-4 text-2xl font-bold">Правила поиска</h1>
      <div className="mb-4 flex gap-2">
        <input className="rounded border px-3 py-2" placeholder="Название" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="flex-1 rounded border px-3 py-2" placeholder="Ключевые слова через запятую" value={keywords} onChange={(e) => setKeywords(e.target.value)} />
        <select className="rounded border px-3" value={platform} onChange={(e) => setPlatform(e.target.value)}>
          <option>YOUTUBE</option><option>TIKTOK</option>
        </select>
        <button className="rounded bg-slate-900 px-4 text-white" onClick={() => create.mutate()}>Создать</button>
      </div>
      <table className="w-full text-sm">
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
                <button className="rounded bg-blue-600 px-2 py-0.5 text-white" onClick={() => run.mutate(r.id)}>Запустить</button>
                <button className="rounded bg-red-600 px-2 py-0.5 text-white" onClick={() => remove.mutate(r.id)}>Удалить</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
