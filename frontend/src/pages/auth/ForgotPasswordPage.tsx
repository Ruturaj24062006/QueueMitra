import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound } from 'lucide-react';

export function ForgotPasswordPage() {
  const [step, setStep] = useState<'request' | 'reset'>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  function handleRequest(e: FormEvent) {
    e.preventDefault();
    setNotice(
      `Password reset codes are delivered by Amazon Cognito in deployed AWS environments. If you are running locally without Cognito, use Demo Mode on the Login page.`
    );
    setStep('reset');
  }

  function handleReset(e: FormEvent) {
    e.preventDefault();
    setNotice(
      'Cognito ConfirmForgotPassword is not enabled on the local offline server. Please sign in or use Demo Mode on the Login page.'
    );
  }

  return (
    <main className="min-h-screen bg-[#f8faf9] text-slate-900 flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {step === 'request' ? 'Forgot Password' : 'Reset Password'}
            </h1>
            <p className="text-xs text-slate-500">Recover your QueueMitra account</p>
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            {notice}
          </div>
        )}

        {step === 'request' ? (
          <form onSubmit={handleRequest} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="fp-email">
                Registered Email
              </label>
              <input
                id="fp-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                placeholder="citizen@example.com"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition"
            >
              Send Verification Code
            </button>
          </form>
        ) : (
          <form onSubmit={handleReset} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="fp-code">
                Verification Code
              </label>
              <input
                id="fp-code"
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700" htmlFor="fp-new-pw">
                New Password
              </label>
              <input
                id="fp-new-pw"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition"
            >
              Reset Password
            </button>
          </form>
        )}

        <p className="text-center text-sm text-slate-600">
          <Link to="/login" className="font-semibold text-teal-700 hover:underline">
            Back to Sign In
          </Link>
        </p>
      </div>
    </main>
  );
}
