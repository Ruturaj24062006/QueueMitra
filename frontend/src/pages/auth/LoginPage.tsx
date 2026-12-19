import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Lock,
  Mail,
  ShieldCheck,
  Snowflake,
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
  const { login } = useAuth();
  const navigate = useNavigate();

  const [authority, setAuthority] = useState<UserRole>('CITIZEN');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setGoogleNotice(null);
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

  function handleGoogleLogin() {
    setError(null);
    const cognitoDomain = import.meta.env.VITE_COGNITO_DOMAIN as string | undefined;
    const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined;
    const googleEnabled = import.meta.env.VITE_GOOGLE_IDP_ENABLED === 'true';

    if (googleEnabled && cognitoDomain && clientId) {
      const redirectUri = encodeURIComponent(`${window.location.origin}/login`);
      window.location.href = `${cognitoDomain.replace(/\/$/, '')}/oauth2/authorize?identity_provider=Google&prompt=select_account&redirect_uri=${redirectUri}&response_type=CODE&client_id=${clientId}&scope=email+openid+profile`;
      return;
    }

    setGoogleNotice(
      'Google OAuth account picker is not enabled on this Cognito User Pool yet. Sign in above with your Gmail address and password, or register a new account below.'
    );
  }

  const activeTab = AUTHORITY_TABS.find((t) => t.role === authority) ?? AUTHORITY_TABS[0];

  return (
    <main className="min-h-screen bg-[#f8faf9] text-slate-900 flex items-center justify-center p-4 sm:p-6 lg:px-10">
      <div className="w-full max-w-md lg:max-w-5xl lg:grid lg:grid-cols-12 lg:items-center lg:gap-12">
        {/* Desktop-only left overview panel (hidden on mobile so mobile layout stays unchanged) */}
        <section className="hidden lg:flex lg:col-span-6 flex-col justify-center space-y-6 pr-2">
          <Link to="/" className="inline-flex items-center gap-3 w-fit">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
              <Snowflake className="h-6 w-6" />
            </div>
            <div>
              <span className="block text-xl font-bold tracking-tight text-slate-900">
                QueueMitra
              </span>
              <span className="block text-xs font-medium text-teal-700">
                Smarter Winter Waiting
              </span>
            </div>
          </Link>

          <div className="space-y-3">
            <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 leading-tight">
              Real-time public service queues, built for winter conditions.
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Sign in with your verified QueueMitra account to book live tokens, manage facility
              counters, or oversee platform approvals backed by AWS Cognito and PostgreSQL.
            </p>
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-700 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-slate-900">Citizen Portal</p>
                <p className="text-xs text-slate-600">
                  Discover approved facilities, book digital tokens, scan QR codes, and get live
                  winter-aware leave-by windows.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-700 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-slate-900">Officer Portal</p>
                <p className="text-xs text-slate-600">
                  Open daily queues, call next tokens, handle walk-ins, and recalculate live ETAs.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-700 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-slate-900">Admin Oversight</p>
                <p className="text-xs text-slate-600">
                  Approve facilities and officers, monitor live queues, and review audit logs.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Sign-in card */}
        <div className="lg:col-span-6 space-y-4">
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
            <div
              role="tablist"
              aria-label="Select authority role"
              className="grid grid-cols-3 gap-2 rounded-xl bg-slate-100 p-1"
            >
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
                  <label
                    className="block text-sm font-medium text-slate-700"
                    htmlFor="login-password"
                  >
                    Password
                  </label>
                  <Link
                    to="/forgot-password"
                    className="text-xs font-medium text-teal-700 hover:underline"
                  >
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
              onClick={handleGoogleLogin}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition"
            >
              <Mail className="h-4 w-4 text-rose-600" />
              Continue with Google (Gmail ID)
            </button>

            {googleNotice && (
              <div
                role="status"
                className="rounded-xl border border-slate-200 bg-[#f8faf9] p-3 text-xs text-slate-700"
              >
                {googleNotice}
              </div>
            )}

            <p className="text-center text-sm text-slate-600">
              New user?{' '}
              <Link to="/register" className="font-semibold text-teal-700 hover:underline">
                Register / New Sign Up
              </Link>
            </p>
          </div>

          <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500 lg:hidden">
            <Snowflake className="h-3.5 w-3.5 text-teal-700" />
            QueueMitra — Smarter Winter Waiting
          </p>
        </div>
      </div>
    </main>
  );
}
