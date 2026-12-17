import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Pause, Square, Megaphone, RefreshCw, ArrowLeft } from 'lucide-react';
import { NotificationBell } from '../../components/notifications/NotificationBell';
import { facilityService } from '../../services/facilityService';
import { queueService } from '../../services/queueService';
import type { ArrivalRecommendation, TokenEta } from '../../services/citizenService';
import type { Facility, FacilityServiceItem } from '../../types/facility';
import type { QueueDashboardData, TokenRecord } from '../../types/queue';

export function OfficerQueuePage() {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [selectedFacilityId, setSelectedFacilityId] = useState('');
  const [services, setServices] = useState<FacilityServiceItem[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState('');

  const [dashboard, setDashboard] = useState<QueueDashboardData | null>(null);
  const [queueEta, setQueueEta] = useState<TokenEta | null>(null);
  const [arrivalOverview, setArrivalOverview] = useState<ArrivalRecommendation | null>(null);
  const [tokens, setTokens] = useState<TokenRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        const list = await facilityService.listOfficerFacilities();
        const approved = list.filter((f) => f.approvalStatus === 'APPROVED');
        setFacilities(approved);
        if (approved.length > 0) {
          setSelectedFacilityId(approved[0].id);
        }
      } catch {
        setError('Unable to load approved facilities.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!selectedFacilityId) {
      setServices([]);
      setSelectedServiceId('');
      return;
    }

    void (async () => {
      try {
        const svcList = await facilityService.listFacilityServices(selectedFacilityId);
        const active = svcList.filter((s) => s.isActive);
        setServices(active);
        setSelectedServiceId(active.length > 0 ? active[0].id : '');
      } catch {
        setError('Unable to load services for this facility.');
      }
    })();
  }, [selectedFacilityId]);

  const refreshQueue = useCallback(async () => {
    if (!selectedServiceId) {
      setDashboard(null);
      setTokens([]);
      return;
    }

    try {
      const data = await queueService.getTodayQueue(selectedServiceId);
      setDashboard(data);
      if (data.queue) {
        const [list, overview] = await Promise.all([
          queueService.listTokens(data.queue.id),
          queueService.getArrivalOverview(data.queue.id),
        ]);
        setTokens(list);
        setArrivalOverview(overview);
        setQueueEta(overview.queueEta);
      } else {
        setTokens([]);
        setArrivalOverview(null);
        setQueueEta(null);
      }
    } catch {
      setError('Failed to refresh queue status.');
    }
  }, [selectedServiceId]);

  useEffect(() => {
    void refreshQueue();
    const timer = setInterval(() => {
      void refreshQueue();
    }, 10_000);
    return () => clearInterval(timer);
  }, [refreshQueue]);

  async function runAction(action: () => Promise<void>, successMsg: string) {
    setError(null);
    setMessage(null);
    try {
      await action();
      setMessage(successMsg);
      await refreshQueue();
    } catch (err: unknown) {
      const msg =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          'string'
          ? (err as { response: { data: { message: string } } }).response.data.message
          : 'Operation failed.';
      setError(msg);
    }
  }

  const queue = dashboard?.queue ?? null;
  const summary = dashboard?.summary ?? null;
  const waitingTokens = tokens.filter((t) => t.status === 'BOOKED' || t.status === 'ARRIVED');

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <Link
              to="/officer"
              className="inline-flex items-center gap-1 text-xs text-sky-400 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Facilities
            </Link>
            <h1 className="mt-1 text-2xl font-bold text-white">Officer Queue Dashboard</h1>
          </div>

          <div className="flex items-center gap-3">
            <NotificationBell />
            <button
              type="button"
              onClick={() => void refreshQueue()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </header>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-400">Approved Facility</label>
            <select
              value={selectedFacilityId}
              onChange={(e) => setSelectedFacilityId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
            >
              {facilities.length === 0 && <option value="">No approved facilities</option>}
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.city})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400">Active Service</label>
            <select
              value={selectedServiceId}
              onChange={(e) => setSelectedServiceId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
            >
              {services.length === 0 && <option value="">No active services</option>}
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
            {error}
          </div>
        )}
        {message && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-300">
            {message}
          </div>
        )}

        {loading ? (
          <p className="text-sm text-slate-400">Loading queue dashboard...</p>
        ) : !selectedServiceId ? (
          <p className="text-sm text-slate-400">Select an approved facility and active service.</p>
        ) : !queue ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center">
            <p className="text-slate-300">No queue opened yet for today.</p>
            <button
              type="button"
              onClick={() =>
                void runAction(
                  () => queueService.openTodayQueue(selectedServiceId).then(() => undefined),
                  "Today's queue is now open."
                )
              }
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-medium text-slate-950 hover:bg-sky-400"
            >
              <Play className="h-4 w-4" />
              Open Today&apos;s Queue
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-6">
              <SummaryCard label="Status" value={queue.status} />
              <SummaryCard label="Current Token" value={`#${queue.currentTokenNumber}`} />
              <SummaryCard label="Waiting" value={String(summary?.waitingTokens ?? 0)} />
              <SummaryCard
                label="Avg Duration"
                value={queueEta ? `${queueEta.averageServiceMinutes}m` : '—'}
              />
              <SummaryCard
                label="Next Token Wait"
                value={
                  queueEta?.estimatedWaitRangeMinutes
                    ? `${queueEta.estimatedWaitRangeMinutes.min}–${queueEta.estimatedWaitRangeMinutes.max}m`
                    : '—'
                }
              />
              <SummaryCard label="Completed" value={String(summary?.completedTokens ?? 0)} />
            </div>

            {arrivalOverview && (
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="font-semibold text-sky-300">Facility Weather: </span>
                  {arrivalOverview.weatherAvailable && arrivalOverview.weather ? (
                    <span className="text-slate-200">
                      {arrivalOverview.weather.condition}
                      {arrivalOverview.weather.apparentTemperatureC !== null &&
                        ` (${arrivalOverview.weather.apparentTemperatureC}°C feels-like)`}
                      {arrivalOverview.advisory ? ` — ${arrivalOverview.advisory}` : ''}
                    </span>
                  ) : (
                    <span className="text-slate-400">Weather data temporarily unavailable.</span>
                  )}
                </div>
                {arrivalOverview.lastWeatherUpdatedAt && (
                  <span className="text-slate-500">
                    Updated: {new Date(arrivalOverview.lastWeatherUpdatedAt).toLocaleTimeString()}
                  </span>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              {queue.status === 'OPEN' && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        const res = await queueService.callNext(queue.id);
                        if (!res.calledToken) {
                          setMessage('No waiting tokens in queue.');
                        }
                      }, 'Called next token.')
                    }
                    className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-sky-400"
                  >
                    <Megaphone className="h-4 w-4" />
                    Call Next Token
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => queueService.pauseQueue(queue.id).then(() => undefined),
                        'Queue paused.'
                      )
                    }
                    className="inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-300"
                  >
                    <Pause className="h-4 w-4" />
                    Pause Queue
                  </button>
                </>
              )}
              {queue.status === 'PAUSED' && (
                <button
                  type="button"
                  onClick={() =>
                    void runAction(
                      () => queueService.resumeQueue(queue.id).then(() => undefined),
                      'Queue resumed.'
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950"
                >
                  <Play className="h-4 w-4" />
                  Resume Queue
                </button>
              )}
              {queue.status !== 'CLOSED' && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Close this queue for today? Closed queues cannot be resumed.')) {
                      void runAction(
                        () => queueService.closeQueue(queue.id).then(() => undefined),
                        'Queue closed.'
                      );
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm text-rose-300"
                >
                  <Square className="h-4 w-4" />
                  Close Queue
                </button>
              )}
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
                <h2 className="text-lg font-semibold text-white">Currently Serving</h2>
                {!summary?.currentlyServingToken ? (
                  <p className="mt-3 text-sm text-slate-400">No token is currently being served.</p>
                ) : (
                  <div className="mt-4 rounded-xl border border-sky-500/40 bg-sky-500/10 p-4">
                    <p className="text-2xl font-bold text-white">
                      Token #{summary.currentlyServingToken.tokenNumber}
                    </p>
                    <p className="text-xs text-slate-300">
                      {summary.currentlyServingToken.citizenName ?? 'Citizen'}
                    </p>
                    <div className="mt-4 flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(
                            () =>
                              queueService
                                .completeToken(queue.id, summary.currentlyServingToken!.id)
                                .then(() => undefined),
                            'Token service completed.'
                          )
                        }
                        className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-slate-950"
                      >
                        Complete Service
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm('Mark this token as NO_SHOW?')) {
                            void runAction(
                              () =>
                                queueService
                                  .noShowToken(queue.id, summary.currentlyServingToken!.id)
                                  .then(() => undefined),
                              'Token marked as no-show.'
                            );
                          }
                        }}
                        className="rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300"
                      >
                        Mark No-Show
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
                <h2 className="text-lg font-semibold text-white">
                  Waiting Tokens ({waitingTokens.length})
                </h2>
                {waitingTokens.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-400">No waiting tokens.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {waitingTokens.map((token) => (
                      <div
                        key={token.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-white">#{token.tokenNumber}</span>{' '}
                          <span className="text-slate-400">
                            · {token.citizenName ?? 'Citizen'} ({token.status})
                          </span>
                        </div>
                        <div className="flex gap-1.5">
                          {token.status === 'BOOKED' && (
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(
                                  () =>
                                    queueService.arriveToken(queue.id, token.id).then(() => undefined),
                                  `Token #${token.tokenNumber} marked arrived.`
                                )
                              }
                              className="rounded border border-sky-500/40 px-2 py-1 text-sky-300"
                            >
                              Arrive
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(
                                () =>
                                  queueService.startToken(queue.id, token.id).then(() => undefined),
                                `Serving token #${token.tokenNumber}.`
                              )
                            }
                            className="rounded bg-emerald-500 px-2 py-1 font-medium text-slate-950"
                          >
                            Start
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Mark token #${token.tokenNumber} as NO_SHOW?`)) {
                                void runAction(
                                  () =>
                                    queueService
                                      .noShowToken(queue.id, token.id)
                                      .then(() => undefined),
                                  `Token #${token.tokenNumber} marked no-show.`
                                );
                              }
                            }}
                            className="rounded border border-rose-500/40 px-2 py-1 text-rose-300"
                          >
                            No-Show
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <p className="text-xs text-slate-400">{label}</p>
      <p className="mt-1 text-xl font-bold text-white">{value}</p>
    </div>
  );
}
