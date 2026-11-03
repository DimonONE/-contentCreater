import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import type { DashboardSummary } from '@content-move/shared';

function Bar({ used, budget, label }: { used: number; budget: number; label: string }) {
  const pct = budget ? Math.min(100, Math.round((used / budget) * 100)) : 0;
  return (
    <div className="rounded-lg border bg-white p-4">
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
  if (!data) return <div>Загрузка…</div>;

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Дашборд</h1>
      <div className="mb-6 grid grid-cols-4 gap-4">
        <div className="rounded-lg border bg-white p-4"><div className="text-sm text-slate-500">Постов сегодня</div><div className="text-2xl font-bold">{data.postsToday}</div></div>
        <div className="rounded-lg border bg-white p-4"><div className="text-sm text-slate-500">Постов завтра</div><div className="text-2xl font-bold">{data.postsTomorrow}</div></div>
        <div className="rounded-lg border bg-white p-4"><div className="text-sm text-slate-500">Ошибок за 24 ч</div><div className="text-2xl font-bold text-red-600">{data.errors24h}</div></div>
        <div className="rounded-lg border bg-white p-4"><div className="text-sm text-slate-500">Этапов активно</div><div className="text-2xl font-bold">{Object.keys(data.stages).length}</div></div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4">
        <Bar label="Квота YouTube (сегодня)" used={data.youtubeQuota.used} budget={data.youtubeQuota.budget} />
        <Bar label="Бюджет ElevenLabs (месяц, мин)" used={data.elevenlabsBudget.usedMinutes} budget={data.elevenlabsBudget.budgetMinutes} />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="rounded-lg border bg-white p-4">
          <h2 className="mb-2 font-semibold">Этапы пайплайна</h2>
          <div className="grid grid-cols-2 gap-1 text-sm">
            {Object.entries(data.stages).map(([k, v]) => (
              <div key={k} className="flex justify-between border-b py-1"><span className="text-slate-500">{k}</span><span className="font-medium">{v}</span></div>
            ))}
          </div>
        </div>
        <div className="rounded-lg border bg-white p-4">
          <h2 className="mb-2 font-semibold">Глубина очередей</h2>
          <div className="text-sm">
            {data.queues.map((q) => (
              <div key={q.name} className="flex justify-between border-b py-1">
                <span className="text-slate-500">{q.name}</span>
                <span>{q.messages} msg · {q.consumers} consumers</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
