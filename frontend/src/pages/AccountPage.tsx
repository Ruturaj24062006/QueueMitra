import { useNavigate } from 'react-router-dom';
import { LogOut, User } from 'lucide-react';
import { NotificationBell } from '../components/notifications/NotificationBell';
import { useAuth } from '../context/AuthContext';

export function AccountPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  if (!user) return null;

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <User className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-white">{user.fullName}</h1>
              <p className="text-xs text-slate-400">{user.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <NotificationBell />
            <span className="rounded-full bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-300">
              {user.role}
            </span>
          </div>
        </div>

        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-400">Phone</dt>
            <dd className="text-slate-200">{user.phone ?? 'Not provided'}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">Account Status</dt>
            <dd className="text-emerald-400">{user.isActive ? 'Active' : 'Inactive'}</dd>
          </div>
        </dl>

        <button
          onClick={handleLogout}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </div>
    </main>
  );
}
