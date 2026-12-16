import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';

const NAV = [
  { to: '/dashboard', label: 'Дашборд', icon: '📊' },
  { to: '/memes', label: 'Мемы', icon: '😹' },
  { to: '/pipeline', label: 'Пайплайн', icon: '🧩' },
  { to: '/sources', label: 'Источники', icon: '🎞️' },
  { to: '/clips', label: 'Клипы', icon: '▶️' },
  { to: '/publications', label: 'Публикации', icon: '🚀' },
  { to: '/calendar', label: 'Календарь', icon: '📅' },
  { to: '/errors', label: 'Ошибки и очереди', icon: '⚠️' },
  { to: '/accounts', label: 'Аккаунты', icon: '👤' },
  { to: '/rules', label: 'Правила поиска', icon: '🔎' },
  { to: '/channels', label: 'Разрешённые каналы', icon: '✅' },
  { to: '/music', label: 'Музыка', icon: '🎵' },
  { to: '/settings', label: 'Настройки', icon: '⚙️' },
];

// Частые экраны — в нижней панели вкладок на телефоне (ТЗ 10.1).
const TABS = ['/memes', '/clips', '/publications', '/calendar'];

const navItemClass = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-[44px] items-center gap-3 rounded-md px-3 text-sm sm:min-h-[36px] ${
    isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
  }`;

function NavList({ onLogout }: { onLogout: () => void }) {
  return (
    <>
      <nav className="flex flex-col gap-1">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} className={navItemClass}>
            <span aria-hidden className="w-5 text-center">{n.icon}</span>
            {n.label}
          </NavLink>
        ))}
      </nav>
      <button onClick={onLogout} className="mt-6 min-h-[44px] px-3 text-left text-sm text-slate-500 hover:text-slate-900 sm:min-h-0">
        Выйти
      </button>
    </>
  );
}

export function Layout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  const logout = async () => {
    await api.post('/auth/logout');
    navigate('/login');
  };

  // Закрываем меню при переходе; блокируем прокрутку фона, пока оно открыто.
  useEffect(() => setMenuOpen(false), [location.pathname]);
  useEffect(() => {
    document.body.style.overflow = menuOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [menuOpen]);

  const current = NAV.find((n) => location.pathname.startsWith(n.to));

  return (
    <div className="min-h-screen lg:flex">
      {/* Десктоп: постоянное боковое меню */}
      <aside className="hidden w-56 shrink-0 border-r border-slate-200 bg-white p-4 lg:block">
        <div className="sticky top-4">
          <div className="mb-6 text-lg font-bold">🎬 Content Move</div>
          <NavList onLogout={logout} />
        </div>
      </aside>

      {/* Телефон/планшет: верхняя панель */}
      <header
        className="sticky top-0 z-30 flex items-center gap-2 border-b border-slate-200 bg-white/95 px-2 backdrop-blur lg:hidden"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <button
          className="flex h-11 w-11 items-center justify-center rounded-md text-xl hover:bg-slate-100"
          aria-label="Открыть меню"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)}
        >
          ☰
        </button>
        <div className="truncate py-3 font-semibold">{current?.label ?? 'Content Move'}</div>
      </header>

      {/* Выезжающее меню */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMenuOpen(false)} />
          <div
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-white p-4 shadow-xl"
            style={{ paddingTop: 'calc(env(safe-area-inset-top) + 1rem)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="text-lg font-bold">🎬 Content Move</div>
              <button className="flex h-11 w-11 items-center justify-center rounded-md text-xl hover:bg-slate-100" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)}>
                ✕
              </button>
            </div>
            <NavList onLogout={logout} />
          </div>
        </div>
      )}

      <main className="main-pad min-w-0 flex-1 p-3 sm:p-6">
        <Outlet />
      </main>

      {/* Телефон/планшет: нижние вкладки */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-slate-200 bg-white lg:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {NAV.filter((n) => TABS.includes(n.to)).map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            className={({ isActive }) =>
              `flex h-[var(--tabbar-h)] flex-col items-center justify-center text-[11px] ${isActive ? 'font-semibold text-slate-900' : 'text-slate-500'}`
            }
          >
            <span aria-hidden className="text-lg leading-none">{n.icon}</span>
            {n.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
