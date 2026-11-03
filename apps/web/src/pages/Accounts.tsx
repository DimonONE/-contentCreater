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
      <h1 className="mb-4 text-2xl font-bold">Аккаунты</h1>
      <div className="mb-4 flex gap-2">
        {['youtube', 'tiktok'].flatMap((p) => ['ru', 'en'].map((l) => (
          <button key={`${p}-${l}`} className="rounded bg-slate-900 px-3 py-2 text-sm text-white" onClick={() => connect(p, l)}>
            + Подключить {p.toUpperCase()} ({l})
          </button>
        )))}
      </div>
      <table className="w-full text-sm">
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
