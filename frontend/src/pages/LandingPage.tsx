import { Link } from 'react-router-dom';
import { Snowflake } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function LandingPage() {
  const { isAuthenticated, user } = useAuth();

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-xl w-full rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center shadow-xl">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
          <Snowflake className="h-6 w-6" />
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-white">QueueMitra</h1>
        <p className="mt-3 text-sm text-slate-300">
          Winter-Aware Public Service Queue Management Platform
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/facilities"
            className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-5 py-2.5 text-sm font-medium text-sky-300 hover:bg-sky-500/20 transition"
          >
            Discover Facilities
          </Link>
          {isAuthenticated && user ? (
            <Link
              to="/account"
              className="rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-medium text-slate-950 hover:bg-sky-400 transition"
            >
              My Account ({user.role})
            </Link>
          ) : (
            <>
              <Link
                to="/login"
                className="rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-medium text-slate-950 hover:bg-sky-400 transition"
              >
                Sign In
              </Link>
              <Link
                to="/register"
                className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition"
              >
                Register
              </Link>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
