import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

interface Card {
  id: string;
  title: string;
  kind: 'source' | 'clip' | 'publication';
  status: string;
}

const COLUMNS: { key: string; label: string; match: (c: Card) => boolean }[] = [
  { key: 'found', label: 'Найдено', match: (c) => c.kind === 'source' && c.status === 'DISCOVERED' },
  { key: 'approved', label: 'Одобрено', match: (c) => c.kind === 'source' && c.status === 'APPROVED' },
  { key: 'download', label: 'Загрузка', match: (c) => c.kind === 'source' && ['DOWNLOADING', 'DOWNLOADED'].includes(c.status) },
  { key: 'analyze', label: 'Анализ', match: (c) => c.kind === 'source' && ['TRANSCRIBING', 'ANALYZING'].includes(c.status) },
  { key: 'review', label: 'Клипы на ревью', match: (c) => c.kind === 'clip' && c.status === 'PROPOSED' },
  { key: 'dub', label: 'Озвучка', match: (c) => c.kind === 'clip' && ['APPROVED', 'CUTTING', 'DUBBING'].includes(c.status) },
  { key: 'render', label: 'Рендер', match: (c) => c.kind === 'clip' && c.status === 'RENDERING' },
  { key: 'ready', label: 'Готово', match: (c) => c.kind === 'clip' && c.status === 'READY' },
  { key: 'scheduled', label: 'Запланировано', match: (c) => c.kind === 'publication' && ['SCHEDULED', 'QUEUED', 'UPLOADING', 'PROCESSING'].includes(c.status) },
  { key: 'published', label: 'Опубликовано', match: (c) => c.kind === 'publication' && c.status === 'PUBLISHED' },
  { key: 'errors', label: 'Ошибки', match: (c) => c.status === 'FAILED' },
];

export default function Pipeline() {
  const qc = useQueryClient();
  const sources = useQuery({ queryKey: ['sources', 'all'], queryFn: () => api.get<{ items: any[] }>('/sources?limit=100') });
  const clips = useQuery({ queryKey: ['clips', 'all'], queryFn: () => api.get<any[]>('/clips') });
  const pubs = useQuery({ queryKey: ['pubs', 'all'], queryFn: () => api.get<any[]>('/publications') });

  const approve = useMutation({
    mutationFn: (s: Card) =>
      s.kind === 'source'
        ? api.patch(`/sources/${s.id}`, { status: 'APPROVED' })
        : api.patch(`/clips/${s.id}`, { status: 'APPROVED' }),
    onSuccess: () => qc.invalidateQueries(),
  });
  const retry = useMutation({
    mutationFn: (s: Card) => api.post(`/sources/${s.id}/retry`),
    onSuccess: () => qc.invalidateQueries(),
  });

  const cards: Card[] = [
    ...(sources.data?.items ?? []).map((s) => ({ id: s.id, title: s.title, kind: 'source' as const, status: s.status })),
    ...(clips.data ?? []).map((c) => ({ id: c.id, title: c.title, kind: 'clip' as const, status: c.status })),
    ...(pubs.data ?? []).map((p) => ({ id: p.id, title: p.title || 'Публикация', kind: 'publication' as const, status: p.status })),
  ];

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Пайплайн</h1>
      <div className="flex gap-3 overflow-x-auto pb-4">
        {COLUMNS.map((col) => {
          const colCards = cards.filter(col.match);
          return (
            <div key={col.key} className="w-56 shrink-0 rounded-lg bg-slate-100 p-2">
              <div className="mb-2 flex justify-between text-sm font-semibold">
                <span>{col.label}</span>
                <span className="text-slate-400">{colCards.length}</span>
              </div>
              <div className="flex flex-col gap-2">
                {colCards.slice(0, 50).map((c) => (
                  <div key={`${c.kind}-${c.id}`} className="rounded border bg-white p-2 text-xs">
                    <div className="mb-1 line-clamp-2 font-medium">{c.title}</div>
                    <div className="text-slate-400">{c.kind} · {c.status}</div>
                    <div className="mt-1 flex gap-1">
                      {(col.key === 'found' || col.key === 'review') && (
                        <button className="rounded bg-emerald-600 px-2 py-0.5 text-white" onClick={() => approve.mutate(c)}>Одобрить</button>
                      )}
                      {col.key === 'errors' && c.kind === 'source' && (
                        <button className="rounded bg-amber-600 px-2 py-0.5 text-white" onClick={() => retry.mutate(c)}>Retry</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
