import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PLATFORM_ICON, StatusBadge } from '../lib/publications.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useMediaUrl } from '../lib/media.js';
import { Sheet } from '../components/Sheet.js';
import { ClipEditor } from '../components/ClipEditor.js';

// Плеер 9:16 не выше 60% экрана — на телефоне видно и ролик, и кнопки (ТЗ 10.1).
const PREVIEW_MAX_W = 'calc(60vh * 9 / 16)';

function ClipPreview({ variant }: { variant?: any }) {
  const video = useMediaUrl(variant?.finalKey);
  const poster = useMediaUrl(variant?.thumbnailKey);
  if (!variant?.finalKey || !video) {
    return (
      <div className="mx-auto mb-2 flex aspect-[9/16] w-full items-center justify-center rounded bg-slate-200 text-slate-400" style={{ maxWidth: PREVIEW_MAX_W }}>
        9:16 превью
      </div>
    );
  }
  return (
    <video
      key={video}
      className="mx-auto mb-2 block aspect-[9/16] w-full rounded bg-black object-contain"
      style={{ maxWidth: PREVIEW_MAX_W }}
      src={video}
      poster={poster}
      controls
      preload="metadata"
      playsInline
    />
  );
}

function ClipCard({ c, onEdit, onSchedule }: { c: any; onEdit: () => void; onSchedule: (variantId: string) => void }) {
  const ready = (c.variants ?? []).filter((v: any) => v.status === 'READY' && v.finalKey);
  const [lang, setLang] = useState<string | undefined>(ready[0]?.lang);
  const current = ready.find((v: any) => v.lang === lang) ?? ready[0];
  // Без подтверждённых прав ролик готов, но публикация заблокирована (ТЗ 2).
  const needsLicense = ['UNKNOWN', 'REJECTED'].includes(c.source?.rightsStatus);
  const shots = Array.isArray(c.segments) ? c.segments.length : 0;
  return (
    <div className="card">
      <ClipPreview variant={current} />
      <div className="font-medium">{c.title}</div>
      <div className="mb-2 text-xs text-slate-400">
        {c.montageTargetS ? `эдит · ${shots} шотов` : `score ${c.aiScore}`} · {Math.round((c.endMs - c.startMs) / 1000)} с
        {c.source?.title && <> · <Link className="text-blue-600" to={`/sources/${c.source.id}`}>{c.source.title}</Link></>}
      </div>
      {needsLicense && (
        <div className="mb-2 rounded bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
          🔒 <b>Нужна лицензия.</b> Ролик готов, но публикация заблокирована, пока у источника не подтверждены права.{' '}
          <Link className="underline" to={`/sources/${c.source.id}`}>Проставить права</Link>
        </div>
      )}
      <div className="mb-2 flex flex-wrap gap-1 text-xs">
        {(c.variants ?? []).map((v: any) => (
          <button
            key={v.id}
            type="button"
            title="Показать этот вариант"
            onClick={() => setLang(v.lang)}
            className={`min-h-[36px] rounded px-3 py-1 sm:min-h-0 sm:px-2 sm:py-0.5 ${v.status === 'READY' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100'} ${current?.id === v.id ? 'ring-2 ring-emerald-500' : ''}`}
          >
            {v.lang.toUpperCase()} · {v.status}
          </button>
        ))}
      </div>
      {/* Куда и когда уходит ролик — по нажатию карточка публикации */}
      {(c.variants ?? []).some((v: any) => v.publications?.length) && (
        <div className="mb-2 flex flex-col gap-1">
          {(c.variants ?? []).flatMap((v: any) =>
            (v.publications ?? [])
              .filter((p: any) => p.status !== 'CANCELLED')
              .map((p: any) => (
                <Link key={p.id} to={`/publications?id=${p.id}`} className="flex items-center justify-between gap-2 rounded border border-slate-200 px-2 py-1.5 text-xs hover:bg-slate-50">
                  <span className="truncate">
                    {PLATFORM_ICON[p.account?.platform]} {p.account?.displayName}
                    {p.scheduledAt && p.status !== 'PUBLISHED' && ` · ${new Date(p.scheduledAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`}
                  </span>
                  <StatusBadge status={p.status} />
                </Link>
              )),
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-1">
        <button className="btn-sm btn-dark" onClick={onEdit}>Изменить</button>
        {current && (
          <a className="btn-sm btn-ghost" href={`/api/v1/media/file?key=${encodeURIComponent(current.finalKey)}`} download>
            Скачать {current.lang}
          </a>
        )}
        {!needsLicense && ready.filter((v: any) => !v.publications?.length).map((v: any) => (
          <button key={v.id} className="btn-sm btn-blue" onClick={() => onSchedule(v.id)}>
            Запланировать {v.lang}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function Clips() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['clips', 'ready'], queryFn: () => api.get<any[]>('/clips?status=READY') });
  const [editId, setEditId] = useState<string | null>(null);
  const schedule = useMutation({
    mutationFn: (variantId: string) => api.post('/publications', { clipVariantId: variantId, slot: 'next' }),
    onSuccess: () => qc.invalidateQueries(),
  });

  return (
    <div>
      <h1 className="page-title">Клипы</h1>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {(data ?? []).map((c) => (
          <ClipCard key={c.id} c={c} onEdit={() => setEditId(c.id)} onSchedule={(id) => schedule.mutate(id)} />
        ))}
        {(!data || data.length === 0) && <div className="text-slate-400">Готовых клипов пока нет</div>}
      </div>
      <Sheet open={Boolean(editId)} title="Изменить клип" onClose={() => setEditId(null)} wide>
        {(() => {
          const c = (data ?? []).find((x) => x.id === editId);
          return c ? <ClipEditor key={c.id} clip={c} source={c.source ?? {}} mode="edit" onDone={() => setEditId(null)} /> : null;
        })()}
      </Sheet>
    </div>
  );
}
