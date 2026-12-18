import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Lock, Snowflake, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { UserRole } from '../../types/auth';

function getRoleHomePath(role: UserRole): string {
  if (role === 'ADMIN') return '/admin';
  if (role === 'OFFICER') return '/officer';
  return '/citizen';
}

export function LoginPage() {
  const { login, loginDemo } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const profile = await login({ email, password });
      navigate(getRoleHomePath(profile.role), { replace: true });
    } catch (err: unknown) {
      const message =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          'string'
          ? (err as { response: { data: { message: string } } }).response.data.message
          : 'Login failed. Please check your credentials.';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }

  function handleDemoLogin(role: UserRole) {
    const profile = loginDemo(role);
    navigate(getRoleHomePath(profile.role), { replace: true });
  }

  return (
    <main className="min-h-screen bg-[#f8faf9] text-slate-900 flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900">Sign in to QueueMitra</h1>
                <p className="text-xs text-slate-500">Use your registered email and password</p>
              </div>
            </div>
            <Link to="/" className="text-xs font-medium text-teal-700 hover:underline">
              Home
            </Link>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="login-email">
                Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                placeholder="citizen@example.com"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="block text-sm font-medium text-slate-700" htmlFor="login-password">
                  Password
                </label>
                <Link to="/forgot-password" className="text-xs font-medium text-teal-700 hover:underline">
                  Forgot password?
                </Link>
              </div>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-600">
            Need an account?{' '}
            <Link to="/register" className="font-semibold text-teal-700 hover:underline">
              Register
            </Link>
          </p>
        </div>

        {/* Controlled Local Demo Mode */}
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-amber-900">
            <Sparkles className="h-4 w-4 text-amber-600" />
            <span>Development / Hackathon Demo Mode</span>
          </div>
          <p className="text-xs text-amber-800 flex items-start gap-1.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <span>
              Offline sample data only (not real AWS Cognito authentication). Use these buttons to
              preview each portal without a running backend.
            </span>
          </p>
          <div className="grid grid-cols-3 gap-2">
            {(['CITIZEN', 'OFFICER', 'ADMIN'] as const).map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => handleDemoLogin(role)}
                className="min-h-[44px] rounded-xl border border-amber-300 bg-white px-2 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition"
              >
                Demo {role}
              </button>
            ))}
          </div>
        </div>

        <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500">
          <Snowflake className="h-3.5 w-3.5 text-teal-700" />
          QueueMitra — Smarter Winter Waiting
        </p>
      </div>
    </main>
  );
}
