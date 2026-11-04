import { useEffect, type ReactNode } from 'react';

/**
 * Лист действий: снизу экрана на телефоне, модальное окно по центру на десктопе.
 * Заменяет window.prompt/confirm (ТЗ 10.1).
 */
export function Sheet({ open, title, onClose, children, wide }: { open: boolean; title?: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div
        className={`relative max-h-[90vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 sm:hidden" aria-hidden />
        {title && <div className="mb-3 pr-10 font-semibold">{title}</div>}
        <button className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-md text-lg text-slate-500 hover:bg-slate-100" aria-label="Закрыть" onClick={onClose}>
          ✕
        </button>
        {children}
      </div>
    </div>
  );
}
