import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PLATFORM_ICON, StatusBadge } from '../lib/publications.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useMediaUrl } from '../lib/media.js';
import { Sheet } from '../components/Sheet.js';
import { ClipEditor } from '../components/ClipEditor.js';
import { ConfirmButton, fmtWhen } from '../components/ConfirmButton.js';
import { NewVideoSheet } from '../components/NewVideoSheet.js';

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

function ClipCard({ c, onEdit, onSchedule, onDelete }: { c: any; onEdit: () => void; onSchedule: (variantId: string) => void; onDelete: () => void }) {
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
        {c.montageTargetS ? `эдит · ${shots} шотов` : `score ${c.aiScore}`} · {Math.round((c.endMs - c.startMs) / 1000)} с · {fmtWhen(c.createdAt)}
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
        <ConfirmButton onConfirm={onDelete}>Удалить</ConfirmButton>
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

const STAGE: Record<string, string> = {
  APPROVED: 'в очереди на нарезку',
  CUTTING: 'нарезка',
  DUBBING: 'звук и озвучка',
  RENDERING: 'рендер',
  FAILED: 'ошибка',
};
const IN_WORK = ['APPROVED', 'CUTTING', 'DUBBING', 'RENDERING', 'FAILED'];

export default function Clips() {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const { data: all } = useQuery({
    queryKey: ['clips', 'all'],
    queryFn: () => api.get<any[]>('/clips'),
    // Пока что-то собирается — обновляем, чтобы ролик появился в «Готовых» сам.
    refetchInterval: (q) => ((q.state.data ?? []).some((c: any) => IN_WORK.slice(0, 4).includes(c.status)) ? 5000 : 30_000),
  });
  const { data: pending } = useQuery({ queryKey: ['videos', 'pending'], queryFn: () => api.get<any[]>('/videos/pending'), refetchInterval: 5000 });
  const [editId, setEditId] = useState<string | null>(null);
  const schedule = useMutation({
    mutationFn: (variantId: string) => api.post('/publications', { clipVariantId: variantId, slot: 'next' }),
    onSuccess: () => qc.invalidateQueries(),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/clips/${id}`), onSuccess: () => qc.invalidateQueries() });
  const rerender = useMutation({ mutationFn: (id: string) => api.post(`/clips/${id}/rerender`), onSuccess: () => qc.invalidateQueries() });

  const clips = all ?? [];
  const ready = clips.filter((c) => c.status === 'READY');
  const working = clips.filter((c) => IN_WORK.includes(c.status));
  const proposed = clips.filter((c) => c.status === 'PROPOSED');
  const proposedBySource = [...new Map(proposed.map((c) => [c.source?.id, c.source])).values()].filter(Boolean);
  const error = (remove.error ?? schedule.error ?? rerender.error) as Error | null;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 className="page-title !mb-0">Клипы</h1>
        <button className="btn btn-dark ml-auto" onClick={() => setCreating(true)}>➕ Создать видео</button>
      </div>
      {error && <div className="mb-3 rounded bg-red-50 p-2 text-sm text-red-700">{error.message}</div>}

      {(working.length > 0 || (pending ?? []).length > 0) && (
        <section className="mb-6">
          <h2 className="mb-2 font-semibold">В работе</h2>
          <div className="flex flex-col gap-2">
            {(pending ?? []).map((p) => (
              <div key={`p-${p.id}`} className="card flex items-center gap-3 text-sm">
                <span className="text-xl" aria-hidden>⏬</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.pendingMontage?.title || 'Эдит'} — {p.title}</div>
                  <div className={`text-xs ${p.status === 'FAILED' ? 'text-red-600' : 'text-slate-500'}`}>
                    {p.status === 'FAILED' ? `не удалось скачать: ${p.errorMessage ?? ''}` : 'скачиваю исходник — эдит соберётся сам'} · {fmtWhen(p.createdAt)}
                  </div>
                </div>
                <Link className="btn-sm btn-ghost" to={`/sources/${p.id}`}>Открыть</Link>
              </div>
            ))}
            {working.map((c) => (
              <div key={c.id} className="card flex items-center gap-3 text-sm">
                <span className="text-xl" aria-hidden>{c.status === 'FAILED' ? '⚠️' : '⚙️'}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{c.title}</div>
                  <div className={`text-xs ${c.status === 'FAILED' ? 'text-red-600' : 'text-slate-500'}`}>
                    {c.montageTargetS ? 'эдит · ' : ''}{STAGE[c.status] ?? c.status} · {fmtWhen(c.createdAt)}
                  </div>
                </div>
                {c.status === 'FAILED' && <button className="btn-sm btn-amber" onClick={() => rerender.mutate(c.id)}>Повторить</button>}
                {['APPROVED', 'FAILED'].includes(c.status) && <ConfirmButton onConfirm={() => remove.mutate(c.id)}>Удалить</ConfirmButton>}
              </div>
            ))}
          </div>
        </section>
      )}

      {proposedBySource.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 font-semibold">Ждут проверки <span className="text-sm font-normal text-slate-500">({proposed.length})</span></h2>
          <div className="flex flex-wrap gap-2">
            {proposedBySource.map((s: any) => (
              <Link key={s.id} to={`/sources/${s.id}`} className="btn-sm btn-ghost">
                {s.title} · {proposed.filter((c) => c.source?.id === s.id).length} шт. ›
              </Link>
            ))}
          </div>
        </section>
      )}

      <h2 className="mb-2 font-semibold">Готовые</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {ready.map((c) => (
          <ClipCard
            key={c.id}
            c={c}
            onEdit={() => setEditId(c.id)}
            onSchedule={(id) => schedule.mutate(id)}
            onDelete={() => remove.mutate(c.id)}
          />
        ))}
        {all && ready.length === 0 && (
          <div className="text-slate-400">
            Готовых клипов пока нет — нажмите «➕ Создать видео».
          </div>
        )}
      </div>

      <NewVideoSheet open={creating} onClose={() => setCreating(false)} />
      <Sheet open={Boolean(editId)} title="Изменить клип" onClose={() => setEditId(null)} wide>
        {(() => {
          const c = clips.find((x) => x.id === editId);
          return c ? <ClipEditor key={c.id} clip={c} source={c.source ?? {}} mode="edit" onDone={() => setEditId(null)} /> : null;
        })()}
      </Sheet>
    </div>
  );
}
