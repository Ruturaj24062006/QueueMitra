import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface BackendValidationDetail {
  field?: unknown;
  message?: unknown;
}

interface BackendErrorResponse {
  message?: unknown;
  error?: {
    code?: unknown;
    details?: unknown;
  };
}

export function normalizePhoneInput(raw: string): string {
  return raw.replace(/[\s-]+/g, '').trim();
}

export function extractRegistrationError(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'response' in err) {
    const data = (err as { response?: { data?: BackendErrorResponse } }).response?.data;
    const rawDetails = data?.error?.details;
    if (Array.isArray(rawDetails) && rawDetails.length > 0) {
      const formatted = rawDetails
        .map((item) => {
          const detail = item as BackendValidationDetail;
          const msg = typeof detail?.message === 'string' ? detail.message.trim() : '';
          const field = typeof detail?.field === 'string' ? detail.field.trim() : '';
          if (!msg) return '';
          return field && field !== 'body' ? `${field}: ${msg}` : msg;
        })
        .filter(Boolean);

      if (formatted.length > 0) {
        return formatted.join('; ');
      }
    }

    if (typeof data?.message === 'string' && data.message.trim().length > 0) {
      return data.message;
    }
  }

  return 'Registration failed. Please check your details.';
}

export function RegisterPage() {
  const { register, confirmEmail } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [accountType, setAccountType] = useState<'CITIZEN' | 'OFFICER'>('CITIZEN');
  const [verificationCode, setVerificationCode] = useState('');
  const [step, setStep] = useState<'form' | 'verify'>('form');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const result = await register({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: normalizePhoneInput(phone),
        password,
        accountType,
      });

      if (result.requiresEmailVerification) {
        setStatusMessage(
          result.pendingAdminApproval
            ? 'Verification code sent. After verifying your email, an admin must approve your officer account.'
            : 'Verification code sent to your email.'
        );
        setStep('verify');
      } else {
        navigate('/login');
      }
    } catch (err: unknown) {
      setError(extractRegistrationError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirm(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      await confirmEmail(email, verificationCode);
      navigate('/login');
    } catch {
      setError('Invalid or expired verification code.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f8faf9] text-slate-900 flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white">
              <UserPlus className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">Create QueueMitra Account</h1>
              <p className="text-xs text-slate-500">
                {step === 'form' ? 'Citizen or Officer registration' : 'Verify your email address'}
              </p>
            </div>
          </div>
          <Link to="/" className="text-xs font-medium text-teal-700 hover:underline">
            Home
          </Link>
        </div>

        {statusMessage && (
          <div className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">
            {statusMessage}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
          >
            {error}
          </div>
        )}

        {step === 'form' ? (
          <form onSubmit={handleRegister} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="reg-name">
                Full Name
              </label>
              <input
                id="reg-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="reg-email">
                Email
              </label>
              <input
                id="reg-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="reg-phone">
                Phone (+91XXXXXXXXXX)
              </label>
              <input
                id="reg-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919876543210"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Use +91 followed by 10 digits, without spaces or hyphens (e.g. +919876543210).
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="reg-type">
                Account Type
              </label>
              <select
                id="reg-type"
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as 'CITIZEN' | 'OFFICER')}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="CITIZEN">Citizen</option>
                <option value="OFFICER">Facility Officer (requires admin approval)</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="reg-password">
                Password
              </label>
              <input
                id="reg-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                8–128 characters, including uppercase, lowercase, number, and special character.
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition"
            >
              {submitting ? 'Creating account...' : 'Register'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleConfirm} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="verify-code">
                Verification Code
              </label>
              <input
                id="verify-code"
                type="text"
                required
                value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition"
            >
              {submitting ? 'Verifying...' : 'Verify Email'}
            </button>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-slate-600">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-teal-700 hover:underline">
            Sign In
          </Link>
        </p>
      </div>
    </main>
  );
}
