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
      <h1 className="page-title !mb-2">Настройки</h1>
      <p className="mb-4 text-sm text-slate-500">
        Изменения применяются без рестарта (воркеры читают из Redis-кэша). Блокировка обработки без
        подтверждённых прав — всегда включена и не отключается.
      </p>
      <textarea
        className="h-[60vh] w-full rounded border border-slate-300 p-3 font-mono text-xs sm:h-[32rem]"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && <div className="mt-2 text-sm text-red-600">{error}</div>}
      {/* Кнопка всегда под рукой: на телефоне закреплена над нижней навигацией (ТЗ 10.1). */}
      <div
        className="sticky z-10 -mx-3 mt-3 bg-slate-50/95 px-3 py-2 sm:static sm:mx-0 sm:bg-transparent sm:p-0"
        style={{ bottom: 'calc(var(--tabbar-h) + env(safe-area-inset-bottom))' }}
      >
      <button className="btn btn-dark w-full sm:w-auto" onClick={() => { try { JSON.parse(text); save.mutate(); } catch { setError('Невалидный JSON'); } }}>
        Сохранить
      </button>
      </div>
    </div>
  );
}
