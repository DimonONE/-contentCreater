import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export default function Accounts() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<any[]>('/accounts') });

  const connect = async (platform: string, language: string) => {
    const { url } = await api.get<{ url: string }>(`/accounts/${platform}/connect?language=${language}`);
    window.location.href = url;
  };
  const disconnect = useMutation({ mutationFn: (id: string) => api.del(`/accounts/${id}`), onSuccess: () => qc.invalidateQueries() });

  return (
    <div>
      <h1 className="page-title">Аккаунты</h1>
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
