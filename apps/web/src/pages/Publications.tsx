import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { PLATFORM_ICON, PLATFORM_LABEL, StatusBadge } from '../lib/publications.js';
import { PublicationSheet } from '../components/PublicationSheet.js';

const FILTERS: [string, string, string[]][] = [
  ['all', 'Все', []],
  ['published', 'Опубликованы', ['PUBLISHED']],
  ['active', 'В работе', ['QUEUED', 'UPLOADING', 'PROCESSING']],
  ['scheduled', 'Запланированы', ['SCHEDULED']],
  ['draft', 'Черновики', ['DRAFT']],
  ['failed', 'Ошибки', ['FAILED']],
];

const when = (p: any) => p.publishedAt ?? p.scheduledAt;

/** Все публикации: куда, когда, статус, ссылка на пост; по нажатию — карточка. */
export default function Publications() {
  const [params, setParams] = useSearchParams();
  const filter = params.get('f') ?? 'all';
  const [openId, setOpenId] = useState<string | null>(params.get('id'));
  const { data } = useQuery({ queryKey: ['pubs', 'list'], queryFn: () => api.get<any[]>('/publications'), refetchInterval: 10_000 });

  const statuses = FILTERS.find(([k]) => k === filter)?.[2] ?? [];
  const all = (data ?? []).filter((p) => p.status !== 'CANCELLED' || filter === 'all');
  const items = all
    .filter((p) => statuses.length === 0 || statuses.includes(p.status))
    .sort((a, b) => +new Date(when(b) ?? b.createdAt) - +new Date(when(a) ?? a.createdAt));
  const count = (st: string[]) => (st.length ? all.filter((p) => st.includes(p.status)).length : all.length);

  return (
    <div>
      <h1 className="page-title">Публикации</h1>
      <div className="-mx-3 mb-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
        {FILTERS.map(([k, label, st]) => (
          <button
            key={k}
            className={`min-h-[40px] shrink-0 rounded-full border px-3 text-xs ${filter === k ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white'}`}
            onClick={() => setParams(k === 'all' ? {} : { f: k })}
          >
            {label} <span className="font-semibold">{count(st)}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        {items.map((p) => (
          <button key={p.id} className="card flex items-center gap-3 text-left hover:bg-slate-50" onClick={() => setOpenId(p.id)}>
            <span className="text-xl" aria-hidden>{PLATFORM_ICON[p.account?.platform]}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{p.title || p.variant?.clip?.title || 'Пост'}</div>
              <div className="truncate text-xs text-slate-500">
                {PLATFORM_LABEL[p.account?.platform]} · {p.account?.displayName} · {p.account?.language?.toUpperCase()}
                {when(p) && ` · ${new Date(when(p)).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`}
              </div>
              {p.status === 'FAILED' && p.errorMessage && <div className="truncate text-xs text-red-600">{p.errorMessage}</div>}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <StatusBadge status={p.status} />
              {p.mock && <span className="text-xs text-slate-400">тест</span>}
              {p.needsTiktokConsent && ['DRAFT', 'SCHEDULED'].includes(p.status) && <span className="text-xs text-blue-700">ждёт подтверждения</span>}
              {p.status === 'PUBLISHED' && p.externalUrl && <span className="text-xs text-blue-600">ссылка ↗</span>}
              {['UNKNOWN', 'REJECTED'].includes(p.variant?.clip?.source?.rightsStatus) && <span className="text-xs text-amber-700">🔒 лицензия</span>}
            </div>
          </button>
        ))}
        {data && items.length === 0 && <div className="text-slate-400">Пусто</div>}
      </div>

      <PublicationSheet
        id={openId}
        onClose={() => {
          setOpenId(null);
          if (params.get('id')) setParams(filter === 'all' ? {} : { f: filter });
        }}
      />
    </div>
  );
}
