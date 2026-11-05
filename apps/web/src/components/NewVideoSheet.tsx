import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { Sheet } from './Sheet.js';

const KINDS: { value: 'montage' | 'auto' | 'manual'; title: string; text: string }[] = [
  { value: 'montage', title: '⚡ Эдит', text: 'Нарезка самых ярких моментов под музыку — готовый ролик без вашего участия' },
  { value: 'manual', title: '✂️ Выберу сам', text: 'Откроется видео — отметите начало и конец нужного фрагмента' },
  { value: 'auto', title: '🤖 Предложи клипы', text: 'Система найдёт 5 удачных моментов — вы одобрите нужные' },
];

/**
 * «Создать видео прямо сейчас»: источник (ссылка или уже скачанное видео) → что сделать →
 * готово. Скачивание и сборка идут сами, прогресс — в «Клипах» → «В работе».
 */
export function NewVideoSheet({ open, onClose, sourceId }: { open: boolean; onClose: () => void; sourceId?: string }) {
  return (
    <Sheet open={open} title="Создать видео" onClose={onClose} wide>
      {open && <NewVideoForm onClose={onClose} presetSourceId={sourceId} />}
    </Sheet>
  );
}

function NewVideoForm({ onClose, presetSourceId }: { onClose: () => void; presetSourceId?: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'url' | 'source'>(presetSourceId ? 'source' : 'url');
  const [url, setUrl] = useState('');
  const [sourceId, setSourceId] = useState(presetSourceId ?? '');
  const [kind, setKind] = useState<'montage' | 'auto' | 'manual'>('montage');
  const [licensed, setLicensed] = useState(false);
  const [montage, setMontage] = useState({ targetS: 30, music: 'auto', musicMix: 'duck', title: '', hookText: '' });

  const { data: sources } = useQuery({
    queryKey: ['sources', 'downloaded'],
    queryFn: () => api.get<{ items: any[] }>('/sources?limit=100'),
    enabled: mode === 'source',
  });
  const { data: tracks } = useQuery({ queryKey: ['music'], queryFn: () => api.get<any[]>('/music') });
  const downloaded = (sources?.items ?? []).filter((s) => s.originalKey);
  const chosen = downloaded.find((s) => s.id === sourceId);

  const create = useMutation({
    mutationFn: () =>
      api.post<{ sourceId: string; clipId: string | null; pending: boolean; next: 'clips' | 'source' }>('/videos', {
        ...(mode === 'url' ? { url } : { sourceId }),
        kind,
        licensed,
        montage: { ...montage, title: montage.title || 'Эдит' },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      onClose();
      navigate(r.next === 'source' ? `/sources/${r.sourceId}` : '/clips');
    },
  });

  const canSubmit = mode === 'url' ? /^https?:\/\//.test(url) : Boolean(sourceId);
  const usable = (tracks ?? []).filter((t) => t.enabled && t.fileKey);
  const rightsKnown = chosen && !['UNKNOWN', 'REJECTED'].includes(chosen.rightsStatus);

  return (
    <div className="flex flex-col gap-4 text-sm">
      {/* 1. Откуда */}
      <section>
        <div className="mb-2 font-medium">1. Видео-исходник</div>
        <div className="mb-2 grid grid-cols-2 gap-2">
          <button className={`btn ${mode === 'url' ? 'btn-dark' : 'btn-ghost'}`} onClick={() => setMode('url')}>По ссылке</button>
          <button className={`btn ${mode === 'source' ? 'btn-dark' : 'btn-ghost'}`} onClick={() => setMode('source')}>Уже скачанное</button>
        </div>
        {mode === 'url' ? (
          <>
            <input className="input" placeholder="https://youtube.com/…, https://tiktok.com/…, ссылка на .mp4" value={url} onChange={(e) => setUrl(e.target.value)} />
            <p className="mt-1 text-xs text-slate-500">Скачается автоматически (обычно 1–3 минуты).</p>
          </>
        ) : (
          <select className="input" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            <option value="">— выберите видео —</option>
            {downloaded.map((s) => (
              <option key={s.id} value={s.id}>{s.title}</option>
            ))}
          </select>
        )}
      </section>

      {/* 2. Что сделать */}
      <section>
        <div className="mb-2 font-medium">2. Что сделать</div>
        <div className="flex flex-col gap-2">
          {KINDS.map((k) => (
            <label key={k.value} className={`card flex cursor-pointer gap-3 ${kind === k.value ? 'ring-2 ring-slate-900' : ''}`}>
              <input type="radio" className="mt-1 h-5 w-5" checked={kind === k.value} onChange={() => setKind(k.value)} />
              <span>
                <span className="font-medium">{k.title}</span>
                <span className="block text-xs text-slate-500">{k.text}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      {/* 3. Настройки эдита */}
      {kind === 'montage' && (
        <section className="flex flex-col gap-2">
          <div className="font-medium">3. Эдит</div>
          <div className="grid grid-cols-2 gap-2">
            <select className="input" value={montage.targetS} onChange={(e) => setMontage({ ...montage, targetS: Number(e.target.value) })} aria-label="Длина">
              {[15, 20, 30, 45, 60].map((s) => <option key={s} value={s}>{s} секунд</option>)}
            </select>
            <select className="input" value={montage.musicMix} onChange={(e) => setMontage({ ...montage, musicMix: e.target.value })} aria-label="Звук">
              <option value="duck">Музыка тихо под звуком</option>
              <option value="replace">Только музыка</option>
            </select>
          </div>
          <select className="input" value={montage.music} onChange={(e) => setMontage({ ...montage, music: e.target.value })} aria-label="Музыка">
            <option value="auto">Музыка: авто (по настройкам)</option>
            <option value="none">Без музыки</option>
            {usable.map((t) => <option key={t.id} value={t.id}>{t.title} — {t.artist}</option>)}
          </select>
          <input className="input" maxLength={100} placeholder="Название (необязательно)" value={montage.title} onChange={(e) => setMontage({ ...montage, title: e.target.value })} />
          <input className="input" maxLength={120} placeholder="Хук-текст на первые 3 с (необязательно)" value={montage.hookText} onChange={(e) => setMontage({ ...montage, hookText: e.target.value })} />
        </section>
      )}

      {/* Права */}
      {!rightsKnown && (
        <label className="flex min-h-[44px] items-start gap-3 rounded-md bg-slate-50 p-3">
          <input type="checkbox" className="mt-0.5 h-5 w-5" checked={licensed} onChange={(e) => setLicensed(e.target.checked)} />
          <span>
            У меня есть права / лицензия на это видео
            <span className="block text-xs text-slate-500">
              Без галочки ролик всё равно соберётся, но будет с меткой «Нужна лицензия» и не опубликуется, пока вы не подтвердите права.
            </span>
          </span>
        </label>
      )}

      {create.error && <div className="text-red-600">{(create.error as Error).message}</div>}
      <button className="btn btn-dark w-full" disabled={!canSubmit || create.isPending} onClick={() => create.mutate()}>
        {create.isPending ? 'Создаю…' : kind === 'montage' ? '⚡ Создать эдит' : kind === 'manual' ? '✂️ Открыть видео' : '🤖 Найти клипы'}
      </button>
    </div>
  );
}
