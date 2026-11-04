import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtTime, useMediaUrl } from '../lib/media.js';
import { Sheet } from '../components/Sheet.js';
import { ClipEditor } from '../components/ClipEditor.js';

const RIGHTS = ['UNKNOWN', 'OWN', 'LICENSED', 'CREATIVE_COMMONS', 'AUTHOR_PERMISSION', 'REJECTED'];
const RIGHTS_LABEL: Record<string, string> = {
  UNKNOWN: 'Не подтверждены',
  OWN: 'Свой контент',
  LICENSED: 'Лицензия',
  CREATIVE_COMMONS: 'Creative Commons',
  AUTHOR_PERMISSION: 'Разрешение автора',
  REJECTED: 'Нет прав',
};
const CLIP_STATUS: Record<string, string> = {
  PROPOSED: 'на проверке',
  APPROVED: 'одобрен',
  DISCARDED: 'отклонён',
  CUTTING: 'нарезка',
  DUBBING: 'озвучка',
  RENDERING: 'рендер',
  READY: 'готов',
  FAILED: 'ошибка',
};

function RightsPanel({ src }: { src: any }) {
  const qc = useQueryClient();
  const [note, setNote] = useState<string>(src.rightsNote ?? '');
  const proofUrl = useMediaUrl(src.rightsProofKey);
  const done = () => qc.invalidateQueries();

  const patch = useMutation({ mutationFn: (body: object) => api.patch(`/sources/${src.id}`, body), onSuccess: done });
  const upload = useMutation({ mutationFn: (file: File) => api.upload(`/sources/${src.id}/rights-proof`, file), onSuccess: done });
  const retry = useMutation({ mutationFn: () => api.post(`/sources/${src.id}/retry`), onSuccess: done });
  const blocked = src.rightsStatus === 'UNKNOWN' || src.rightsStatus === 'REJECTED';
  const error = (patch.error ?? upload.error ?? retry.error) as Error | null;

  return (
    <div className="card mb-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Права</h2>
        <span className={`rounded px-2 py-0.5 text-xs ${blocked ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'}`}>
          {blocked ? 'загрузка и публикация заблокированы' : 'подтверждены'}
        </span>
      </div>
      <select className="input sm:w-64" aria-label="Статус прав" value={src.rightsStatus} onChange={(e) => patch.mutate({ rightsStatus: e.target.value })}>
        {RIGHTS.map((r) => (
          <option key={r} value={r}>{RIGHTS_LABEL[r]}</option>
        ))}
      </select>
      <label className="text-sm">
        <span className="text-slate-500">Основание (ссылка на программу клиппинга, переписка, атрибуция CC)</span>
        <textarea className="input mt-1 min-h-[80px] py-2" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost" disabled={note === (src.rightsNote ?? '') || patch.isPending} onClick={() => patch.mutate({ rightsNote: note })}>
          Сохранить основание
        </button>
        <label className="btn btn-ghost cursor-pointer">
          {upload.isPending ? 'Загрузка…' : '📎 Файл-доказательство'}
          <input
            type="file"
            className="hidden"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.eml,.doc,.docx"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate(f);
              e.target.value = '';
            }}
          />
        </label>
        {proofUrl && (
          <a className="text-sm text-blue-600 underline" href={proofUrl} target="_blank" rel="noreferrer">
            Открыть файл
          </a>
        )}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
        {['DISCOVERED', 'REJECTED'].includes(src.status) && (
          <button className="btn btn-green flex-1 sm:flex-none" onClick={() => patch.mutate({ status: 'APPROVED' })}>Одобрить источник</button>
        )}
        {src.status === 'FAILED' && (
          <button className="btn btn-amber flex-1 sm:flex-none" onClick={() => retry.mutate()}>Retry</button>
        )}
      </div>
      {error && <div className="text-sm text-red-600">{error.message}</div>}
    </div>
  );
}

export default function SourceDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [openClipId, setOpenClipId] = useState<string | null>(null);
  const { data: src } = useQuery({ queryKey: ['source', id], queryFn: () => api.get<any>(`/sources/${id}`) });
  const { data: jobs } = useQuery({ queryKey: ['jobs', 'source', id], queryFn: () => api.get<any[]>(`/jobs?entityType=source&entityId=${id}`) });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<any>('/settings'), staleTime: 60_000 });

  // Своя нарезка: создаём клип с длиной из настроек и сразу открываем редактор.
  const addManual = useMutation({
    mutationFn: () => {
      const len = (settings?.clipping?.clipMaxSeconds ?? 15) * 1000;
      const end = Math.min(len, (src.durationS || 600) * 1000);
      return api.post<{ id: string }>('/clips/manual', { sourceVideoId: id, startMs: 0, endMs: end, title: 'Свой фрагмент' });
    },
    onSuccess: async (clip) => {
      await qc.invalidateQueries({ queryKey: ['source', id] });
      setOpenClipId(clip.id);
    },
  });

  if (!src) return <div>Загрузка…</div>;
  const transcript = src.transcript?.segments as { segments?: any[] } | undefined;
  const clips: any[] = [...(src.clips ?? [])].sort((a, b) => Number(b.status === 'PROPOSED') - Number(a.status === 'PROPOSED'));
  const opened = clips.find((c) => c.id === openClipId);
  const proposed = clips.filter((c) => c.status === 'PROPOSED').length;

  return (
    <div>
      <h1 className="mb-1 break-words text-xl font-bold sm:text-2xl">{src.title}</h1>
      <div className="mb-4 text-sm text-slate-500">
        {src.channelName} · {Number(src.views).toLocaleString()} просмотров · {src.status}
        {src.url && (
          <>
            {' · '}
            <a className="text-blue-600 underline" href={src.url} target="_blank" rel="noreferrer">оригинал</a>
          </>
        )}
      </div>

      <RightsPanel key={src.rightsNote ?? ''} src={src} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="font-semibold">
              Клипы{proposed > 0 && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700">ждут проверки: {proposed}</span>}
            </h2>
            {src.originalKey && (
              <button className="btn-sm btn-ghost" disabled={addManual.isPending} onClick={() => addManual.mutate()}>+ Свой фрагмент</button>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {clips.map((c) => (
              <div key={c.id} className="card flex items-center gap-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {c.title} <span className="text-slate-400">score {c.aiScore}</span>
                  </div>
                  <div className="text-slate-500">
                    {fmtTime(c.startMs / 1000)}–{fmtTime(c.endMs / 1000)} · {((c.endMs - c.startMs) / 1000).toFixed(1)} с · {CLIP_STATUS[c.status] ?? c.status}
                  </div>
                  {c.hookText && <div className="truncate text-xs text-slate-400">{c.hookText}</div>}
                </div>
                {c.status === 'PROPOSED' && (
                  <button className="btn-sm btn-green" onClick={() => setOpenClipId(c.id)}>Проверить</button>
                )}
                {['READY', 'FAILED', 'APPROVED'].includes(c.status) && (
                  <button className="btn-sm btn-ghost" onClick={() => setOpenClipId(c.id)}>Изменить</button>
                )}
                {c.status === 'READY' && (
                  <Link className="btn-sm btn-ghost" to="/clips">Смотреть</Link>
                )}
              </div>
            ))}
            {clips.length === 0 && <div className="text-sm text-slate-400">Клипов пока нет</div>}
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
              <span key={i} className="mr-1" title={fmtTime(s.startMs / 1000)}>{s.text} </span>
            ))}
          </div>
        </div>
      )}

      <Sheet open={Boolean(opened)} title={opened?.status === 'PROPOSED' ? 'Проверка клипа' : 'Изменить клип'} onClose={() => setOpenClipId(null)} wide>
        {opened && (
          <ClipEditor
            key={opened.id}
            clip={opened}
            source={src}
            mode={opened.status === 'PROPOSED' ? 'review' : 'edit'}
            onDone={() => setOpenClipId(null)}
          />
        )}
      </Sheet>
    </div>
  );
}
