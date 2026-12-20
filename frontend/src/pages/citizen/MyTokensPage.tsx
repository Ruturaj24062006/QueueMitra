import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Ticket, XCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDemo } from '../../context/DemoContext';
import { PortalLayout } from '../../layouts/PortalLayout';
import { FacilityLocationMap } from '../../components/ui/FacilityLocationMap';
import {
  ConfirmationDialog,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  QueueProgressBar,
  StatusBadge,
  WeatherAdvisoryBanner,
} from '../../components/ui/SharedUI';
import {
  citizenService,
  type ArrivalRecommendation,
  type CitizenToken,
  type TokenEta,
} from '../../services/citizenService';

const ACTIVE_STATUSES = new Set(['BOOKED', 'ARRIVED', 'SERVING']);

export function MyTokensPage() {
  const { user, isDemoMode } = useAuth();
  const { state: demoState, cancelTokenDemo, rejoinTokenDemo, getDemoArrivalRecommendation } = useDemo();

  const [tokens, setTokens] = useState<CitizenToken[]>([]);
  const [selected, setSelected] = useState<CitizenToken | null>(null);
  const [etaMap, setEtaMap] = useState<Record<string, TokenEta>>({});
  const [arrivalMap, setArrivalMap] = useState<Record<string, ArrivalRecommendation>>({});
  const [etaLoading, setEtaLoading] = useState(false);
  const [etaError, setEtaError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [rejoiningId, setRejoiningId] = useState<string | null>(null);
  const [confirmCancelToken, setConfirmCancelToken] = useState<CitizenToken | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadEtas = useCallback(
    async (list: CitizenToken[]) => {
      const activeIds = list.filter((t) => ACTIVE_STATUSES.has(t.status)).map((t) => t.id);
      if (activeIds.length === 0) return;

      if (isDemoMode) {
        const nextEta: Record<string, TokenEta> = {};
        const nextArrival: Record<string, ArrivalRecommendation> = {};
        for (const t of list.filter((x) => ACTIVE_STATUSES.has(x.status))) {
          const rec = getDemoArrivalRecommendation(t as never);
          nextEta[t.id] = rec.queueEta;
          nextArrival[t.id] = rec;
        }
        setEtaMap(nextEta);
        setArrivalMap(nextArrival);
        return;
      }

      setEtaLoading(true);
      setEtaError(null);
      try {
        const results = await Promise.all(
          activeIds.map(async (id) => {
            const tok = list.find((t) => t.id === id);
            const rec = await citizenService.getMyArrivalRecommendation(id, tok?.facilityCity);
            return [id, rec] as const;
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
    },
    [isDemoMode, getDemoArrivalRecommendation]
  );

  const loadTokens = useCallback(async () => {
    setLoading(true);
    setError(null);

    if (isDemoMode) {
      const list = demoState.tokens.filter(
        (t) => t.citizenUserId === (user?.id ?? 'demo-citizen-1')
      );
      setTokens(list);
      await loadEtas(list);
      setLoading(false);
      return;
    }

    try {
      const list = await citizenService.listMyTokens();
      setTokens(list);
      await loadEtas(list);
    } catch {
      setError('Unable to load your tokens.');
    } finally {
      setLoading(false);
    }
  }, [loadEtas, isDemoMode, demoState.tokens, user?.id]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  useEffect(() => {
    if (isDemoMode) return;
    const hasActive = tokens.some((t) => ACTIVE_STATUSES.has(t.status));
    if (!hasActive) return;

    const timer = setInterval(() => {
      void loadEtas(tokens);
    }, 15_000);
    return () => clearInterval(timer);
  }, [tokens, loadEtas, isDemoMode]);

  async function executeCancel(token: CitizenToken) {
    setError(null);
    setSuccess(null);
    setCancellingId(token.id);

    if (isDemoMode) {
      cancelTokenDemo(token.id);
      setSuccess(`Token #${token.tokenNumber} has been cancelled.`);
      setSelected({ ...token, status: 'CANCELLED' });
      setCancellingId(null);
      setConfirmCancelToken(null);
      return;
    }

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
      setConfirmCancelToken(null);
    }
  }

  async function executeRejoin(token: CitizenToken) {
    setError(null);
    setSuccess(null);
    setRejoiningId(token.id);

    if (isDemoMode) {
      rejoinTokenDemo(token.id);
      setSuccess(`Token #${token.tokenNumber} rejoined the queue behind waiting citizens.`);
      setSelected({ ...token, status: 'BOOKED' });
      setRejoiningId(null);
      return;
    }

    try {
      const updated = await citizenService.rejoinMyToken(token.id);
      setSuccess(`Token #${updated.tokenNumber} rejoined the queue.`);
      if (selected?.id === updated.id) {
        setSelected({ ...selected, ...updated });
      }
      await loadTokens();
    } catch (err: unknown) {
      const msg =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          'string'
          ? (err as { response: { data: { message: string } } }).response.data.message
          : 'Unable to rejoin queue with this token.';
      setError(msg);
    } finally {
      setRejoiningId(null);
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
    <PortalLayout
      title="My Queue Tokens"
      subtitle="Track live ETA, winter arrival windows, and past visits"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => void loadTokens()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Live Status
          </button>
          <Link
            to="/facilities"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <Ticket className="h-4 w-4" />
            Book New Token
          </Link>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadTokens()} />}
        {success && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            {success}
          </div>
        )}

        {loading ? (
          <LoadingSkeleton rows={3} />
        ) : tokens.length === 0 ? (
          <EmptyState
            title="You have not booked any tokens yet"
            description="Discover a public service facility to book your first digital queue token."
            action={
              <Link
                to="/facilities"
                className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Find Services
              </Link>
            }
          />
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-5">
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

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-bold text-slate-900">Token Details &amp; Live ETA</h2>
              {!selected ? (
                <p className="mt-3 text-sm text-slate-500">
                  Select a token to view live waiting time, winter arrival window, or cancellation options.
                </p>
              ) : (
                <div className="mt-4 space-y-4 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-2xl font-bold text-teal-700">
                      Token #{selected.tokenNumber}
                    </span>
                    <StatusBadge status={selected.status} />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900">{selected.facilityName}</p>
                    <p className="text-slate-600">
                      {selected.serviceName} · {selected.facilityCity}
                    </p>
                  </div>

                  {ACTIVE_STATUSES.has(selected.status) && (
                    <div className="rounded-xl border border-slate-200 bg-[#f8faf9] p-4 space-y-3 text-xs">
                      {etaLoading && !selectedEta ? (
                        <p className="text-slate-500">Calculating queue ETA...</p>
                      ) : etaError ? (
                        <p className="text-amber-800">{etaError}</p>
                      ) : selectedEta ? (
                        <>
                          <QueueProgressBar
                            currentTokenNumber={selectedEta.currentlyServingTokenNumber ?? 0}
                            myTokenNumber={selected.tokenNumber}
                            peopleAhead={selectedEta.tokensAhead}
                          />
                          <div className="flex justify-between text-slate-600">
                            <span>Tokens Ahead</span>
                            <span className="font-semibold text-slate-900">
                              {selectedEta.tokensAhead}
                            </span>
                          </div>
                          {selectedEta.estimatedWaitRangeMinutes && (
                            <div className="flex justify-between text-slate-600">
                              <span>Estimated Wait</span>
                              <span className="font-semibold text-teal-700">
                                {selectedEta.estimatedWaitRangeMinutes.min}–
                                {selectedEta.estimatedWaitRangeMinutes.max} mins
                              </span>
                            </div>
                          )}
                          {selectedEta.estimatedArrivalRange && (
                            <div className="flex justify-between text-slate-600">
                              <span>Estimated Turn Window</span>
                              <span className="font-semibold text-slate-900">
                                {selectedEta.estimatedArrivalRange.earliest}–
                                {selectedEta.estimatedArrivalRange.latest}
                              </span>
                            </div>
                          )}
                          <p className="text-[11px] text-slate-500">
                            {selectedEta.reason} (Estimate only; not a guaranteed service time.)
                          </p>
                          <p className="text-[11px] text-slate-400">
                            Last updated: {new Date(selectedEta.calculatedAt).toLocaleTimeString()}
                          </p>

                          {selectedArrival && (
                            <div className="pt-2 space-y-2 border-t border-slate-200">
                              <p className="font-semibold text-slate-900">
                                Winter Arrival Intelligence
                              </p>
                              {selectedArrival.suggestedArrivalWindow && (
                                <p className="text-slate-800">
                                  Suggested arrival:{' '}
                                  <strong>
                                    {selectedArrival.suggestedArrivalWindow.earliest}–
                                    {selectedArrival.suggestedArrivalWindow.latest}
                                  </strong>
                                </p>
                              )}
                              <WeatherAdvisoryBanner
                                weatherAvailable={selectedArrival.weatherAvailable}
                                condition={selectedArrival.weather?.condition}
                                apparentTempC={selectedArrival.weather?.apparentTemperatureC}
                                visibilityMeters={selectedArrival.weather?.visibilityMeters}
                                advisory={selectedArrival.advisory}
                                fallbackReason={selectedArrival.reason}
                              />
                            </div>
                          )}
                        </>
                      ) : (
                        <p className="text-slate-500">ETA unavailable.</p>
                      )}
                    </div>
                  )}

                  {(ACTIVE_STATUSES.has(selected.status) || selected.status === 'NO_SHOW') && (
                    <FacilityLocationMap
                      facilityId={selected.facilityId}
                      facilityName={selected.facilityName}
                      facilityCity={selected.facilityCity}
                      latitude={selectedArrival?.facilityCoordinates?.latitude}
                      longitude={selectedArrival?.facilityCoordinates?.longitude}
                      isDemoMode={isDemoMode}
                    />
                  )}

                  {selected.status === 'BOOKED' && (
                    <button
                      type="button"
                      disabled={cancellingId === selected.id}
                      onClick={() => setConfirmCancelToken(selected)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" />
                      {cancellingId === selected.id ? 'Cancelling...' : 'Cancel Token'}
                    </button>
                  )}

                  {selected.status === 'NO_SHOW' && (
                    <button
                      type="button"
                      disabled={rejoiningId === selected.id}
                      onClick={() => void executeRejoin(selected)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      <RefreshCw className="h-4 w-4" />
                      {rejoiningId === selected.id ? 'Rejoining...' : 'Rejoin Queue'}
                    </button>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      <ConfirmationDialog
        open={Boolean(confirmCancelToken)}
        title={`Cancel Token #${confirmCancelToken?.tokenNumber ?? ''}?`}
        message="Cancelled token numbers cannot be reused. Are you sure you want to cancel this booking?"
        confirmLabel="Yes, Cancel Token"
        loading={Boolean(cancellingId)}
        onConfirm={() => {
          if (confirmCancelToken) void executeCancel(confirmCancelToken);
        }}
        onCancel={() => setConfirmCancelToken(null)}
      />
    </PortalLayout>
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
      <h2 className="text-sm font-bold text-slate-700">{title}</h2>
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
              className={`w-full text-left rounded-2xl border p-4 shadow-sm transition ${
                selectedId === t.id
                  ? 'border-teal-600 bg-teal-50/40'
                  : 'border-slate-200 bg-white hover:border-teal-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">Token #{t.tokenNumber}</span>
                <StatusBadge status={t.status} />
              </div>
              <p className="mt-1 text-xs font-medium text-slate-700">
                {t.facilityName} — {t.serviceName}
              </p>
              {eta && eta.estimatedWaitRangeMinutes && (
                <p className="mt-1 text-xs text-teal-700 font-medium">
                  Ahead: {eta.tokensAhead} · Wait: {eta.estimatedWaitRangeMinutes.min}–
                  {eta.estimatedWaitRangeMinutes.max} min
                </p>
              )}
              <p className="mt-0.5 text-[11px] text-slate-500">Date: {t.queueDate}</p>
            </button>
          );
        })
      )}
    </section>
  );
}
