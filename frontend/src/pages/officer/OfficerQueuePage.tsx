import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Megaphone,
  Pause,
  Play,
  RefreshCw,
  UserPlus,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../context/AuthContext';
import { useDemo } from '../../context/DemoContext';
import { PortalLayout } from '../../layouts/PortalLayout';
import {
  ErrorState,
  LoadingSkeleton,
  StatCard,
  WeatherAdvisoryBanner,
} from '../../components/ui/SharedUI';
import { FacilityQrCard } from '../../components/qr/FacilityQrCard';
import { facilityService } from '../../services/facilityService';
import { queueService } from '../../services/queueService';
import type { ArrivalRecommendation, TokenEta } from '../../services/citizenService';
import type { Facility, FacilityServiceItem } from '../../types/facility';
import type { QueueDashboardData, TokenRecord } from '../../types/queue';

export function OfficerQueuePage() {
  const { isDemoMode } = useAuth();
  const {
    state: demoState,
    callNextDemo,
    updateTokenStatusDemo,
    setQueueStatusDemo,
    setQueueDelayDemo,
    bookTokenDemo,
  } = useDemo();

  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [selectedFacilityId, setSelectedFacilityId] = useState('');
  const [services, setServices] = useState<FacilityServiceItem[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState('');
  const [dashboard, setDashboard] = useState<QueueDashboardData | null>(null);
  const [tokens, setTokens] = useState<TokenRecord[]>([]);
  const [queueEta, setQueueEta] = useState<TokenEta | null>(null);
  const [arrivalOverview, setArrivalOverview] = useState<ArrivalRecommendation | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [delayInput, setDelayInput] = useState('0');

  useEffect(() => {
    async function init() {
      if (isDemoMode) {
        const approved = demoState.facilities.filter((f) => f.approvalStatus === 'APPROVED');
        setFacilities(approved);
        if (approved.length > 0 && !selectedFacilityId) {
          setSelectedFacilityId(approved[0].id);
        }
        setLoading(false);
        return;
      }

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
    }
    void init();
  }, [isDemoMode, demoState.facilities, selectedFacilityId]);

  useEffect(() => {
    if (!selectedFacilityId) {
      setServices([]);
      setSelectedServiceId('');
      return;
    }

    if (isDemoMode) {
      const active = demoState.services.filter(
        (s) => s.facilityId === selectedFacilityId && s.isActive
      );
      setServices(active);
      if (active.length > 0 && !active.some((s) => s.id === selectedServiceId)) {
        setSelectedServiceId(active[0].id);
      }
      return;
    }

    async function loadSvcs() {
      try {
        const list = await facilityService.listFacilityServices(selectedFacilityId);
        const active = list.filter((s) => s.isActive);
        setServices(active);
        setSelectedServiceId(active[0]?.id ?? '');
      } catch {
        setError('Unable to load services for selected facility.');
      }
    }
    void loadSvcs();
  }, [selectedFacilityId, isDemoMode, demoState.services, selectedServiceId]);

  const refreshQueue = useCallback(async () => {
    if (!selectedServiceId) {
      setDashboard(null);
      setQueueEta(null);
      setArrivalOverview(null);
      return;
    }

    if (isDemoMode) {
      const q = demoState.queues[selectedServiceId];
      if (!q) {
        setDashboard(null);
        return;
      }
      const qTokens = demoState.tokens.filter((t) => t.queueId === q.queueId);
      const serving = qTokens.find((t) => t.status === 'SERVING') ?? null;
      const waiting = qTokens.filter((t) => t.status === 'BOOKED' || t.status === 'ARRIVED');
      const completed = qTokens.filter((t) => t.status === 'COMPLETED').length;
      const noShow = qTokens.filter((t) => t.status === 'NO_SHOW').length;
      const toTokenRecord = (t: (typeof qTokens)[number]): TokenRecord => ({
        id: t.id,
        queueId: q.queueId,
        facilityId: t.facilityId,
        serviceId: t.serviceId,
        citizenUserId: t.citizenUserId,
        citizenName: t.citizenName,
        tokenNumber: t.tokenNumber,
        status: t.status,
        bookedAt: t.bookedAt,
        arrivedAt: t.arrivedAt,
        servingAt: t.servingAt,
        completedAt: t.completedAt,
      });
      setTokens(qTokens.map(toTokenRecord));
      setDashboard({
        queue: {
          id: q.queueId,
          serviceId: selectedServiceId,
          queueDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
            new Date()
          ),
          status: q.status,
          currentTokenNumber: q.currentTokenNumber,
          nextTokenNumber: q.nextTokenNumber,
        },
        summary: {
          status: q.status,
          totalTokens: qTokens.length,
          completedTokens: completed,
          waitingTokens: waiting.length,
          noShowCount: noShow,
          cancelledCount: qTokens.filter((t) => t.status === 'CANCELLED').length,
          currentTokenNumber: q.currentTokenNumber,
          currentlyServingToken: serving ? toTokenRecord(serving) : null,
          nextEligibleToken: waiting[0] ? toTokenRecord(waiting[0]) : null,
        },
      });
      return;
    }

    setError(null);
    try {
      const data = await queueService.getTodayQueue(selectedServiceId);
      setDashboard(data);
      if (data.queue?.id) {
        try {
          const [tokenList, eta, overview] = await Promise.all([
            queueService.listTokens(data.queue.id),
            queueService.getQueueEta(data.queue.id),
            queueService.getArrivalOverview(data.queue.id),
          ]);
          setTokens(tokenList);
          setQueueEta(eta);
          setArrivalOverview(overview);
        } catch {
          setQueueEta(null);
          setArrivalOverview(null);
        }
      } else {
        setTokens([]);
        setQueueEta(null);
        setArrivalOverview(null);
      }
    } catch {
      setError('Unable to load today queue state.');
    }
  }, [selectedServiceId, isDemoMode, demoState.queues, demoState.tokens]);

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  async function runAction(fn: () => Promise<void>, successMsg: string) {
    setActionBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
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
          : 'Queue operation failed.';
      setError(msg);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleWalkIn() {
    if (!selectedServiceId || !dashboard?.queue) return;
    setError(null);
    setMessage(null);
    if (isDemoMode) {
      const t = bookTokenDemo(selectedServiceId);
      setWalkInName('');
      setWalkInPhone('');
      setMessage(`Walk-in Token #${t.tokenNumber} issued (Demo).`);
      return;
    }
    setActionBusy(true);
    try {
      const t = await queueService.issueWalkInToken(dashboard.queue.id, {
        ...(walkInName.trim() ? { citizenName: walkInName.trim() } : {}),
        ...(walkInPhone.trim() ? { phone: walkInPhone.trim() } : {}),
      });
      setWalkInName('');
      setWalkInPhone('');
      setMessage(`Walk-in Token #${t.tokenNumber} issued successfully.`);
      await refreshQueue();
    } catch (err: unknown) {
      const msg =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          'string'
          ? (err as { response: { data: { message: string } } }).response.data.message
          : 'Failed to issue walk-in token.';
      setError(msg);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleApplyDelay() {
    if (!selectedServiceId || !dashboard?.queue) return;
    const mins = Math.max(0, Math.min(240, Math.round(Number(delayInput) || 0)));
    setError(null);
    setMessage(null);
    if (isDemoMode) {
      setQueueDelayDemo(selectedServiceId, mins);
      setMessage(`Queue delay updated to ${mins} minutes (Demo).`);
      return;
    }
    setActionBusy(true);
    try {
      await queueService.setQueueDelay(dashboard.queue.id, mins);
      setMessage(`Queue delay updated to ${mins} minutes. Waiting citizens have been notified.`);
      await refreshQueue();
    } catch (err: unknown) {
      const msg =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          'string'
          ? (err as { response: { data: { message: string } } }).response.data.message
          : 'Failed to update queue delay.';
      setError(msg);
    } finally {
      setActionBusy(false);
    }
  }

  const queue = dashboard?.queue ?? null;
  const summary = dashboard?.summary ?? null;
  const waitingTokens = tokens.filter((t) => t.status === 'BOOKED' || t.status === 'ARRIVED');
  const selectedFacility = facilities.find((f) => f.id === selectedFacilityId);
  const selectedService = services.find((s) => s.id === selectedServiceId);
  const avgServiceMins =
    queueEta?.averageServiceMinutes ?? selectedService?.averageServiceMinutes ?? 10;
  const remainingCount =
    (summary?.waitingTokens ?? 0) + (summary?.currentlyServingToken ? 1 : 0);
  const estimatedRemainingMins = remainingCount * avgServiceMins;
  const projectedFinishTime = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(Date.now() + estimatedRemainingMins * 60_000));
  const servingElapsedMins = summary?.currentlyServingToken?.servingAt
    ? Math.max(
        0,
        Math.round(
          (Date.now() - new Date(summary.currentlyServingToken.servingAt).getTime()) / 60_000
        )
      )
    : 0;

  const chartData = summary
    ? [
        { name: 'Waiting', count: summary.waitingTokens },
        { name: 'Serving', count: summary.currentlyServingToken ? 1 : 0 },
        { name: 'Completed', count: summary.completedTokens },
        { name: 'No-Show', count: summary.noShowCount },
      ]
    : [];

  return (
    <PortalLayout
      title="Officer Queue Dashboard"
      subtitle="Manage live queue progression, call next citizens, and monitor winter arrival readiness"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/officer"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-teal-700 hover:underline"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Facilities
          </Link>

          <button
            type="button"
            onClick={() => void refreshQueue()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-600">Approved Facility</label>
            <select
              value={selectedFacilityId}
              onChange={(e) => setSelectedFacilityId(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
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
            <label className="block text-xs font-semibold text-slate-600">Active Service</label>
            <select
              value={selectedServiceId}
              onChange={(e) => setSelectedServiceId(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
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

        {error && <ErrorState message={error} onRetry={() => void refreshQueue()} />}
        {message && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            {message}
          </div>
        )}

        {loading ? (
          <LoadingSkeleton rows={3} />
        ) : !selectedServiceId ? (
          <p className="text-sm text-slate-500">Select an approved facility and active service.</p>
        ) : !queue ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <p className="text-slate-700 font-medium">No queue opened yet for today.</p>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() =>
                void runAction(
                  async () => {
                    if (isDemoMode) {
                      setQueueStatusDemo(selectedServiceId, 'OPEN');
                    } else {
                      await queueService.openTodayQueue(selectedServiceId);
                    }
                  },
                  "Today's queue is now open."
                )
              }
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
            >
              <Play className="h-4 w-4" />
              Open Today&apos;s Queue
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              <StatCard label="Status" value={queue.status} />
              <StatCard label="Current Token" value={`#${queue.currentTokenNumber}`} />
              <StatCard label="Waiting" value={summary?.waitingTokens ?? 0} accent="amber" />
              <StatCard
                label="Avg Duration"
                value={queueEta ? `${queueEta.averageServiceMinutes}m` : '10m'}
              />
              <StatCard
                label="Next Token Wait"
                value={
                  queueEta?.estimatedWaitRangeMinutes
                    ? `${queueEta.estimatedWaitRangeMinutes.min}–${queueEta.estimatedWaitRangeMinutes.max}m`
                    : '—'
                }
              />
              <StatCard label="Completed" value={summary?.completedTokens ?? 0} accent="emerald" />
            </div>

            {arrivalOverview && (
              <WeatherAdvisoryBanner
                weatherAvailable={arrivalOverview.weatherAvailable}
                condition={arrivalOverview.weather?.condition}
                apparentTempC={arrivalOverview.weather?.apparentTemperatureC}
                visibilityMeters={arrivalOverview.weather?.visibilityMeters}
                advisory={arrivalOverview.advisory}
                fallbackReason={arrivalOverview.reason}
              />
            )}

            <div className="flex flex-wrap gap-3">
              {queue.status === 'OPEN' && (
                <>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      void runAction(async () => {
                        if (isDemoMode) {
                          callNextDemo(selectedServiceId);
                        } else {
                          await queueService.callNext(queue.id);
                        }
                      }, 'Called next token.')
                    }
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    <Megaphone className="h-4 w-4" />
                    Call Next Token
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      void runAction(
                        async () => {
                          if (isDemoMode) setQueueStatusDemo(selectedServiceId, 'PAUSED');
                          else await queueService.pauseQueue(queue.id);
                        },
                        'Queue paused.'
                      )
                    }
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    <Pause className="h-4 w-4" />
                    Pause Queue
                  </button>
                </>
              )}
              {queue.status === 'PAUSED' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    void runAction(
                      async () => {
                        if (isDemoMode) setQueueStatusDemo(selectedServiceId, 'OPEN');
                        else await queueService.resumeQueue(queue.id);
                      },
                      'Queue resumed.'
                    )
                  }
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                >
                  <Play className="h-4 w-4" />
                  Resume Queue
                </button>
              )}
              {queue.status !== 'CLOSED' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => {
                    if (window.confirm('Close this queue for today? Closed queues cannot be resumed.')) {
                      void runAction(
                        async () => {
                          if (isDemoMode) setQueueStatusDemo(selectedServiceId, 'CLOSED');
                          else await queueService.closeQueue(queue.id);
                        },
                        'Queue closed.'
                      );
                    }
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <XCircle className="h-4 w-4" />
                  Close Queue
                </button>
              )}
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h2 className="text-base font-bold text-slate-900">Currently Serving</h2>
                {summary?.currentlyServingToken ? (
                  <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-2xl font-bold text-teal-800">
                          Token #{summary.currentlyServingToken.tokenNumber}
                        </p>
                        <p className="text-xs text-slate-600">
                          {summary.currentlyServingToken.citizenName ?? 'Citizen'}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(
                              async () => {
                                const tid = summary.currentlyServingToken!.id;
                                if (isDemoMode) updateTokenStatusDemo(tid, 'COMPLETED');
                                else await queueService.completeToken(queue.id, tid);
                              },
                              'Token completed.'
                            )
                          }
                          className="min-h-[44px] rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Complete Service
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm('Mark this token as NO_SHOW?')) {
                              void runAction(
                                async () => {
                                  const tid = summary.currentlyServingToken!.id;
                                  if (isDemoMode) updateTokenStatusDemo(tid, 'NO_SHOW');
                                  else await queueService.noShowToken(queue.id, tid);
                                },
                                'Token marked as no-show.'
                              );
                            }
                          }}
                          className="min-h-[44px] rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          Mark No-Show
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">No token is currently being served.</p>
                )}

                {/* Assisted Walk-in Section */}
                <div className="border-t border-slate-100 pt-4 space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">Assisted Walk-In Token</h3>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={walkInName}
                      onChange={(e) => setWalkInName(e.target.value)}
                      placeholder="Citizen name (optional)"
                      className="min-h-[44px] flex-1 min-w-[140px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    />
                    <input
                      type="tel"
                      value={walkInPhone}
                      onChange={(e) => setWalkInPhone(e.target.value)}
                      placeholder="Phone (optional)"
                      className="min-h-[44px] w-36 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleWalkIn()}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-teal-700 bg-white px-3.5 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Issue Walk-in
                    </button>
                  </div>
                </div>

                {/* Queue Delay Control */}
                <div className="border-t border-slate-100 pt-4 space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">Queue Delay Adjustment (0–240 min)</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={delayInput}
                      onChange={(e) => setDelayInput(e.target.value)}
                      aria-label="Queue delay minutes"
                      className="min-h-[44px] w-28 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleApplyDelay()}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      Apply Delay
                    </button>
                    {dashboard?.queue?.delayMinutes ? (
                      <span className="text-xs font-medium text-amber-800">
                        Active delay: +{dashboard.queue.delayMinutes} min
                      </span>
                    ) : null}
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h2 className="text-base font-bold text-slate-900">
                  Waiting Tokens ({waitingTokens.length})
                </h2>
                {waitingTokens.length === 0 ? (
                  <p className="text-sm text-slate-500">No waiting tokens.</p>
                ) : (
                  <div className="space-y-2">
                    {waitingTokens.map((token) => (
                      <div
                        key={token.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#f8faf9] p-3 text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-900">#{token.tokenNumber}</span>{' '}
                          <span className="text-slate-600">
                            · {token.citizenName ?? 'Citizen'} ({token.status})
                          </span>
                        </div>
                        <div className="flex gap-1.5">
                          {token.status === 'BOOKED' && (
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(
                                  async () => {
                                    if (isDemoMode) updateTokenStatusDemo(token.id, 'ARRIVED');
                                    else await queueService.arriveToken(queue.id, token.id);
                                  },
                                  `Token #${token.tokenNumber} marked arrived.`
                                )
                              }
                              className="min-h-[36px] rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 font-semibold text-sky-800"
                            >
                              Arrive
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(
                                async () => {
                                  if (isDemoMode) updateTokenStatusDemo(token.id, 'SERVING');
                                  else await queueService.startToken(queue.id, token.id);
                                },
                                `Serving token #${token.tokenNumber}.`
                              )
                            }
                            className="min-h-[36px] rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white"
                          >
                            Start
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Mark token #${token.tokenNumber} as NO_SHOW?`)) {
                                void runAction(
                                  async () => {
                                    if (isDemoMode) updateTokenStatusDemo(token.id, 'NO_SHOW');
                                    else await queueService.noShowToken(queue.id, token.id);
                                  },
                                  `Token #${token.tokenNumber} marked no-show.`
                                );
                              }
                            }}
                            className="min-h-[36px] rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-700"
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

            {/* Queue Analytics & Auto-Calculated Schedule */}
            <div className="grid gap-6 lg:grid-cols-3">
              <section className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900">
                    Auto-Calculated Service Schedule ({avgServiceMins} min/token)
                  </h2>
                  <span className="text-xs font-semibold text-teal-700">
                    Est. Finish: {projectedFinishTime} ({estimatedRemainingMins}m remaining)
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                  <div className="rounded-xl bg-[#f8faf9] p-3">
                    <p className="text-slate-500">Total Booked</p>
                    <p className="mt-1 text-lg font-bold text-slate-900">
                      {summary?.totalTokens ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl bg-emerald-50 p-3">
                    <p className="text-emerald-700">Completed</p>
                    <p className="mt-1 text-lg font-bold text-emerald-800">
                      {summary?.completedTokens ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl bg-amber-50 p-3">
                    <p className="text-amber-800">Remaining</p>
                    <p className="mt-1 text-lg font-bold text-amber-900">{remainingCount}</p>
                  </div>
                  <div className="rounded-xl bg-teal-50 p-3">
                    <p className="text-teal-700">Serving Elapsed</p>
                    <p className="mt-1 text-lg font-bold text-teal-800">
                      {summary?.currentlyServingToken
                        ? `${servingElapsedMins}m / ${avgServiceMins}m`
                        : 'Idle'}
                    </p>
                  </div>
                </div>

                <div className="h-48 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <XAxis dataKey="name" stroke="#475569" fontSize={12} />
                      <YAxis allowDecimals={false} stroke="#475569" fontSize={12} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#0f766e" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {selectedFacility && selectedService && (
                <FacilityQrCard
                  facilityId={selectedFacility.id}
                  facilityName={selectedFacility.name}
                  serviceId={selectedService.id}
                  serviceName={selectedService.name}
                />
              )}
            </div>
          </>
        )}
      </div>
    </PortalLayout>
  );
}
