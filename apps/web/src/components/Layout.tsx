import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';

const NAV = [
  { to: '/dashboard', label: 'Дашборд' },
  { to: '/pipeline', label: 'Пайплайн' },
  { to: '/sources', label: 'Источники' },
  { to: '/clips', label: 'Клипы' },
  { to: '/calendar', label: 'Календарь' },
  { to: '/errors', label: 'Ошибки и очереди' },
  { to: '/accounts', label: 'Аккаунты' },
  { to: '/rules', label: 'Правила поиска' },
  { to: '/settings', label: 'Настройки' },
];

export function Layout() {
  const navigate = useNavigate();
  const logout = async () => {
    await api.post('/auth/logout');
    navigate('/login');
  };
  return (
    <div className="flex min-h-screen">
      <aside className="w-56 shrink-0 border-r border-slate-200 bg-white p-4">
        <div className="mb-6 text-lg font-bold">🎬 Content Move</div>
        <nav className="flex flex-col gap-1">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                `rounded px-3 py-2 text-sm ${isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <button onClick={logout} className="mt-6 text-sm text-slate-500 hover:text-slate-900">
          Выйти
        </button>
      </aside>
      <main className="flex-1 overflow-auto p-6">
        <Outlet />
      </main>
    </div>
  );
}
