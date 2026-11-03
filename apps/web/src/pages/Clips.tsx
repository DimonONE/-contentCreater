import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export default function Clips() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['clips', 'ready'], queryFn: () => api.get<any[]>('/clips?status=READY') });
  const rerender = useMutation({ mutationFn: (id: string) => api.post(`/clips/${id}/rerender`), onSuccess: () => qc.invalidateQueries() });
  const schedule = useMutation({
    mutationFn: (variantId: string) => api.post('/publications', { clipVariantId: variantId, slot: 'next' }),
    onSuccess: () => qc.invalidateQueries(),
  });

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Клипы</h1>
      <div className="grid grid-cols-3 gap-4">
        {(data ?? []).map((c) => (
          <div key={c.id} className="rounded-lg border bg-white p-3">
            <div className="mb-2 flex aspect-[9/16] items-center justify-center rounded bg-slate-200 text-slate-400">9:16 превью</div>
            <div className="font-medium">{c.title}</div>
            <div className="mb-2 text-xs text-slate-400">score {c.aiScore}</div>
            <div className="mb-2 flex flex-wrap gap-1 text-xs">
              {(c.variants ?? []).map((v: any) => (
                <span key={v.id} className={`rounded px-2 py-0.5 ${v.status === 'READY' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100'}`}>
                  {v.lang.toUpperCase()} · {v.status}
                </span>
              ))}
            </div>
            <div className="flex gap-1">
              <button className="rounded bg-slate-900 px-2 py-1 text-xs text-white" onClick={() => rerender.mutate(c.id)}>Перерендер</button>
              {(c.variants ?? []).filter((v: any) => v.status === 'READY').map((v: any) => (
                <button key={v.id} className="rounded bg-blue-600 px-2 py-1 text-xs text-white" onClick={() => schedule.mutate(v.id)}>
                  Запланировать {v.lang}
                </button>
              ))}
            </div>
          </div>
        ))}
        {(!data || data.length === 0) && <div className="text-slate-400">Готовых клипов пока нет</div>}
      </div>
    </div>
  );
}
