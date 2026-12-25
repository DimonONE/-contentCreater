import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useMediaUrl } from '../lib/media.js';
import { PLATFORM_ICON, PLATFORM_LABEL, StatusBadge, toLocalInput } from '../lib/publications.js';
import { ConfirmButton } from './ConfirmButton.js';
import { Sheet } from './Sheet.js';
import { TikTokPostSheet } from './TikTokPostSheet.js';

const EDITABLE = ['DRAFT', 'SCHEDULED'];
const JOB_LABEL: Record<string, string> = { publish: 'Загрузка на платформу', 'publish.poll': 'Проверка статуса', stats: 'Сбор статистики' };
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—');

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-100 py-1.5 text-sm">
      <span className="shrink-0 text-slate-500">{k}</span>
      <span className="min-w-0 break-words text-right">{children}</span>
    </div>
  );
}

/** Карточка публикации: ссылка на пост, статус, история попыток, ошибки, статистика и действия. */
export function PublicationSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <Sheet open={Boolean(id)} title="Публикация" onClose={onClose} wide>
      {id && <PublicationBody key={id} id={id} onClose={onClose} />}
    </Sheet>
  );
}

function PublicationBody({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: pub } = useQuery({
    queryKey: ['publication', id],
    queryFn: () => api.get<any>(`/publications/${id}`),
    // Пока публикация в работе — обновляем, чтобы видеть смену статуса.
    refetchInterval: (q) => (['QUEUED', 'UPLOADING', 'PROCESSING'].includes(q.state.data?.status) ? 3000 : false),
  });
  const video = useMediaUrl(pub?.variant?.finalKey);
  const image = useMediaUrl(pub?.meme?.imageKey);
  const [when, setWhen] = useState('');
  const [texts, setTexts] = useState<{ title: string; description: string; hashtags: string } | null>(null);
  const [tiktokOpen, setTiktokOpen] = useState(false);

  const refresh = () => qc.invalidateQueries();
  const closeAfter = () => {
    refresh();
    onClose();
  };
  const publishNow = useMutation({ mutationFn: () => api.post(`/publications/${id}/publish-now`), onSuccess: refresh });
  const viaBrowser = useMutation({ mutationFn: () => api.post(`/publications/${id}/tiktok-browser`), onSuccess: refresh });
  const move = useMutation({ mutationFn: (scheduledAt: string) => api.patch(`/publications/${id}`, { scheduledAt }), onSuccess: refresh });
  const setStatus = useMutation({
    mutationFn: (status: 'DRAFT' | 'SCHEDULED') =>
      api.patch(`/publications/${id}`, { status, ...(status === 'SCHEDULED' && when ? { scheduledAt: new Date(when).toISOString() } : {}) }),
    onSuccess: refresh,
  });
  const cancel = useMutation({ mutationFn: () => api.patch(`/publications/${id}`, { status: 'CANCELLED' }), onSuccess: closeAfter });
  const saveTexts = useMutation({
    mutationFn: () =>
      api.patch(`/publications/${id}`, {
        title: texts!.title,
        description: texts!.description,
        hashtags: texts!.hashtags.split(/[\s,]+/).filter(Boolean).map((h) => (h.startsWith('#') ? h : `#${h}`)),
      }),
    onSuccess: () => {
      setTexts(null);
      refresh();
    },
  });

  if (!pub) return <div className="py-8 text-center text-slate-400">Загрузка…</div>;

  const editable = EDITABLE.includes(pub.status);
  // Настоящий TikTok: публикация только через экран Direct Post (явный выбор пользователя).
  const realTiktok = pub.account?.platform === 'TIKTOK' && !pub.mock;
  const platform = PLATFORM_LABEL[pub.account?.platform] ?? pub.account?.platform;
  const t = texts ?? { title: pub.title ?? '', description: pub.description ?? '', hashtags: (pub.hashtags ?? []).join(' ') };
  const error = (publishNow.error ?? viaBrowser.error ?? move.error ?? setStatus.error ?? cancel.error ?? saveTexts.error) as Error | null;
  const stats = pub.stats as Record<string, { views?: number; likes?: number; comments?: number; shares?: number }> | null;

  const browserButton = (pub.variant || pub.meme) && (
    <>
      <ConfirmButton
        className="btn btn-ghost w-full"
        confirmText={pub.meme ? 'Мем выйдет по-настоящему, с меткой «создано ИИ». Публикуем?' : 'Ролик выйдет по-настоящему. Публикуем?'}
        disabled={viaBrowser.isPending}
        onConfirm={() => viaBrowser.mutate()}
      >
        {pub.meme ? '🌐 Опубликовать через браузер' : '🧪 Проверить публикацию через браузер'}
      </ConfirmButton>
      <p className="-mt-1 text-xs text-slate-500">
        Настоящая публикация через Chrome. Видимость из панели не применяется — {pub.meme ? 'пост' : 'ролик'} могут увидеть все.
      </p>
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Шапка: что, куда, статус */}
      <div className="flex gap-3">
        {image && <img src={image} alt="" className="aspect-[3/4] w-24 shrink-0 rounded object-cover" />}
        {video && <video src={video} className="aspect-[9/16] w-24 shrink-0 rounded bg-black object-cover" controls preload="metadata" playsInline />}
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{pub.title || pub.variant?.clip?.title}</div>
          <div className="mt-0.5 text-sm text-slate-500">
            {PLATFORM_ICON[pub.account?.platform]} {platform} · {pub.account?.displayName}
            {pub.account?.handle && ` (@${pub.account.handle})`} · {(pub.variant?.lang ?? pub.meme?.lang)?.toUpperCase()}
          </div>
          <div className="mt-2 flex gap-1">
            <StatusBadge status={pub.status} />
            {pub.mock && <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">тест</span>}
          </div>
        </div>
      </div>

      {pub.mock && (
        <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-600">
          🧪 <b>Тестовая публикация.</b> Прошла через заглушку — в {platform} ничего не отправлялось, поэтому ссылки на пост нет.
          Настоящие публикации идут через подключённые в «Аккаунтах» аккаунты без метки «тестовый».
        </div>
      )}

      {/* Результат: ссылка на пост */}
      {pub.status === 'PUBLISHED' && !pub.mock &&
        (pub.platformSettings?.mode === 'inbox' ? (
          <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-600">
            Отправлено <b>во входящие TikTok</b>. Откройте уведомление в приложении, выберите музыку и опубликуйте.
          </div>
        ) : pub.externalUrl ? (
          <a className="btn btn-dark w-full" href={pub.externalUrl} target="_blank" rel="noreferrer">
            {PLATFORM_ICON[pub.account?.platform]} Открыть пост в {platform} ↗
          </a>
        ) : (
          <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-600">
            Опубликовано <b>приватно</b> — пост виден только владельцу аккаунта в приложении {platform} (раздел приватных видео).
            Пока приложение TikTok не прошло аудит, публичных постов и ссылок на них не бывает.
          </div>
        ))}

      {!pub.licensed && (
        <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          🔒 <b>Нужна лицензия.</b> Публикация заблокирована, пока у источника не подтверждены права.{' '}
          <Link className="underline" to={`/sources/${pub.variant.clip.source.id}`} onClick={onClose}>Проставить права</Link>
        </div>
      )}

      {pub.status === 'FAILED' && (
        <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          <div className="font-medium">Ошибка{pub.errorCode ? ` (${pub.errorCode})` : ''}</div>
          <div className="mt-1 break-words">{pub.errorMessage ?? 'без описания — см. историю ниже'}</div>
          {pub.licensed &&
            (realTiktok ? (
              <div className="mt-2 flex flex-col gap-2">
                <button className="btn btn-blue w-full" onClick={() => setTiktokOpen(true)}>↻ Проверить настройки и повторить</button>
                {browserButton}
              </div>
            ) : (
              <button className="btn btn-blue mt-2 w-full" disabled={publishNow.isPending} onClick={() => publishNow.mutate()}>
                ↻ Повторить публикацию
              </button>
            ))}
        </div>
      )}

      {/* Детали */}
      <div>
        <Row k="Запланировано">{fmt(pub.scheduledAt)}</Row>
        <Row k="Опубликовано">{fmt(pub.publishedAt)}</Row>
        <Row k="Приватность">{pub.privacy === 'PUBLIC' ? 'публично' : 'приватно'}{pub.account?.auditMode === 'PRIVATE_ONLY' ? ' (аккаунт до аудита — только приватно)' : ''}</Row>
        <Row k="Попыток">{pub.attempt}</Row>
        {pub.externalPostId && <Row k="ID у платформы"><span className="font-mono text-xs">{pub.externalPostId}</span></Row>}
        {pub.variant && <><Row k="Клип">{pub.variant?.clip?.title}{pub.variant?.clip?.montageTargetS ? ' (эдит)' : ''}</Row>
        <Row k="Источник">
          <Link className="text-blue-600 underline" to={`/sources/${pub.variant.clip.source.id}`} onClick={onClose}>{pub.variant.clip.source.title}</Link>
        </Row></>}
      </div>

      {stats && Object.keys(stats).length > 0 && (
        <div>
          <div className="mb-1 text-sm font-medium">Статистика</div>
          {Object.entries(stats).map(([window, s]) => (
            <Row key={window} k={`через ${window}`}>
              👁 {s.views ?? '—'} · ❤️ {s.likes ?? '—'} · 💬 {s.comments ?? '—'}
            </Row>
          ))}
        </div>
      )}

      {/* История попыток */}
      {pub.jobs?.length > 0 && (
        <details className="rounded border border-slate-200 p-3" open={pub.status === 'FAILED'}>
          <summary className="cursor-pointer text-sm font-medium">История ({pub.jobs.length})</summary>
          <div className="mt-2 flex flex-col gap-1 text-xs">
            {pub.jobs.map((j: any) => (
              <div key={j.id} className="border-b border-slate-100 py-1">
                <span className="text-slate-400">{fmt(j.createdAt)}</span> · {JOB_LABEL[j.type] ?? j.type} ·{' '}
                <span className={j.status === 'FAILED' ? 'text-red-600' : j.status === 'SUCCEEDED' ? 'text-emerald-700' : ''}>{j.status}</span>
                {j.error && <div className="break-words text-red-600">{j.error}</div>}
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Действия до публикации */}
      {editable && (
        <div className="flex flex-col gap-3">
          {pub.licensed && realTiktok && (
            <button className="btn btn-dark w-full" onClick={() => setTiktokOpen(true)}>
              🎵 Настроить и опубликовать в TikTok
            </button>
          )}
          {pub.licensed && realTiktok && browserButton}
          {realTiktok && pub.needsTiktokConsent && (
            <p className="-mt-1 text-xs text-slate-500">
              TikTok требует, чтобы видимость и разрешения вы выбрали сами для каждого поста — поэтому публикация ждёт подтверждения.
            </p>
          )}
          {pub.licensed && !realTiktok && (
            <button className="btn btn-blue w-full" disabled={publishNow.isPending} onClick={() => publishNow.mutate()}>
              🚀 Опубликовать сейчас
            </button>
          )}
          <div className="flex gap-2">
            <input
              type="datetime-local"
              className="input flex-1"
              value={when || (pub.scheduledAt ? toLocalInput(new Date(pub.scheduledAt)) : '')}
              onChange={(e) => setWhen(e.target.value)}
            />
            <button className="btn btn-dark" disabled={!when || move.isPending} onClick={() => move.mutate(new Date(when).toISOString())}>
              Перенести
            </button>
          </div>
          <details className="rounded border border-slate-200 p-3" open={!pub.title}>
            <summary className="cursor-pointer text-sm font-medium">Заголовок, описание, хэштеги</summary>
            <div className="mt-3 flex flex-col gap-2">
              <input className="input" maxLength={100} placeholder="Заголовок" value={t.title} onChange={(e) => setTexts({ ...t, title: e.target.value })} />
              <textarea className="input min-h-[96px] py-2" placeholder="Описание (с атрибуцией)" value={t.description} onChange={(e) => setTexts({ ...t, description: e.target.value })} />
              <input className="input" placeholder="#хэштеги через пробел" value={t.hashtags} onChange={(e) => setTexts({ ...t, hashtags: e.target.value })} />
              <button className="btn btn-dark" disabled={!texts || saveTexts.isPending} onClick={() => saveTexts.mutate()}>Сохранить тексты</button>
            </div>
          </details>
          {realTiktok ? (
            pub.status === 'SCHEDULED' && (
              <button className="btn btn-ghost w-full" disabled={setStatus.isPending} onClick={() => setStatus.mutate('DRAFT')}>
                Снять с расписания (в черновик)
              </button>
            )
          ) : pub.status === 'SCHEDULED' ? (
            <button className="btn btn-ghost w-full" disabled={setStatus.isPending} onClick={() => setStatus.mutate('DRAFT')}>
              Снять с расписания (в черновик)
            </button>
          ) : (
            pub.licensed && (
              <button className="btn btn-green w-full" disabled={setStatus.isPending} onClick={() => setStatus.mutate('SCHEDULED')}>
                Запланировать на {when ? 'выбранное' : 'указанное'} время
              </button>
            )
          )}
          <button className="btn btn-ghost w-full text-red-600" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            Отменить публикацию
          </button>
        </div>
      )}
      {['QUEUED', 'UPLOADING', 'PROCESSING'].includes(pub.status) && (
        <div className="text-center text-sm text-slate-500">⏳ Идёт публикация — статус обновляется сам…</div>
      )}
      {error && <div className="text-sm text-red-600">{error.message}</div>}
      <TikTokPostSheet id={tiktokOpen ? id : null} onClose={() => setTiktokOpen(false)} />
    </div>
  );
}
