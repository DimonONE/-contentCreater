import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NewVideoSheet } from '../components/NewVideoSheet.js';
import { api } from '../lib/api.js';
import type { DashboardSummary } from '@content-move/shared';

function Bar({ used, budget, label }: { used: number; budget: number; label: string }) {
  const pct = budget ? Math.min(100, Math.round((used / budget) * 100)) : 0;
  return (
    <div className="card">
      <div className="mb-1 text-sm text-slate-500">{label}</div>
      <div className="mb-2 text-lg font-semibold">{used} / {budget}</div>
      <div className="h-2 w-full rounded bg-slate-100">
        <div className={`h-2 rounded ${pct > 90 ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { data } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<DashboardSummary>('/dashboard/summary'),
    refetchInterval: 5000,
  });
  const [creating, setCreating] = useState(false);
  if (!data) return <div>Загрузка…</div>;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 className="page-title !mb-0">Дашборд</h1>
        <button className="btn btn-dark ml-auto" onClick={() => setCreating(true)}>➕ Создать видео</button>
      </div>
      <NewVideoSheet open={creating} onClose={() => setCreating(false)} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:mb-6 sm:gap-4 lg:grid-cols-4">
        <div className="card"><div className="text-xs text-slate-500 sm:text-sm">Постов сегодня</div><div className="text-2xl font-bold">{data.postsToday}</div></div>
        <div className="card"><div className="text-xs text-slate-500 sm:text-sm">Постов завтра</div><div className="text-2xl font-bold">{data.postsTomorrow}</div></div>
        <div className="card"><div className="text-xs text-slate-500 sm:text-sm">Ошибок за 24 ч</div><div className="text-2xl font-bold text-red-600">{data.errors24h}</div></div>
        <div className="card"><div className="text-xs text-slate-500 sm:text-sm">Этапов активно</div><div className="text-2xl font-bold">{Object.keys(data.stages).length}</div></div>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 sm:mb-6 sm:gap-4 md:grid-cols-2">
        <Bar label="Квота YouTube (сегодня)" used={data.youtubeQuota.used} budget={data.youtubeQuota.budget} />
        <Bar label="Бюджет ElevenLabs (месяц, мин)" used={data.elevenlabsBudget.usedMinutes} budget={data.elevenlabsBudget.budgetMinutes} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2">
        <div className="card">
          <h2 className="mb-2 font-semibold">Этапы пайплайна</h2>
          <div className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
            {Object.entries(data.stages).map(([k, v]) => (
              <div key={k} className="flex justify-between border-b py-1"><span className="text-slate-500">{k}</span><span className="font-medium">{v}</span></div>
            ))}
          </div>
        </div>
        <div className="card">
          <h2 className="mb-2 font-semibold">Глубина очередей</h2>
          <div className="text-sm">
            {data.queues.map((q) => (
              <div key={q.name} className="flex justify-between gap-2 border-b py-1">
                <span className="min-w-0 truncate text-slate-500">{q.name}</span>
                <span className="shrink-0">{q.messages} msg · {q.consumers}👷</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
