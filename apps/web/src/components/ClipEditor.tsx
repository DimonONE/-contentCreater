import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtTime, useMediaUrl } from '../lib/media.js';

interface ClipLike {
  id: string;
  music?: string;
  musicMix?: string;
  cropMode?: string;
  montageTargetS?: number | null;
  segments?: unknown;
  startMs: number;
  endMs: number;
  title: string;
  hookText: string;
  status: string;
}

interface SourceLike {
  originalKey?: string | null;
  durationS?: number | null;
}

const NUDGE_S = 0.5;
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Проверка клипа оператором (ручной шлюз ТЗ 5): просмотр фрагмента исходника,
 * правка границ и текстов. review — для предложенных (одобрить/отклонить),
 * edit — для готовых (сохранить и перерендерить).
 */
export function ClipEditor({ clip, source, mode, onDone }: { clip: ClipLike; source: SourceLike; mode: 'review' | 'edit'; onDone?: () => void }) {
  const qc = useQueryClient();
  const video = useRef<HTMLVideoElement>(null);
  const src = useMediaUrl(source.originalKey);
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<any>('/settings'), staleTime: 60_000 });

  const [start, setStart] = useState(clip.startMs / 1000);
  const [end, setEnd] = useState(clip.endMs / 1000);
  const [title, setTitle] = useState(clip.title);
  const [hook, setHook] = useState(clip.hookText);
  const [playingFragment, setPlayingFragment] = useState(false);
  const [music, setMusic] = useState(clip.music ?? 'auto');
  const [musicMix, setMusicMix] = useState(clip.musicMix ?? 'duck');
  const [cropMode, setCropMode] = useState(clip.cropMode ?? 'blur_fill');
  const cropChanged = cropMode !== (clip.cropMode ?? 'blur_fill');
  const { data: tracks } = useQuery({ queryKey: ['music'], queryFn: () => api.get<any[]>('/music'), staleTime: 60_000 });
  const musicChanged = music !== (clip.music ?? 'auto') || musicMix !== (clip.musicMix ?? 'duck');

  const maxS = source.durationS || Infinity;
  const length = end - start;
  const minLen = settings?.clipping?.clipMinSeconds;
  const maxLen = settings?.clipping?.clipMaxSeconds;
  const lengthWarn =
    length <= 0
      ? 'Конец должен быть позже начала'
      : length > 60
        ? 'Длиннее 60 с — это уже не шортс'
        : minLen && maxLen && (length < minLen || length > maxLen)
          ? `Вне диапазона из настроек (${minLen}–${maxLen} с)`
          : '';
  const boundsChanged = Math.round(start * 1000) !== clip.startMs || Math.round(end * 1000) !== clip.endMs;

  const seek = (t: number) => {
    if (video.current) video.current.currentTime = Math.max(0, Math.min(t, maxS));
  };

  // Первый кадр клипа сразу после загрузки метаданных.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const onMeta = () => (v.currentTime = clip.startMs / 1000);
    v.addEventListener('loadedmetadata', onMeta);
    return () => v.removeEventListener('loadedmetadata', onMeta);
  }, [src, clip.startMs]);

  // «Проиграть фрагмент» — стоп на конце клипа.
  useEffect(() => {
    const v = video.current;
    if (!v || !playingFragment) return;
    const onTime = () => {
      if (v.currentTime >= end) {
        v.pause();
        setPlayingFragment(false);
      }
    };
    const onPause = () => setPlayingFragment(false);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('pause', onPause);
    return () => {
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('pause', onPause);
    };
  }, [playingFragment, end]);

  const playFragment = () => {
    seek(start);
    setPlayingFragment(true);
    void video.current?.play();
  };

  const setStartTo = (t: number) => {
    const v = round1(Math.max(0, Math.min(t, end - 1)));
    setStart(v);
    seek(v);
  };
  const setEndTo = (t: number) => {
    const v = round1(Math.min(maxS, Math.max(t, start + 1)));
    setEnd(v);
    seek(v);
  };
  const now = () => video.current?.currentTime ?? 0;

  const payload = () => ({
    ...(boundsChanged ? { startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) } : {}),
    ...(title !== clip.title ? { title } : {}),
    ...(hook !== clip.hookText ? { hookText: hook } : {}),
    ...(musicChanged ? { music, musicMix } : {}),
    ...(cropChanged ? { cropMode } : {}),
  });
  const done = () => {
    qc.invalidateQueries();
    onDone?.();
  };

  const isMontage = Boolean(clip.montageTargetS);
  const remontage = useMutation({ mutationFn: () => api.post(`/clips/${clip.id}/remontage`), onSuccess: done });
  const save = useMutation({ mutationFn: () => api.patch(`/clips/${clip.id}`, payload()), onSuccess: done });
  const approve = useMutation({ mutationFn: () => api.patch(`/clips/${clip.id}`, { ...payload(), status: 'APPROVED' }), onSuccess: done });
  const discard = useMutation({ mutationFn: () => api.patch(`/clips/${clip.id}`, { status: 'DISCARDED' }), onSuccess: done });
  const saveAndRender = useMutation({
    mutationFn: async () => {
      await api.patch(`/clips/${clip.id}`, payload());
      await api.post(`/clips/${clip.id}/rerender`);
    },
    onSuccess: done,
  });
  const busy = save.isPending || approve.isPending || discard.isPending || saveAndRender.isPending || remontage.isPending;
  const error = (save.error ?? approve.error ?? discard.error ?? saveAndRender.error ?? remontage.error) as Error | null;

  return (
    <div className="flex flex-col gap-3">
      {isMontage ? (
        <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-600">
          Эдит: {Array.isArray(clip.segments) ? clip.segments.length : '—'} шотов, ~{clip.montageTargetS} с. Шоты подобраны
          автоматически по динамике видео; «Пересобрать» подберёт их заново (например, под темп нового трека).
          <button className="btn btn-ghost mt-2 w-full" disabled={busy} onClick={() => remontage.mutate()}>
            🔀 Пересобрать эдит
          </button>
        </div>
      ) : (
        <>
      {src ? (
        <video ref={video} src={src} controls playsInline preload="metadata" className="aspect-video w-full rounded bg-black" />
      ) : (
        <div className="flex aspect-video w-full items-center justify-center rounded bg-slate-200 text-sm text-slate-500">
          Исходник ещё не загружен
        </div>
      )}

      <button className="btn btn-dark" disabled={!src} onClick={playFragment}>
        {playingFragment ? '⏸ Играет фрагмент…' : `▶ Проиграть фрагмент (${length.toFixed(1)} с)`}
      </button>

      {/* Границы: значение, сдвиг ±0.5 с, «взять текущий кадр» */}
      {(
        [
          ['Начало', start, setStartTo],
          ['Конец', end, setEndTo],
        ] as const
      ).map(([label, value, set]) => (
        <div key={label} className="flex flex-wrap items-center gap-2">
          <span className="w-14 text-sm text-slate-500">{label}</span>
          <button className="btn-sm btn-ghost w-11" aria-label={`${label} −0.5 с`} onClick={() => set(value - NUDGE_S)}>−</button>
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            className="input w-24 text-center tabular-nums"
            value={value}
            onChange={(e) => set(Number(e.target.value))}
            aria-label={`${label}, секунды`}
          />
          <button className="btn-sm btn-ghost w-11" aria-label={`${label} +0.5 с`} onClick={() => set(value + NUDGE_S)}>+</button>
          <button className="btn-sm btn-ghost" disabled={!src} onClick={() => set(now())}>= текущий кадр</button>
          <span className="text-xs tabular-nums text-slate-400">{fmtTime(value)}</span>
        </div>
      ))}
      <div className={`text-sm ${lengthWarn ? 'text-amber-600' : 'text-slate-500'}`}>
        Длина: {length.toFixed(1)} с{lengthWarn && ` — ${lengthWarn}`}
      </div>

        </>
      )}

      <label className="text-sm">
        <span className="text-slate-500">Название</span>
        <input className="input mt-1" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="text-slate-500">Хук-текст (первые 3 с)</span>
        <input className="input mt-1" maxLength={120} value={hook} onChange={(e) => setHook(e.target.value)} />
      </label>

      <label className="text-sm">
        <span className="text-slate-500">Кадрирование 9:16</span>
        <select className="input mt-1" value={cropMode} onChange={(e) => setCropMode(e.target.value)}>
          <option value="blur_fill">Весь кадр на размытом фоне</option>
          <option value="center_crop">Обрезать по центру (крупнее, края теряются)</option>
          <option value="fit_letterbox">Весь кадр, чёрные поля</option>
        </select>
      </label>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-sm">
          <span className="text-slate-500">Фоновая музыка</span>
          <select className="input mt-1" value={music} onChange={(e) => setMusic(e.target.value)}>
            <option value="auto">Авто (по настройкам)</option>
            <option value="none">Без музыки</option>
            {(tracks ?? [])
              .filter((t) => t.enabled && t.fileKey)
              .map((t) => (
                <option key={t.id} value={t.id}>{t.title} — {t.artist}</option>
              ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="text-slate-500">Звук</span>
          <select className="input mt-1" value={musicMix} onChange={(e) => setMusicMix(e.target.value)} disabled={music === 'none'}>
            <option value="duck">Музыка под звуком клипа</option>
            <option value="replace">Только музыка (монтаж, без субтитров)</option>
          </select>
        </label>
      </div>

      {error && <div className="text-sm text-red-600">{error.message}</div>}

      {mode === 'review' ? (
        <div className="grid grid-cols-3 gap-2">
          <button className="btn btn-ghost text-red-600" disabled={busy} onClick={() => discard.mutate()}>Отклонить</button>
          <button className="btn btn-ghost" disabled={busy || length <= 0} onClick={() => save.mutate()}>Сохранить</button>
          <button className="btn btn-green" disabled={busy || length <= 0} onClick={() => approve.mutate()}>Одобрить</button>
        </div>
      ) : (
        <button className="btn btn-blue" disabled={busy || length <= 0} onClick={() => saveAndRender.mutate()}>
          {boundsChanged || cropChanged ? 'Сохранить и перерендерить' : musicChanged ? 'Перерендерить с новой музыкой' : 'Перерендерить с новыми текстами'}
        </button>
      )}
    </div>
  );
}
