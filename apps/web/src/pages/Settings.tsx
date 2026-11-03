import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export default function Settings() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<any>('/settings') });
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (data) setText(JSON.stringify(data, null, 2));
  }, [data]);

  const save = useMutation({
    mutationFn: () => api.put('/settings', JSON.parse(text)),
    onSuccess: () => { setError(''); qc.invalidateQueries(); },
    onError: (e: Error) => setError(e.message),
  });

  return (
    <div>
      <h1 className="mb-2 text-2xl font-bold">Настройки</h1>
      <p className="mb-4 text-sm text-slate-500">
        Изменения применяются без рестарта (воркеры читают из Redis-кэша). Блокировка обработки без
        подтверждённых прав — всегда включена и не отключается.
      </p>
      <textarea
        className="h-[32rem] w-full rounded border p-3 font-mono text-xs"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && <div className="mt-2 text-sm text-red-600">{error}</div>}
      <button className="mt-3 rounded bg-slate-900 px-4 py-2 text-white" onClick={() => { try { JSON.parse(text); save.mutate(); } catch { setError('Невалидный JSON'); } }}>
        Сохранить
      </button>
    </div>
  );
}
