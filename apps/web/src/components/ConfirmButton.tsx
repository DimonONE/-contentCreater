import { useEffect, useState, type ReactNode } from 'react';

/**
 * Опасное действие в два нажатия: первое — «Точно?», второе (в течение 4 с) — выполнить.
 * Замена window.confirm (ТЗ 10.1: никаких системных диалогов).
 */
export function ConfirmButton({
  onConfirm,
  children,
  confirmText = 'Точно удалить?',
  className = 'btn-sm btn-ghost text-red-600',
  disabled,
}: {
  onConfirm: () => void;
  children: ReactNode;
  confirmText?: string;
  className?: string;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="button"
      disabled={disabled}
      className={`${className} ${armed ? '!bg-red-600 !text-white' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? confirmText : children}
    </button>
  );
}

/** «5 мин назад», «вчера 18:04», «12.10 14:30» — коротко для списков. */
export function fmtWhen(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'только что';
  if (diff < 3600) return `${Math.floor(diff / 60)} мин назад`;
  if (diff < 6 * 3600) return `${Math.floor(diff / 3600)} ч назад`;
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return `сегодня ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `вчера ${time}`;
  return `${d.toLocaleDateString([], { day: '2-digit', month: '2-digit' })} ${time}`;
}
