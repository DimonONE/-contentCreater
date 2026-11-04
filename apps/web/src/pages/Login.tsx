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
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow">
        <h1 className="mb-4 text-xl font-bold">Вход в Content Move</h1>
        <input className="input mb-2" type="email" autoComplete="username" inputMode="email" autoCapitalize="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email" />
        <input className="input mb-2" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="пароль" />
        {error && <div className="mb-2 text-sm text-red-600">{error}</div>}
        <button className="btn btn-dark w-full">Войти</button>
      </form>
    </div>
  );
}
