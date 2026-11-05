import { useRef, useState } from 'react';
import { fmtWhen } from '../components/ConfirmButton.js';
import { NewVideoSheet } from '../components/NewVideoSheet.js';

const KIND_LABEL: Record<string, string> = { source: 'источник', clip: 'клип', publication: 'публикация' };
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

interface Card {
  id: string;
  title: string;
  kind: 'source' | 'clip' | 'publication';
  status: string;
  sourceId?: string;
  /** Последнее изменение — для сортировки «сначала новые» и подписи */
  at: string;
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
    ...(sources.data?.items ?? []).map((s) => ({ id: s.id, title: s.title, kind: 'source' as const, status: s.status, sourceId: s.id, at: s.updatedAt ?? s.createdAt })),
    ...(clips.data ?? []).map((c) => ({ id: c.id, title: c.title, kind: 'clip' as const, status: c.status, sourceId: c.sourceVideoId, at: c.updatedAt ?? c.createdAt })),
    ...(pubs.data ?? []).map((p) => ({ id: p.id, title: p.title || 'Публикация', kind: 'publication' as const, status: p.status, at: p.publishedAt ?? p.updatedAt ?? p.createdAt })),
  ];

  const board = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState(false);
  // В колонке — сначала новые (по последнему изменению).
  const columns = COLUMNS.map((col) => ({ ...col, cards: cards.filter(col.match).sort((a, b) => +new Date(b.at) - +new Date(a.at)) }));
  const scrollTo = (key: string) =>
    board.current?.querySelector<HTMLElement>(`[data-col="${key}"]`)?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 className="page-title !mb-0">Пайплайн</h1>
        <button className="btn btn-dark ml-auto" onClick={() => setCreating(true)}>➕ Создать видео</button>
      </div>
      <NewVideoSheet open={creating} onClose={() => setCreating(false)} />

      {/* Переключатель колонок (телефон/планшет): быстрый переход вместо долгого свайпа */}
      <div className="-mx-3 mb-3 flex gap-2 overflow-x-auto px-3 pb-1 lg:hidden">
        {columns.map((col) => (
          <button
            key={col.key}
            className={`min-h-[40px] shrink-0 rounded-full border px-3 text-xs ${col.cards.length ? 'border-slate-300 bg-white' : 'border-transparent bg-slate-100 text-slate-400'}`}
            onClick={() => scrollTo(col.key)}
          >
            {col.label} <span className="font-semibold">{col.cards.length}</span>
          </button>
        ))}
      </div>

      <div ref={board} className="-mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-3 px-3 pb-4 sm:mx-0 sm:snap-none sm:px-0">
        {columns.map((col) => (
          <div key={col.key} data-col={col.key} className="w-[85vw] max-w-sm shrink-0 snap-start rounded-lg bg-slate-100 p-2 sm:w-56">
            <div className="mb-2 flex justify-between px-1 text-sm font-semibold">
              <span>{col.label}</span>
              <span className="text-slate-400">{col.cards.length}</span>
            </div>
            <div className="flex flex-col gap-2">
              {col.cards.slice(0, 50).map((c) => (
                <div key={`${c.kind}-${c.id}`} className="rounded border bg-white p-2 text-sm sm:text-xs">
                  {c.sourceId ? (
                    <Link to={`/sources/${c.sourceId}`} className="mb-1 line-clamp-2 font-medium text-blue-700">{c.title}</Link>
                  ) : (
                    <div className="mb-1 line-clamp-2 font-medium">{c.title}</div>
                  )}
                  <div className="text-xs text-slate-400">{KIND_LABEL[c.kind]} · {fmtWhen(c.at)}</div>
                  {(col.key === 'found' || col.key === 'review' || (col.key === 'errors' && c.kind === 'source')) && (
                    <div className="mt-2 flex gap-1">
                      {col.key === 'found' && (
                        <button className="btn-sm btn-green flex-1 sm:flex-none" onClick={() => approve.mutate(c)}>Одобрить</button>
                      )}
                      {/* Клип одобряют после просмотра — в карточке источника */}
                      {col.key === 'review' && c.sourceId && (
                        <Link className="btn-sm btn-green flex-1 sm:flex-none" to={`/sources/${c.sourceId}`}>Проверить</Link>
                      )}
                      {col.key === 'errors' && c.kind === 'source' && (
                        <button className="btn-sm btn-amber flex-1 sm:flex-none" onClick={() => retry.mutate(c)}>Retry</button>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {col.cards.length === 0 && <div className="px-1 py-4 text-center text-xs text-slate-400">Пусто</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
