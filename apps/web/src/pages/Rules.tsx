import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

const scopeLabel = (r: any) =>
  r.channelScope === 'allowed' ? 'разрешённые каналы' : r.licenseFilter === 'creativeCommon' ? 'Creative Commons' : 'все каналы';

export default function Rules() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['rules'], queryFn: () => api.get<any[]>('/discovery-rules') });
  const [name, setName] = useState('');
  const [keywords, setKeywords] = useState('');
  const [platform, setPlatform] = useState('YOUTUBE');
  const [scope, setScope] = useState('allowed');
  const [license, setLicense] = useState('creativeCommon');

  const create = useMutation({
    mutationFn: () =>
      api.post('/discovery-rules', {
        name,
        platform,
        keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean),
        channelScope: scope,
        licenseFilter: platform === 'YOUTUBE' ? license : 'any',
        // У разрешённых авторов берём все свежие ролики, а не только 10M+.
        ...(scope === 'allowed' ? { minViews: 0, maxAgeDays: 30 } : {}),
        // CC-роликов с 10M+ почти нет — порог ниже, иначе поиск пустой.
        ...(scope === 'any' && platform === 'YOUTUBE' && license === 'creativeCommon' ? { minViews: 100_000 } : {}),
      }),
    onSuccess: () => { setName(''); setKeywords(''); qc.invalidateQueries(); },
  });
  const run = useMutation({ mutationFn: (id: string) => api.post(`/discovery-rules/${id}/run`), onSuccess: () => qc.invalidateQueries() });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/discovery-rules/${id}`), onSuccess: () => qc.invalidateQueries() });

  return (
    <div>
      <h1 className="page-title">Правила поиска</h1>
      <div className="mb-4 flex flex-col gap-2 md:flex-row">
        <input className="input md:w-48" placeholder="Название" value={name} onChange={(e) => setName(e.target.value)} />
        <input
          className="input md:flex-1"
          placeholder={scope === 'allowed' ? 'Фильтр по названию (необязательно)' : 'Ключевые слова через запятую'}
          value={keywords}
          onChange={(e) => setKeywords(e.target.value)}
        />
        <div className="flex gap-2">
          <select className="input flex-1 md:w-36 md:flex-none" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option>YOUTUBE</option><option>TIKTOK</option>
          </select>
          <button className="btn btn-dark" disabled={!name || (scope === 'any' && !keywords)} onClick={() => create.mutate()}>Создать</button>
        </div>
      </div>
      <div className="mb-4 flex flex-col gap-2 md:flex-row">
        <select className="input md:w-72" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Где искать">
          <option value="allowed">Только разрешённые каналы</option>
          <option value="any">Все каналы по ключевым словам</option>
        </select>
        {platform === 'YOUTUBE' && scope === 'any' && (
          <select className="input md:w-72" value={license} onChange={(e) => setLicense(e.target.value)} aria-label="Лицензия">
            <option value="creativeCommon">Только Creative Commons</option>
            <option value="any">Любая лицензия (права вручную)</option>
          </select>
        )}
      </div>
      <p className="mb-4 text-xs text-slate-500">
        {scope === 'allowed'
          ? 'Свежие видео авторов из «Разрешённых каналов» — права проставляются автоматически.'
          : license === 'creativeCommon' && platform === 'YOUTUBE'
            ? 'Видео под Creative Commons получают права автоматически; в описании нужна атрибуция автора.'
            : 'Найденные видео будут без прав: загрузка и публикация заблокированы, пока права не подтверждены вручную.'}
      </p>
      {/* Телефон: карточки */}
      <div className="flex flex-col gap-2 md:hidden">
        {(data ?? []).map((r) => (
          <div key={r.id} className="card">
            <div className="font-medium">{r.name}</div>
            <div className="text-xs text-slate-500">
              {r.platform} · {scopeLabel(r)} · от {Number(r.minViews).toLocaleString()} просм. · cron {r.cron}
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
              <td className="p-2">{r.platform}<div className="text-xs text-slate-500">{scopeLabel(r)}</div></td>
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
