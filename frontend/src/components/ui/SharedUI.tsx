import type { ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudSnow,
  Inbox,
  Loader2,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toUpperCase();
  const styles: Record<string, { cls: string; icon: ReactNode }> = {
    OPEN: {
      cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    APPROVED: {
      cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    ACTIVE: {
      cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    COMPLETED: {
      cls: 'bg-teal-50 text-teal-800 border-teal-200',
      icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    SERVING: {
      cls: 'bg-teal-50 text-teal-800 border-teal-200',
      icon: <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    ARRIVED: {
      cls: 'bg-sky-50 text-sky-800 border-sky-200',
      icon: <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    BOOKED: {
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: <Clock className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    PENDING: {
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: <Clock className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    PAUSED: {
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    CLOSED: {
      cls: 'bg-slate-100 text-slate-700 border-slate-300',
      icon: <XCircle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    CANCELLED: {
      cls: 'bg-rose-50 text-rose-800 border-rose-200',
      icon: <XCircle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    REJECTED: {
      cls: 'bg-rose-50 text-rose-800 border-rose-200',
      icon: <XCircle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    NO_SHOW: {
      cls: 'bg-rose-50 text-rose-800 border-rose-200',
      icon: <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    INACTIVE: {
      cls: 'bg-slate-100 text-slate-700 border-slate-300',
      icon: <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />,
    },
  };

  const entry = styles[normalized] ?? {
    cls: 'bg-slate-100 text-slate-700 border-slate-200',
    icon: <Clock className="h-3.5 w-3.5" aria-hidden="true" />,
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${entry.cls}`}
    >
      {entry.icon}
      <span>{status}</span>
    </span>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  accent = 'teal',
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
  accent?: 'teal' | 'amber' | 'slate' | 'emerald';
}) {
  const accentCls = {
    teal: 'bg-teal-50 text-teal-700',
    amber: 'bg-amber-50 text-amber-700',
    slate: 'bg-slate-100 text-slate-700',
    emerald: 'bg-emerald-50 text-emerald-700',
  }[accent];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{value}</p>
          {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
        </div>
        {icon && (
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${accentCls}`}>
            {icon}
          </div>
        )}
      </div>
    </div>
  );
}

export function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-20 animate-pulse rounded-2xl border border-slate-200 bg-white p-4"
        >
          <div className="h-4 w-1/3 rounded bg-slate-200" />
          <div className="mt-3 h-3 w-2/3 rounded bg-slate-100" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
        {icon ?? <Inbox className="h-6 w-6" />}
      </div>
      <h3 className="mt-3 text-base font-semibold text-slate-900">{title}</h3>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
    >
      <div className="flex items-center gap-2.5">
        <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}

export function ConfirmationDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <h3 id="confirm-dialog-title" className="text-lg font-semibold text-slate-900">
          {title}
        </h3>
        <p className="mt-2 text-sm text-slate-600">{message}</p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
              variant === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function WeatherAdvisoryBanner({
  condition,
  apparentTempC,
  visibilityMeters,
  advisory,
  fallbackReason,
  weatherAvailable,
}: {
  condition?: string | null;
  apparentTempC?: number | null;
  visibilityMeters?: number | null;
  advisory?: string | null;
  fallbackReason?: string | null;
  weatherAvailable: boolean;
}) {
  if (!weatherAvailable) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600">
        <div className="flex items-center gap-2 font-semibold text-slate-700">
          <CloudSnow className="h-4 w-4 text-slate-500" />
          <span>Weather Data Unavailable — Using Queue-Only Estimate</span>
        </div>
        {fallbackReason && <p className="mt-1">{fallbackReason}</p>}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
      <div className="flex flex-wrap items-center gap-2 font-semibold text-amber-900">
        <CloudSnow className="h-4 w-4 text-amber-600" />
        <span>
          Winter Advisory: {condition ?? 'Observed Conditions'}
          {typeof apparentTempC === 'number' ? ` · Feels like ${apparentTempC}°C` : ''}
          {typeof visibilityMeters === 'number' ? ` · Visibility ${visibilityMeters}m` : ''}
        </span>
      </div>
      {advisory && <p className="mt-1 text-amber-800">{advisory}</p>}
    </div>
  );
}

export function QueueProgressBar({
  currentTokenNumber,
  myTokenNumber,
  peopleAhead,
}: {
  currentTokenNumber: number;
  myTokenNumber: number;
  peopleAhead: number;
}) {
  const totalSpan = Math.max(myTokenNumber, 1);
  const completedRatio = Math.min(
    100,
    Math.max(8, Math.round(((myTokenNumber - peopleAhead) / totalSpan) * 100))
  );

  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs font-medium text-slate-600">
        <span>Now Serving: #{currentTokenNumber}</span>
        <span>Your Token: #{myTokenNumber}</span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full rounded-full bg-teal-600 transition-all"
          style={{ width: `${completedRatio}%` }}
        />
      </div>
    </div>
  );
}
