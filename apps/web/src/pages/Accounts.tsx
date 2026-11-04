import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export default function Accounts() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<any[]>('/accounts') });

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

  return (
    <div>
      <h1 className="page-title">Аккаунты</h1>
      {notice && (
        <div className={`mb-4 flex items-start justify-between gap-2 rounded-md p-3 text-sm ${notice.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          <span className="break-words">{notice.text}</span>
          <button className="shrink-0 text-lg leading-none" aria-label="Скрыть" onClick={() => { setParams({}); setConnectError(''); }}>✕</button>
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {['youtube', 'tiktok'].flatMap((p) => ['ru', 'en'].map((l) => (
          <button key={`${p}-${l}`} className="btn btn-dark" onClick={() => connect(p, l)}>
            + Подключить {p.toUpperCase()} ({l})
          </button>
        )))}
      </div>
      {/* Телефон: карточки */}
      <div className="flex flex-col gap-2 md:hidden">
        {(data ?? []).map((a) => (
          <div key={a.id} className="card flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{a.displayName}</div>
              <div className="text-xs text-slate-500">
                {a.platform} · {a.language} · {a.timezone}
              </div>
              <div className="mt-1 text-xs">
                <span className={a.status === 'ACTIVE' ? 'text-emerald-600' : 'text-red-600'}>{a.status}</span>
                {' · '}
                {a.auditMode === 'PRIVATE_ONLY' ? '🔒 только private' : '🌐 public'}
              </div>
            </div>
            <button className="btn-sm btn-ghost text-red-600" onClick={() => disconnect.mutate(a.id)}>Отключить</button>
          </div>
        ))}
      </div>
      <table className="hidden w-full text-sm md:table">
        <thead><tr className="border-b text-left text-slate-500"><th className="p-2">Платформа</th><th className="p-2">Язык</th><th className="p-2">Имя</th><th className="p-2">Статус</th><th className="p-2">Режим</th><th className="p-2">TZ</th><th className="p-2"></th></tr></thead>
        <tbody>
          {(data ?? []).map((a) => (
            <tr key={a.id} className="border-b">
              <td className="p-2">{a.platform}</td>
              <td className="p-2">{a.language}</td>
              <td className="p-2">{a.displayName}</td>
              <td className="p-2"><span className={a.status === 'ACTIVE' ? 'text-emerald-600' : 'text-red-600'}>{a.status}</span></td>
              <td className="p-2">{a.auditMode === 'PRIVATE_ONLY' ? '🔒 только private' : '🌐 public'}</td>
              <td className="p-2">{a.timezone}</td>
              <td className="p-2"><button className="text-red-600" onClick={() => disconnect.mutate(a.id)}>Отключить</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
