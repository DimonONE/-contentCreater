import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { PLATFORM_ICON, PLATFORM_LABEL } from '../lib/publications.js';

interface PlatformInfo {
  platform: string;
  mode: 'mock' | 'real';
  keys: boolean;
  https: boolean;
  publicUrl: string;
  redirectUri: string;
}

/** Что сейчас с платформой и что сделать оператору — по шагам. */
function PlatformGuide({ p }: { p: PlatformInfo }) {
  const name = PLATFORM_LABEL[p.platform];
  if (p.mode === 'mock') {
    return (
      <div className="card text-sm">
        <div className="mb-1 font-semibold">{PLATFORM_ICON[p.platform]} {name} — тестовый режим</div>
        <p className="text-slate-600">
          Публикации в {name} не уходят: кнопка подключения создаёт тестовый аккаунт, «публикация» только имитируется.
          {p.platform === 'YOUTUBE' ? ' YouTube подключим позже.' : ' Чтобы включить настоящий режим, нужны ключи приложения.'}
        </p>
      </div>
    );
  }
  const ready = p.keys && p.https;
  return (
    <div className="card text-sm">
      <div className="mb-2 font-semibold">
        {PLATFORM_ICON[p.platform]} {name} — {ready ? 'готов к подключению аккаунтов' : 'нужна настройка'}
      </div>
      {!p.keys && <p className="mb-2 text-red-600">Не заданы ключи приложения (Client key / Client secret).</p>}
      {!p.https && <p className="mb-2 text-red-600">Панель открыта не по https — {name} не примет вход. Откройте панель по адресу туннеля.</p>}
      <ol className="list-decimal space-y-1 pl-5 text-slate-700">
        <li>
          Откройте панель по адресу <b className="break-all">{p.publicUrl}</b> (на этом устройстве вы уже здесь, если адрес совпадает).
        </li>
        <li>Нажмите кнопку «+ Подключить {name}» нужного языка ниже.</li>
        <li>
          Откроется {name}: войдите в аккаунт, <b>добавленный в Sandbox → Target users</b> вашего приложения, и нажмите «Authorize».
        </li>
        <li>Вас вернёт сюда — аккаунт появится в списке со статусом ACTIVE.</li>
      </ol>
      <p className="mt-2 text-xs text-slate-500">
        До аудита приложения TikTok публикует только <b>приватно</b> (пост виден лишь владельцу). Redirect URI в настройках приложения:{' '}
        <span className="break-all font-mono">{p.redirectUri}</span>
      </p>
    </div>
  );
}

const BROWSER_STATUS: Record<string, [string, string]> = {
  authorized: ['вход выполнен', 'text-emerald-600'],
  not_authorized: ['нужен вход', 'text-amber-700'],
  authorizing: ['ждёт вашего входа…', 'text-blue-700'],
  publishing: ['публикует ролик…', 'text-blue-700'],
  error: ['ошибка', 'text-red-600'],
  unavailable: ['сервис недоступен', 'text-red-600'],
};

/** Сессия Chrome для публикации через браузер: статус и ручной вход. */
function BrowserSession({ id }: { id: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['accounts', id, 'browser'],
    queryFn: () => api.get<{ configured: boolean; status?: string; error?: string | null }>(`/accounts/${id}/browser`),
    refetchInterval: (q) => (['authorizing', 'publishing'].includes(q.state.data?.status ?? '') ? 3000 : 30_000),
  });
  const login = useMutation({
    mutationFn: () => api.post(`/accounts/${id}/browser/authorize`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['accounts', id, 'browser'] }),
  });
  if (!data?.configured) return null;
  const [label, color] = BROWSER_STATUS[data.status ?? ''] ?? [data.status, ''];
  const busy = ['authorizing', 'publishing', 'unavailable'].includes(data.status ?? '');
  let loginError = (login.error as Error | null)?.message;
  try {
    loginError = loginError && JSON.parse(loginError).message;
  } catch {
    /* текст как есть */
  }
  return (
    <div className="mt-2 border-t border-slate-100 pt-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span>Chrome: <span className={color}>{label}</span></span>
        <button className="btn-sm btn-ghost" disabled={busy || login.isPending} onClick={() => login.mutate()}>
          {data.status === 'authorized' ? 'Проверить вход' : 'Войти через Chrome'}
        </button>
      </div>
      {data.status === 'authorizing' && (
        <p className="mt-1 text-slate-600">
          Откройте SSH-туннель к серверу и <span className="font-mono">http://localhost:7900</span>, затем войдите в TikTok в окне Chrome. Статус обновится сам.
        </p>
      )}
      {(loginError || data.error) && <p className="mt-1 break-words text-red-600">{loginError || data.error}</p>}
    </div>
  );
}

export default function Accounts() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<any[]>('/accounts') });
  const { data: platforms } = useQuery({ queryKey: ['accounts', 'platforms'], queryFn: () => api.get<PlatformInfo[]>('/accounts/platforms') });

  // Результат OAuth: колбэк возвращает сюда ?connected=… или ?error=…
  const [params, setParams] = useSearchParams();
  const [connectError, setConnectError] = useState('');
  const notice = params.get('connected')
    ? { ok: true, text: `Подключено: ${params.get('name') ?? params.get('connected')}` }
    : params.get('error')
      ? { ok: false, text: params.get('error')! }
      : connectError
        ? { ok: false, text: connectError }
        : null;

  const connect = async (platform: string, language: string) => {
    setConnectError('');
    try {
      const { url } = await api.get<{ url: string }>(`/accounts/${platform}/connect?language=${language}`);
      window.location.href = url;
    } catch (e) {
      const raw = (e as Error).message;
      try {
        setConnectError(JSON.parse(raw).message ?? raw);
      } catch {
        setConnectError(raw);
      }
    }
  };
  const disconnect = useMutation({ mutationFn: (id: string) => api.del(`/accounts/${id}`), onSuccess: () => qc.invalidateQueries() });

  const accounts = (data ?? []).filter((a) => a.status !== 'REVOKED');
  const revoked = (data ?? []).filter((a) => a.status === 'REVOKED');

  return (
    <div>
      <h1 className="page-title">Аккаунты</h1>
      {notice && (
        <div className={`mb-4 flex items-start justify-between gap-2 rounded-md p-3 text-sm ${notice.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          <span className="break-words">{notice.text}</span>
          <button className="shrink-0 text-lg leading-none" aria-label="Скрыть" onClick={() => { setParams({}); setConnectError(''); }}>✕</button>
        </div>
      )}

      <div className="mb-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
        {(platforms ?? []).map((p) => <PlatformGuide key={p.platform} p={p} />)}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {['tiktok', 'youtube'].flatMap((p) =>
          ['ru', 'en'].map((l) => (
            <button key={`${p}-${l}`} className="btn btn-dark" onClick={() => connect(p, l)}>
              + Подключить {PLATFORM_LABEL[p.toUpperCase()]} ({l})
            </button>
          )),
        )}
      </div>

      <div className="flex flex-col gap-2">
        {accounts.map((a) => (
          <div key={a.id} className="card flex items-center gap-3">
            <span className="text-xl" aria-hidden>{PLATFORM_ICON[a.platform]}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {a.displayName}
                {a.handle && <span className="font-normal text-slate-500"> @{a.handle}</span>}
                {a.mock && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-500">тестовый</span>}
              </div>
              <div className="text-xs text-slate-500">
                {PLATFORM_LABEL[a.platform]} · {a.language.toUpperCase()} · {a.timezone}
              </div>
              <div className="mt-0.5 text-xs">
                <span className={a.status === 'ACTIVE' ? 'text-emerald-600' : 'text-red-600'}>
                  {a.status === 'ACTIVE' ? 'активен' : a.status === 'EXPIRED' ? 'доступ истёк — переподключите' : a.status}
                </span>
                {' · '}
                {a.auditMode === 'PRIVATE_ONLY' ? '🔒 только приватные посты' : '🌐 публичные посты'}
              </div>
              {a.platform === 'TIKTOK' && !a.mock && a.status === 'ACTIVE' && <BrowserSession id={a.id} />}
            </div>
            <button className="btn-sm btn-ghost text-red-600" onClick={() => disconnect.mutate(a.id)}>Отключить</button>
          </div>
        ))}
        {data && accounts.length === 0 && <div className="text-slate-400">Аккаунтов нет — подключите выше</div>}
      </div>
      {revoked.length > 0 && <p className="mt-3 text-xs text-slate-400">Отключённых аккаунтов: {revoked.length}</p>}
    </div>
  );
}
