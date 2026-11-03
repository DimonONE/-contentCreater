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
      <h1 className="mb-4 text-2xl font-bold">Ошибки и очереди</h1>

      <div className="mb-6 rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-semibold">Глубина очередей</h2>
        <div className="grid grid-cols-3 gap-2 text-sm">
          {(queues?.queues ?? []).map((q) => (
            <div key={q.name} className="flex justify-between border-b py-1">
              <span className="text-slate-500">{q.name}</span>
              <span>{q.messages} / {q.consumers}👷</span>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-semibold">Упавшие задачи</h2>
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-slate-500"><th className="p-2">Тип</th><th className="p-2">Сущность</th><th className="p-2">Ошибка</th><th className="p-2">Попытка</th><th className="p-2"></th></tr></thead>
          <tbody>
            {(jobs ?? []).map((j) => (
              <tr key={j.id} className="border-b">
                <td className="p-2">{j.type}</td>
                <td className="p-2 text-xs">{j.entityType}:{j.entityId.slice(0, 8)}</td>
                <td className="p-2 text-red-600">{j.error}</td>
                <td className="p-2">{j.attempt}</td>
                <td className="p-2 flex gap-1">
                  {j.entityType === 'source' && <button className="rounded bg-amber-600 px-2 py-0.5 text-white" onClick={() => retrySource.mutate(j.entityId)}>Retry</button>}
                  <button className="rounded bg-slate-600 px-2 py-0.5 text-white" onClick={() => requeue.mutate(j.id)}>Requeue</button>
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
