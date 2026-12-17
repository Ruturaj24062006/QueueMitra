import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, CloudSnow, Ticket, XCircle } from 'lucide-react';
import { NotificationBell } from '../../components/notifications/NotificationBell';
import {
  citizenService,
  type ArrivalRecommendation,
  type CitizenToken,
  type TokenEta,
} from '../../services/citizenService';

const ACTIVE_STATUSES = new Set(['BOOKED', 'ARRIVED', 'SERVING']);

export function MyTokensPage() {
  const [tokens, setTokens] = useState<CitizenToken[]>([]);
  const [etaMap, setEtaMap] = useState<Record<string, TokenEta>>({});
  const [arrivalMap, setArrivalMap] = useState<Record<string, ArrivalRecommendation>>({});
  const [etaLoading, setEtaLoading] = useState(false);
  const [etaError, setEtaError] = useState<string | null>(null);
  const [selected, setSelected] = useState<CitizenToken | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadEtas = useCallback(async (tokenList: CitizenToken[]) => {
    const active = tokenList.filter((t) => ACTIVE_STATUSES.has(t.status));
    if (active.length === 0) {
      setEtaMap({});
      return;
    }

    setEtaLoading(true);
    setEtaError(null);
    try {
      const results = await Promise.all(
        active.map(async (t) => {
          const rec = await citizenService.getMyArrivalRecommendation(t.id);
          return [t.id, rec] as const;
        })
      );
      const nextEta: Record<string, TokenEta> = {};
      const nextArrival: Record<string, ArrivalRecommendation> = {};
      for (const [id, rec] of results) {
        nextEta[id] = rec.queueEta;
        nextArrival[id] = rec;
      }
      setEtaMap(nextEta);
      setArrivalMap(nextArrival);
    } catch {
      setEtaError('Unable to refresh live ETA right now.');
    } finally {
      setEtaLoading(false);
    }
  }, []);

  const loadTokens = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await citizenService.listMyTokens();
      setTokens(list);
      await loadEtas(list);
    } catch {
      setError('Unable to load your tokens.');
    } finally {
      setLoading(false);
    }
  }, [loadEtas]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  // Poll ETA only while there is at least one active token
  useEffect(() => {
    const hasActive = tokens.some((t) => ACTIVE_STATUSES.has(t.status));
    if (!hasActive) return;

    const timer = setInterval(() => {
      void loadEtas(tokens);
    }, 15_000);
    return () => clearInterval(timer);
  }, [tokens, loadEtas]);

  async function handleCancel(token: CitizenToken) {
    if (!window.confirm(`Cancel Token #${token.tokenNumber}? Cancelled numbers cannot be reused.`)) {
      return;
    }

    setError(null);
    setSuccess(null);
    setCancellingId(token.id);
    try {
      const updated = await citizenService.cancelMyToken(token.id);
      setSuccess(`Token #${updated.tokenNumber} has been cancelled.`);
      if (selected?.id === updated.id) {
        setSelected({ ...selected, ...updated });
      }
      await loadTokens();
    } catch {
      setError('Unable to cancel this token.');
    } finally {
      setCancellingId(null);
    }
  }

  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const todaysTokens = tokens.filter((t) => t.queueDate === todayStr);
  const previousTokens = tokens.filter((t) => t.queueDate !== todayStr);
  const selectedEta = selected ? etaMap[selected.id] : undefined;
  const selectedArrival = selected ? arrivalMap[selected.id] : undefined;

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <Ticket className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white">My Queue Tokens</h1>
              <p className="text-sm text-slate-400">Track live ETA, today&apos;s bookings, and past visits</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <NotificationBell />
            <Link
              to="/facilities"
              className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-sky-400"
            >
              Book New Token
            </Link>
          </div>
        </header>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
            {error}
          </div>
        )}
        {etaError && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300">
            {etaError}
          </div>
        )}
        {success && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-300">
            {success}
          </div>
        )}

        {loading ? (
          <p className="text-sm text-slate-400">Loading your tokens...</p>
        ) : tokens.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center">
            <p className="text-slate-300">You have not booked any tokens yet.</p>
            <Link
              to="/facilities"
              className="mt-4 inline-block rounded-lg bg-sky-500 px-5 py-2 text-sm font-medium text-slate-950"
            >
              Discover Facilities
            </Link>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-6">
              <TokenSection
                title={`Today's Tokens (${todaysTokens.length})`}
                tokens={todaysTokens}
                etaMap={etaMap}
                selectedId={selected?.id}
                onSelect={setSelected}
              />
              <TokenSection
                title={`Previous Bookings (${previousTokens.length})`}
                tokens={previousTokens}
                etaMap={etaMap}
                selectedId={selected?.id}
                onSelect={setSelected}
              />
            </div>

            <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6 h-fit">
              <h2 className="text-lg font-semibold text-white">Token Details & Live ETA</h2>
              {!selected ? (
                <p className="mt-3 text-sm text-slate-400">
                  Select a token to view live waiting time, arrival window, or cancellation options.
                </p>
              ) : (
                <div className="mt-4 space-y-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-bold text-sky-400">
                      Token #{selected.tokenNumber}
                    </span>
                    <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200">
                      {selected.status}
                    </span>
                  </div>
                  <p className="font-medium text-white">{selected.facilityName ?? 'Facility'}</p>
                  <p className="text-xs text-slate-400">
                    {selected.serviceName ?? 'Service'} · Date: {selected.queueDate ?? '—'}
                  </p>

                  {ACTIVE_STATUSES.has(selected.status) && (
                    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2 text-xs">
                      {etaLoading && !selectedEta ? (
                        <p className="text-slate-400">Calculating ETA...</p>
                      ) : selectedEta ? (
                        <>
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1 text-slate-300 font-medium">
                              <Clock className="h-3.5 w-3.5 text-sky-400" />
                              Queue Status: {selectedEta.queueStatus}
                            </span>
                            {selectedEta.isProvisional && (
                              <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
                                Provisional
                              </span>
                            )}
                          </div>
                          <p className="text-slate-300">
                            People ahead: <strong className="text-white">{selectedEta.tokensAhead}</strong>
                          </p>
                          {selectedEta.estimatedWaitRangeMinutes ? (
                            <p className="text-slate-300">
                              Estimated wait:{' '}
                              <strong className="text-white">
                                {selectedEta.estimatedWaitRangeMinutes.min}–
                                {selectedEta.estimatedWaitRangeMinutes.max} minutes
                              </strong>
                            </p>
                          ) : (
                            <p className="text-amber-300">Estimated wait: Unavailable</p>
                          )}
                          {selectedEta.estimatedArrivalRange && (
                            <p className="text-slate-300">
                              Suggested arrival:{' '}
                              <strong className="text-sky-300">
                                {selectedEta.estimatedArrivalRange.earliest}–
                                {selectedEta.estimatedArrivalRange.latest}
                              </strong>
                            </p>
                          )}
                          <p className="text-slate-400">{selectedEta.reason}</p>

                          {selectedArrival && (
                            <div className="mt-3 border-t border-slate-800 pt-3 space-y-1.5">
                              <p className="inline-flex items-center gap-1.5 font-medium text-sky-300">
                                <CloudSnow className="h-3.5 w-3.5" />
                                Winter Arrival Intelligence
                              </p>
                              {selectedArrival.suggestedArrivalWindow && (
                                <p className="text-slate-200">
                                  Suggested arrival:{' '}
                                  <strong>
                                    {selectedArrival.suggestedArrivalWindow.earliest}–
                                    {selectedArrival.suggestedArrivalWindow.latest}
                                  </strong>
                                </p>
                              )}
                              {selectedArrival.weatherAvailable && selectedArrival.weather ? (
                                <>
                                  <p className="text-slate-300">
                                    Weather: <strong>{selectedArrival.weather.condition}</strong>
                                    {selectedArrival.weather.apparentTemperatureC !== null &&
                                      ` · Feels like ${selectedArrival.weather.apparentTemperatureC}°C`}
                                  </p>
                                  {selectedArrival.advisory && (
                                    <p className="text-amber-200">{selectedArrival.advisory}</p>
                                  )}
                                  {selectedArrival.lastWeatherUpdatedAt && (
                                    <p className="text-[11px] text-slate-500">
                                      Weather updated:{' '}
                                      {new Date(selectedArrival.lastWeatherUpdatedAt).toLocaleTimeString()}
                                    </p>
                                  )}
                                </>
                              ) : (
                                <p className="text-slate-400">{selectedArrival.reason}</p>
                              )}
                            </div>
                          )}
                        </>
                      ) : (
                        <p className="text-slate-400">ETA unavailable.</p>
                      )}
                    </div>
                  )}

                  {selected.status === 'BOOKED' && (
                    <button
                      type="button"
                      disabled={cancellingId === selected.id}
                      onClick={() => void handleCancel(selected)}
                      className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 py-2 text-sm font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" />
                      {cancellingId === selected.id ? 'Cancelling...' : 'Cancel Token'}
                    </button>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

function TokenSection({
  title,
  tokens,
  etaMap,
  selectedId,
  onSelect,
}: {
  title: string;
  tokens: CitizenToken[];
  etaMap: Record<string, TokenEta>;
  selectedId?: string;
  onSelect: (t: CitizenToken) => void;
}) {
  return (
    <section className="space-y-2.5">
      <h2 className="text-sm font-semibold text-slate-300">{title}</h2>
      {tokens.length === 0 ? (
        <p className="text-xs text-slate-500">None</p>
      ) : (
        tokens.map((t) => {
          const eta = etaMap[t.id];
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelect(t)}
              className={`w-full text-left rounded-xl border p-4 transition ${
                selectedId === t.id
                  ? 'border-sky-500 bg-slate-900'
                  : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">Token #{t.tokenNumber}</span>
                <span className="text-xs font-medium text-sky-400">{t.status}</span>
              </div>
              <p className="mt-1 text-xs text-slate-300">
                {t.facilityName} — {t.serviceName}
              </p>
              {eta && ACTIVE_STATUSES.has(t.status) && (
                <p className="mt-1 text-[11px] text-slate-400">
                  Ahead: {eta.tokensAhead} ·{' '}
                  {eta.estimatedWaitRangeMinutes
                    ? `Wait: ${eta.estimatedWaitRangeMinutes.min}–${eta.estimatedWaitRangeMinutes.max} min`
                    : eta.queueStatus}
                </p>
              )}
              <p className="mt-0.5 text-[11px] text-slate-500">Date: {t.queueDate ?? '—'}</p>
            </button>
          );
        })
      )}
    </section>
  );
}
