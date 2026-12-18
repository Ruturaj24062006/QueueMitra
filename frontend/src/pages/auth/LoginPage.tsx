import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Lock,
  Mail,
  ShieldCheck,
  Snowflake,
  Sparkles,
  User,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { UserRole } from '../../types/auth';

function getRoleHomePath(role: UserRole): string {
  if (role === 'ADMIN') return '/admin';
  if (role === 'OFFICER') return '/officer';
  return '/citizen';
}

const AUTHORITY_TABS: ReadonlyArray<{
  role: UserRole;
  label: string;
  placeholder: string;
  icon: typeof User;
}> = [
  { role: 'CITIZEN', label: 'Citizen', placeholder: 'citizen@example.com', icon: User },
  { role: 'OFFICER', label: 'Officer', placeholder: 'officer@example.com', icon: UserCheck },
  { role: 'ADMIN', label: 'Admin', placeholder: 'admin@example.com', icon: ShieldCheck },
];

export function LoginPage() {
  const { login, loginDemo } = useAuth();
  const navigate = useNavigate();

  const [authority, setAuthority] = useState<UserRole>('CITIZEN');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [showGooglePanel, setShowGooglePanel] = useState(false);
  const [gmailInput, setGmailInput] = useState('');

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

  function handleGmailDemoSubmit(e: FormEvent) {
    e.preventDefault();
    if (!gmailInput.trim().toLowerCase().endsWith('@gmail.com')) {
      setError('Please enter a valid @gmail.com address.');
      return;
    }
    const profile = loginDemo(authority);
    navigate(getRoleHomePath(profile.role), { replace: true });
  }

  const activeTab = AUTHORITY_TABS.find((t) => t.role === authority) ?? AUTHORITY_TABS[0];

  return (
    <main className="min-h-screen bg-[#f8faf9] text-slate-900 flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900">Sign in to QueueMitra</h1>
                <p className="text-xs text-slate-500">Select your authority portal below</p>
              </div>
            </div>
            <Link to="/" className="text-xs font-medium text-teal-700 hover:underline">
              Home
            </Link>
          </div>

          {/* 3 Authority Tabs (Citizen selected by default) */}
          <div role="tablist" aria-label="Select authority role" className="grid grid-cols-3 gap-2 rounded-xl bg-slate-100 p-1">
            {AUTHORITY_TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = authority === tab.role;
              return (
                <button
                  key={tab.role}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setAuthority(tab.role);
                    setError(null);
                  }}
                  className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    selected
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="login-email">
                {activeTab.label} Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                placeholder={activeTab.placeholder}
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

          {/* Divider */}
          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-200" />
            <span className="mx-3 shrink text-xs text-slate-400">or</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          {/* Google / Gmail Sign-In Option */}
          <button
            type="button"
            onClick={() => {
              const cognitoDomain = import.meta.env.VITE_COGNITO_DOMAIN as string | undefined;
              const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined;
              const googleEnabled = import.meta.env.VITE_GOOGLE_IDP_ENABLED === 'true';
              if (googleEnabled && cognitoDomain && clientId) {
                const redirectUri = encodeURIComponent(`${window.location.origin}/login`);
                window.location.href = `${cognitoDomain.replace(/\/$/, '')}/oauth2/authorize?identity_provider=Google&redirect_uri=${redirectUri}&response_type=CODE&client_id=${clientId}&scope=email+openid+profile`;
                return;
              }
              setShowGooglePanel((v) => !v);
              setError(null);
            }}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition"
          >
            <Mail className="h-4 w-4 text-rose-600" />
            Continue with Google (Gmail ID)
          </button>

          {showGooglePanel && (
            <form
              onSubmit={handleGmailDemoSubmit}
              className="rounded-xl border border-slate-200 bg-[#f8faf9] p-3.5 space-y-2.5 text-xs"
            >
              <p className="text-slate-600">
                Federated Google OAuth requires AWS Cognito Google IdP in deployed AWS. Enter a
                Gmail ID below to continue in <strong>Local Demo Mode ({activeTab.label})</strong>:
              </p>
              <div className="flex gap-2">
                <input
                  type="email"
                  required
                  value={gmailInput}
                  onChange={(e) => setGmailInput(e.target.value)}
                  placeholder="yourname@gmail.com"
                  className="min-h-[40px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                />
                <button
                  type="submit"
                  className="min-h-[40px] rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800"
                >
                  Continue
                </button>
              </div>
            </form>
          )}

          <p className="text-center text-sm text-slate-600">
            New user?{' '}
            <Link to="/register" className="font-semibold text-teal-700 hover:underline">
              Register / New Sign Up
            </Link>
          </p>
        </div>

        {/* Controlled Local Demo Mode */}
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-amber-900">
            <Sparkles className="h-4 w-4 text-amber-600" />
            <span>Quick Demo Access ({activeTab.label})</span>
          </div>
          <p className="text-xs text-amber-800 flex items-start gap-1.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <span>
              Offline sample data only (not real AWS Cognito authentication).
            </span>
          </p>
          <div className="grid grid-cols-3 gap-2">
            {(['CITIZEN', 'OFFICER', 'ADMIN'] as const).map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => handleDemoLogin(role)}
                className={`min-h-[44px] rounded-xl border px-2 py-2 text-xs font-semibold transition ${
                  authority === role
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                }`}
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
