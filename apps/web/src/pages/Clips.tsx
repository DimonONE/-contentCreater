import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

/** URL файла из хранилища (presigned S3 или локальный mock-путь API). */
function useMediaUrl(key?: string | null) {
  const { data } = useQuery({
    queryKey: ['media', key],
    queryFn: () => api.get<{ url: string }>(`/media?key=${encodeURIComponent(key!)}`),
    enabled: Boolean(key),
    staleTime: 10 * 60 * 1000, // presigned живёт 15 мин
  });
  return data?.url;
}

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

function ClipCard({ c, onRerender, onSchedule }: { c: any; onRerender: () => void; onSchedule: (variantId: string) => void }) {
  const ready = (c.variants ?? []).filter((v: any) => v.status === 'READY' && v.finalKey);
  const [lang, setLang] = useState<string | undefined>(ready[0]?.lang);
  const current = ready.find((v: any) => v.lang === lang) ?? ready[0];
  return (
    <div className="card">
      <ClipPreview variant={current} />
      <div className="font-medium">{c.title}</div>
      <div className="mb-2 text-xs text-slate-400">
        score {c.aiScore} · {Math.round((c.endMs - c.startMs) / 1000)} с
      </div>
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
      <div className="flex flex-wrap gap-1">
        <button className="btn-sm btn-dark" onClick={onRerender}>Перерендер</button>
        {current && (
          <a className="btn-sm btn-ghost" href={`/api/v1/media/file?key=${encodeURIComponent(current.finalKey)}`} download>
            Скачать {current.lang}
          </a>
        )}
        {ready.map((v: any) => (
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
  const rerender = useMutation({ mutationFn: (id: string) => api.post(`/clips/${id}/rerender`), onSuccess: () => qc.invalidateQueries() });
  const schedule = useMutation({
    mutationFn: (variantId: string) => api.post('/publications', { clipVariantId: variantId, slot: 'next' }),
    onSuccess: () => qc.invalidateQueries(),
  });

  return (
    <div>
      <h1 className="page-title">Клипы</h1>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {(data ?? []).map((c) => (
          <ClipCard key={c.id} c={c} onRerender={() => rerender.mutate(c.id)} onSchedule={(id) => schedule.mutate(id)} />
        ))}
        {(!data || data.length === 0) && <div className="text-slate-400">Готовых клипов пока нет</div>}
      </div>
    </div>
  );
}
