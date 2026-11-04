import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

const RIGHTS = ['UNKNOWN', 'OWN', 'LICENSED', 'CREATIVE_COMMONS', 'AUTHOR_PERMISSION', 'REJECTED'];

export default function SourceDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { data: src } = useQuery({ queryKey: ['source', id], queryFn: () => api.get<any>(`/sources/${id}`) });
  const { data: jobs } = useQuery({ queryKey: ['jobs', 'source', id], queryFn: () => api.get<any[]>(`/jobs?entityType=source&entityId=${id}`) });

  const setRights = useMutation({ mutationFn: (rightsStatus: string) => api.patch(`/sources/${id}`, { rightsStatus }), onSuccess: () => qc.invalidateQueries() });
  const approve = useMutation({ mutationFn: () => api.patch(`/sources/${id}`, { status: 'APPROVED' }), onSuccess: () => qc.invalidateQueries() });
  const retry = useMutation({ mutationFn: () => api.post(`/sources/${id}/retry`), onSuccess: () => qc.invalidateQueries() });

  if (!src) return <div>Загрузка…</div>;
  const transcript = src.transcript?.segments as { segments?: any[] } | undefined;

  return (
    <div>
      <h1 className="mb-2 break-words text-xl font-bold sm:text-2xl">{src.title}</h1>
      <div className="mb-4 text-sm text-slate-500">{src.channelName} · {Number(src.views).toLocaleString()} просмотров · {src.status}</div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select className="input w-full sm:w-56" aria-label="Права" value={src.rightsStatus} onChange={(e) => setRights.mutate(e.target.value)}>
          {RIGHTS.map((r) => <option key={r}>{r}</option>)}
        </select>
        <button className="btn btn-green flex-1 sm:flex-none" onClick={() => approve.mutate()}>Одобрить</button>
        <button className="btn btn-amber flex-1 sm:flex-none" onClick={() => retry.mutate()}>Retry</button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          <h2 className="mb-2 font-semibold">Предложенные клипы</h2>
          <div className="flex flex-col gap-2">
            {(src.clips ?? []).map((c: any) => (
              <div key={c.id} className="rounded border bg-white p-2 text-sm">
                <div className="font-medium">{c.title} <span className="text-slate-400">score {c.aiScore}</span></div>
                <div className="text-slate-500">{(c.startMs / 1000).toFixed(1)}–{(c.endMs / 1000).toFixed(1)} c · {c.status}</div>
                <div className="text-xs text-slate-400">{c.hookText}</div>
              </div>
            ))}
            {(!src.clips || src.clips.length === 0) && <div className="text-sm text-slate-400">Клипов пока нет</div>}
          </div>
        </div>

        <div>
          <h2 className="mb-2 font-semibold">История задач</h2>
          <div className="max-h-96 overflow-auto break-words text-xs">
            {(jobs ?? []).map((j) => (
              <div key={j.id} className="border-b py-1">
                <span className="font-medium">{j.type}</span> · {j.status} · попытка {j.attempt}
                {j.durationMs ? ` · ${j.durationMs}ms` : ''}
                {j.error && <div className="text-red-600">{j.error}</div>}
              </div>
            ))}
          </div>
        </div>
      </div>

      {transcript?.segments && (
        <div className="mt-6">
          <h2 className="mb-2 font-semibold">Транскрипт</h2>
          <div className="max-h-64 overflow-auto rounded border bg-white p-3 text-sm">
            {transcript.segments.map((s: any, i: number) => (
              <span key={i} className="mr-1" title={`${s.startMs}ms`}>{s.text} </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
