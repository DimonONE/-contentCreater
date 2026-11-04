import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export default function Errors() {
  const qc = useQueryClient();
  const { data: jobs } = useQuery({ queryKey: ['jobs', 'failed'], queryFn: () => api.get<any[]>('/jobs?status=FAILED'), refetchInterval: 5000 });
  const { data: queues } = useQuery({ queryKey: ['queues'], queryFn: () => api.get<{ queues: any[] }>('/queues'), refetchInterval: 5000 });

  const requeue = useMutation({ mutationFn: (jobId: string) => api.post(`/queues/dead/${jobId}/requeue`), onSuccess: () => qc.invalidateQueries() });
  const retrySource = useMutation({ mutationFn: (id: string) => api.post(`/sources/${id}/retry`), onSuccess: () => qc.invalidateQueries() });

  return (
    <div>
      <h1 className="page-title">Ошибки и очереди</h1>

      <div className="card mb-4 sm:mb-6">
        <h2 className="mb-2 font-semibold">Глубина очередей</h2>
        <div className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {(queues?.queues ?? []).map((q) => (
            <div key={q.name} className="flex justify-between gap-2 border-b py-1">
              <span className="min-w-0 truncate text-slate-500">{q.name}</span>
              <span className="shrink-0">{q.messages} / {q.consumers}👷</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2 className="mb-2 font-semibold">Упавшие задачи</h2>
        {/* Телефон: карточки */}
        <div className="flex flex-col gap-2 md:hidden">
          {(jobs ?? []).map((j) => (
            <div key={j.id} className="rounded border border-slate-200 p-3 text-sm">
              <div className="flex justify-between gap-2">
                <span className="font-medium">{j.type}</span>
                <span className="text-xs text-slate-500">попытка {j.attempt}</span>
              </div>
              <div className="text-xs text-slate-500">{j.entityType}:{j.entityId.slice(0, 8)}</div>
              <div className="mt-1 break-words text-red-600">{j.error}</div>
              <div className="mt-2 flex gap-2">
                {j.entityType === 'source' && <button className="btn-sm btn-amber flex-1" onClick={() => retrySource.mutate(j.entityId)}>Retry</button>}
                <button className="btn-sm btn-ghost flex-1" onClick={() => requeue.mutate(j.id)}>Requeue</button>
              </div>
            </div>
          ))}
          {(!jobs || jobs.length === 0) && <div className="text-slate-400">Ошибок нет 🎉</div>}
        </div>
        <table className="hidden w-full text-sm md:table">
          <thead><tr className="border-b text-left text-slate-500"><th className="p-2">Тип</th><th className="p-2">Сущность</th><th className="p-2">Ошибка</th><th className="p-2">Попытка</th><th className="p-2"></th></tr></thead>
          <tbody>
            {(jobs ?? []).map((j) => (
              <tr key={j.id} className="border-b">
                <td className="p-2">{j.type}</td>
                <td className="p-2 text-xs">{j.entityType}:{j.entityId.slice(0, 8)}</td>
                <td className="break-words p-2 text-red-600">{j.error}</td>
                <td className="p-2">{j.attempt}</td>
                <td className="p-2 flex gap-1">
                  {j.entityType === 'source' && <button className="btn-sm btn-amber" onClick={() => retrySource.mutate(j.entityId)}>Retry</button>}
                  <button className="btn-sm btn-ghost" onClick={() => requeue.mutate(j.id)}>Requeue</button>
                </td>
              </tr>
            ))}
            {(!jobs || jobs.length === 0) && <tr><td className="p-2 text-slate-400" colSpan={5}>Ошибок нет 🎉</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
