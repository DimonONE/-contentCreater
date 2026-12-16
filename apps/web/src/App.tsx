import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.js';
import { useRealtime } from './lib/socket.js';
import Login from './pages/Login.js';
import Dashboard from './pages/Dashboard.js';
import Pipeline from './pages/Pipeline.js';
import Sources from './pages/Sources.js';
import SourceDetail from './pages/SourceDetail.js';
import Clips from './pages/Clips.js';
import Calendar from './pages/Calendar.js';
import Errors from './pages/Errors.js';
import Accounts from './pages/Accounts.js';
import Rules from './pages/Rules.js';
import Settings from './pages/Settings.js';
import Channels from './pages/Channels.js';
import Memes from './pages/Memes.js';
import Music from './pages/Music.js';
import Publications from './pages/Publications.js';

export default function App() {
  useRealtime();
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Layout />}>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/pipeline" element={<Pipeline />} />
        <Route path="/sources" element={<Sources />} />
        <Route path="/sources/:id" element={<SourceDetail />} />
        <Route path="/clips" element={<Clips />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/errors" element={<Errors />} />
        <Route path="/accounts" element={<Accounts />} />
        <Route path="/rules" element={<Rules />} />
        <Route path="/channels" element={<Channels />} />
        <Route path="/memes" element={<Memes />} />
        <Route path="/music" element={<Music />} />
        <Route path="/publications" element={<Publications />} />
        <Route path="/settings" element={<Settings />} />
      </Route>
    </Routes>
  );
}
