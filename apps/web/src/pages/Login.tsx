import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('operator@example.com');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/auth/login', { email, password });
      navigate('/dashboard');
    } catch {
      setError('Неверный email или пароль');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center">
      <form onSubmit={submit} className="w-80 rounded-lg border border-slate-200 bg-white p-6 shadow">
        <h1 className="mb-4 text-xl font-bold">Вход в Content Move</h1>
        <input className="mb-2 w-full rounded border px-3 py-2" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email" />
        <input className="mb-2 w-full rounded border px-3 py-2" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="пароль" />
        {error && <div className="mb-2 text-sm text-red-600">{error}</div>}
        <button className="w-full rounded bg-slate-900 py-2 text-white">Войти</button>
      </form>
    </div>
  );
}
