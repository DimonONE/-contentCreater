import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useMediaUrl } from '../lib/media.js';
import { toLocalInput } from '../lib/publications.js';
import { Sheet } from './Sheet.js';

const PRIVACY_LABEL: Record<string, string> = {
  PUBLIC_TO_EVERYONE: 'Все (Everyone)',
  MUTUAL_FOLLOW_FRIENDS: 'Друзья (Friends)',
  FOLLOWER_OF_CREATOR: 'Подписчики (Followers)',
  SELF_ONLY: 'Только я (Only me)',
};
const MUSIC_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const BC_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en';

/**
 * Экран «Опубликовать в TikTok» по правилам Direct Post (developers.tiktok.com/doc/content-sharing-guidelines):
 * ник аккаунта из свежего creator_info, превью, редактируемая подпись, видимость — вручную
 * без значения по умолчанию, взаимодействия выключены по умолчанию (запрещённые — серые),
 * раскрытие рекламы, текст согласия перед кнопкой, уведомление о времени обработки.
 */
export function TikTokPostSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <Sheet open={Boolean(id)} title="Опубликовать в TikTok" onClose={onClose} wide>
      {id && <TikTokPostBody key={id} id={id} onClose={onClose} />}
    </Sheet>
  );
}

function TikTokPostBody({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  // Свежий creator_info при каждом открытии (staleTime 0).
  const { data, error, isLoading } = useQuery({ queryKey: ['tiktok-screen', id], queryFn: () => api.get<any>(`/publications/${id}/tiktok`), staleTime: 0, retry: false });
  const video = useMediaUrl(data?.videoKey);
  const image = useMediaUrl(data?.imageKey);
  const photo = Boolean(data?.imageKey);
  const [autoMusic, setAutoMusic] = useState(true);

  const [caption, setCaption] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState('');
  const [allow, setAllow] = useState({ comment: false, duet: false, stitch: false });
  const [disclose, setDisclose] = useState(false);
  const [brandOrganic, setBrandOrganic] = useState(false);
  const [branded, setBranded] = useState(false);
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [at, setAt] = useState('');
  const [done, setDone] = useState<null | { scheduled: boolean; inbox: boolean }>(null);

  const post = useMutation({
    mutationFn: (mode: 'direct' | 'inbox') =>
      api.post<{ ok: boolean; scheduled: boolean }>(`/publications/${id}/tiktok`, {
        mode,
        autoMusic,
        caption: caption ?? data.caption,
        privacyLevel: privacy,
        allowComment: allow.comment,
        allowDuet: allow.duet,
        allowStitch: allow.stitch,
        disclose,
        brandOrganic: disclose && brandOrganic,
        brandedContent: disclose && branded,
        publishAt: mode === 'direct' && when === 'later' && at ? new Date(at).toISOString() : null,
      }),
    onSuccess: (r, mode) => {
      setDone({ scheduled: r.scheduled, inbox: mode === 'inbox' });
      qc.invalidateQueries();
    },
  });

  if (isLoading) return <div className="py-8 text-center text-slate-400">Получаю данные аккаунта из TikTok…</div>;
  if (error || !data) {
    const raw = (error as Error | null)?.message ?? '';
    let msg = raw;
    try {
      msg = JSON.parse(raw).message ?? raw;
    } catch {
      /* текст как есть */
    }
    return <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{msg || 'Не удалось получить данные TikTok'}</div>;
  }

  // Готово — уведомление о времени обработки (обязательно по правилам).
  if (done) {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <div className="rounded-md bg-emerald-50 p-3 text-emerald-800">
          {done.scheduled ? (
            <>✅ Публикация запланирована и уйдёт в TikTok в выбранное время.</>
          ) : (
            <>✅ Отправлено в TikTok.</>
          )}
          <div className="mt-1">
            {done.inbox ? (
              <>Через пару минут придёт уведомление в приложении TikTok: откройте его, выберите музыку и опубликуйте. </>
            ) : (
              <>TikTok обрабатывает публикацию — <b>может пройти несколько минут</b>, прежде чем она появится в профиле. </>
            )}
            Статус обновится в карточке публикации.
          </div>
          <div className="mt-1 text-xs text-emerald-700">It may take a few minutes for your content to process and be visible on your profile.</div>
        </div>
        <button className="btn btn-dark w-full" onClick={onClose}>Готово</button>
      </div>
    );
  }

  const c = data.creator;
  const tooLong = !photo && data.durationS > c.maxVideoPostDurationSec;
  const discloseIncomplete = disclose && !brandOrganic && !branded;
  const brandedPrivate = disclose && branded && privacy === 'SELF_ONLY';
  const canPost = data.licensed && !tooLong && Boolean(privacy) && !discloseIncomplete && !brandedPrivate && (when === 'now' || Boolean(at));
  const label = disclose && branded ? "Paid partnership" : disclose && brandOrganic ? 'Promotional content' : null;

  return (
    <div className="flex flex-col gap-4 text-sm">
      {/* Куда публикуем — ник аккаунта из creator_info */}
      <div className="flex items-center gap-3 rounded-md bg-slate-50 p-3">
        {c.avatarUrl && <img src={c.avatarUrl} alt="" className="h-10 w-10 rounded-full" referrerPolicy="no-referrer" />}
        <div className="min-w-0">
          <div className="text-xs text-slate-500">Публикация в аккаунт TikTok</div>
          <div className="truncate font-semibold">
            {c.nickname} {c.username && <span className="font-normal text-slate-500">@{c.username}</span>}
          </div>
        </div>
      </div>

      {/* Превью */}
      {video && <video src={video} controls playsInline preload="metadata" className="mx-auto aspect-[9/16] max-h-[45vh] rounded bg-black" />}
      {image && <img src={image} alt="" className="mx-auto max-h-[45vh] rounded border border-slate-200" />}
      {tooLong && (
        <div className="rounded-md bg-red-50 p-3 text-red-700">
          Ролик {data.durationS} с — длиннее, чем разрешено этому аккаунту ({c.maxVideoPostDurationSec} с). Сократите клип.
        </div>
      )}
      {!data.licensed && <div className="rounded-md bg-amber-50 p-3 text-amber-800">🔒 Нужна лицензия на источник — публикация заблокирована.</div>}

      {/* Подпись */}
      <label>
        <span className="text-slate-500">Подпись (Title)</span>
        <textarea className="input mt-1 min-h-[96px] py-2" maxLength={2200} value={caption ?? data.caption} onChange={(e) => setCaption(e.target.value)} />
      </label>

      {/* Видимость — вручную, без значения по умолчанию */}
      <label>
        <span className="text-slate-500">Кто может смотреть (Who can view this post)</span>
        <select className="input mt-1" value={privacy} onChange={(e) => setPrivacy(e.target.value)}>
          <option value="" disabled>— выберите —</option>
          {c.privacyLevelOptions.map((p: string) => {
            const blocked = p === 'SELF_ONLY' && disclose && branded;
            return (
              <option key={p} value={p} disabled={blocked} title={blocked ? 'Branded content visibility cannot be set to private.' : undefined}>
                {PRIVACY_LABEL[p] ?? p}{blocked ? ' — недоступно для брендированного контента' : ''}
              </option>
            );
          })}
        </select>
      </label>

      {/* Взаимодействия — выключены по умолчанию; запрещённые в аккаунте — серые */}
      <fieldset>
        <legend className="mb-1 text-slate-500">Разрешить зрителям (Allow users to)</legend>
        {(
          [
            ['comment', 'Комментировать (Comment)', c.commentDisabled],
            ['duet', 'Дуэт (Duet)', c.duetDisabled],
            ['stitch', 'Стежок (Stitch)', c.stitchDisabled],
          ] as const
        ).filter(([k]) => !photo || k === 'comment').map(([k, text, off]) => (
          <label key={k} className={`flex min-h-[40px] items-center gap-3 ${off ? 'text-slate-400' : ''}`}>
            <input
              type="checkbox"
              className="h-5 w-5"
              disabled={off}
              checked={!off && allow[k]}
              onChange={(e) => setAllow({ ...allow, [k]: e.target.checked })}
            />
            {text}
            {off && <span className="text-xs">— отключено в настройках аккаунта</span>}
          </label>
        ))}
      </fieldset>

      {photo && (
        <label className="flex min-h-[40px] items-center gap-3">
          <input type="checkbox" className="h-5 w-5" checked={autoMusic} onChange={(e) => setAutoMusic(e.target.checked)} />
          Добавить рекомендованную музыку TikTok
        </label>
      )}

      {/* Раскрытие рекламного контента */}
      <div className="rounded-md border border-slate-200 p-3">
        <label className="flex min-h-[40px] items-center justify-between gap-3">
          <span>
            <span className="font-medium">Раскрытие рекламы (Disclose video content)</span>
            <span className="block text-xs text-slate-500">Indicate whether this content promotes yourself, a brand, product or service</span>
          </span>
          <input type="checkbox" className="h-5 w-5" checked={disclose} onChange={(e) => setDisclose(e.target.checked)} />
        </label>
        {disclose && (
          <div className="mt-2 flex flex-col gap-1 border-t border-slate-100 pt-2">
            <label className="flex min-h-[40px] items-start gap-3">
              <input type="checkbox" className="mt-0.5 h-5 w-5" checked={brandOrganic} onChange={(e) => setBrandOrganic(e.target.checked)} />
              <span>
                Ваш бренд (Your brand)
                <span className="block text-xs text-slate-500">Продвигаете себя или свой бизнес</span>
              </span>
            </label>
            <label className="flex min-h-[40px] items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5"
                checked={branded}
                onChange={(e) => {
                  setBranded(e.target.checked);
                  if (e.target.checked && privacy === 'SELF_ONLY') setPrivacy('');
                }}
              />
              <span>
                Брендированный контент (Branded content)
                <span className="block text-xs text-slate-500">Продвигаете другой бренд или третье лицо</span>
              </span>
            </label>
            {label && <div className="text-xs text-slate-600">Your photo/video will be labeled as '{label}'</div>}
            {discloseIncomplete && (
              <div className="text-xs text-amber-700">You need to indicate if your content promotes yourself, a third party, or both.</div>
            )}
          </div>
        )}
      </div>

      {/* Когда */}
      <div className="grid grid-cols-2 gap-2">
        <button className={`btn ${when === 'now' ? 'btn-dark' : 'btn-ghost'}`} onClick={() => setWhen('now')}>Сейчас</button>
        <button
          className={`btn ${when === 'later' ? 'btn-dark' : 'btn-ghost'}`}
          onClick={() => {
            setWhen('later');
            if (!at && data.suggestedAt && new Date(data.suggestedAt) > new Date()) setAt(toLocalInput(new Date(data.suggestedAt)));
          }}
        >
          Запланировать
        </button>
      </div>
      {when === 'later' && <input type="datetime-local" className="input" value={at} onChange={(e) => setAt(e.target.value)} />}

      {/* Согласие — дословно по правилам TikTok, перед кнопкой */}
      <p className="text-xs text-slate-600">
        {disclose && branded ? (
          <>
            By posting, you agree to TikTok's{' '}
            <a className="text-blue-600 underline" href={BC_URL} target="_blank" rel="noreferrer">Branded Content Policy</a> and{' '}
            <a className="text-blue-600 underline" href={MUSIC_URL} target="_blank" rel="noreferrer">Music Usage Confirmation</a>.
          </>
        ) : (
          <>
            By posting, you agree to TikTok's{' '}
            <a className="text-blue-600 underline" href={MUSIC_URL} target="_blank" rel="noreferrer">Music Usage Confirmation</a>
          </>
        )}
      </p>

      {post.error && (
        <div className="text-red-600">
          {(() => {
            const raw = (post.error as Error).message;
            try {
              return JSON.parse(raw).message ?? raw;
            } catch {
              return raw;
            }
          })()}
        </div>
      )}
      <button
        className="btn btn-dark w-full"
        disabled={!canPost || post.isPending}
        title={discloseIncomplete ? 'You need to indicate if your content promotes yourself, a third party, or both.' : undefined}
        onClick={() => post.mutate('direct')}
      >
        {post.isPending ? 'Отправляю…' : when === 'now' ? '🎵 Опубликовать (Post)' : '🗓 Запланировать (Schedule)'}
      </button>
      {!privacy && <p className="-mt-2 text-center text-xs text-slate-500">Выберите, кто может смотреть публикацию</p>}
      {data.canInbox && (
        <button className="btn btn-ghost w-full" disabled={post.isPending} onClick={() => post.mutate('inbox')}>
          Отправить во входящие TikTok — музыку выберу сам
        </button>
      )}
    </div>
  );
}
