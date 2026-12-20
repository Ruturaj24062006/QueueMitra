import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Clock, MapPin, QrCode, Search, Ticket } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDemo } from '../../context/DemoContext';
import { PortalLayout } from '../../layouts/PortalLayout';
import { QrScannerModal } from '../../components/qr/QrScannerModal';
import { FacilityLocationMap } from '../../components/ui/FacilityLocationMap';
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  QueueProgressBar,
  StatCard,
  StatusBadge,
  WeatherAdvisoryBanner,
} from '../../components/ui/SharedUI';
import {
  citizenService,
  type ArrivalRecommendation,
  type CitizenToken,
} from '../../services/citizenService';
import { notificationService, type NotificationItem } from '../../services/notificationService';

const ACTIVE_STATUSES = new Set(['BOOKED', 'ARRIVED', 'SERVING']);

export function CitizenDashboardPage() {
  const { user, isDemoMode } = useAuth();
  const { state: demoState, getDemoArrivalRecommendation } = useDemo();

  const [city, setCity] = useState('Nanded');
  const [tokens, setTokens] = useState<CitizenToken[]>([]);
  const [arrival, setArrival] = useState<ArrivalRecommendation | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const loadDashboard = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setError(null);

    if (isDemoMode) {
      const myDemoTokens = demoState.tokens.filter(
        (t) => t.citizenUserId === (user?.id ?? 'demo-citizen-1')
      );
      setTokens(myDemoTokens);
      const active = myDemoTokens.find((t) => ACTIVE_STATUSES.has(t.status));
      setArrival(active ? getDemoArrivalRecommendation(active as never) : null);
      setNotifications(demoState.notifications.slice(0, 5));
      setLoading(false);
      return;
    }

    try {
      const [tokenList, notifRes] = await Promise.all([
        citizenService.listMyTokens(),
        notificationService.list(1, 5),
      ]);
      setTokens(tokenList);
      setNotifications(notifRes.notifications);

      const active = tokenList.find((t) => ACTIVE_STATUSES.has(t.status));
      if (active) {
        try {
          const rec = await citizenService.getMyArrivalRecommendation(
            active.id,
            active.facilityCity
          );
          setArrival(rec);
        } catch {
          setArrival(null);
        }
      } else {
        setArrival(null);
      }
    } catch {
      setError('Unable to load your citizen dashboard right now.');
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, demoState.tokens, demoState.notifications, user?.id, getDemoArrivalRecommendation]);

  useEffect(() => {
    void loadDashboard();
    if (isDemoMode) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadDashboard(true);
      }
    }, 10_000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadDashboard(true);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [loadDashboard, isDemoMode]);

  const activeToken = tokens.find((t) => ACTIVE_STATUSES.has(t.status));
  const recentHistory = tokens.filter((t) => !ACTIVE_STATUSES.has(t.status)).slice(0, 4);

  return (
    <PortalLayout
      title={`Welcome, ${user?.fullName?.split(' ')[0] ?? 'Citizen'}`}
      subtitle="Track your active digital token, winter arrival window, and recent public services"
    >
      <div className="space-y-6">
        {/* Top Action & City Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <MapPin className="h-5 w-5" />
            </div>
            <div>
              <label htmlFor="citizen-city" className="block text-xs font-medium text-slate-500">
                Current City
              </label>
              <input
                id="citizen-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-0.5 rounded-lg border border-slate-200 px-2.5 py-1 text-sm font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-teal-700 bg-white px-4 py-2.5 text-sm font-semibold text-teal-700 hover:bg-teal-50 transition"
            >
              <QrCode className="h-4 w-4" />
              Scan Facility QR
            </button>
            <Link
              to={`/facilities${city.trim() ? `?city=${encodeURIComponent(city.trim())}` : ''}`}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition"
            >
              <Search className="h-4 w-4" />
              Find a Service
            </Link>
          </div>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadDashboard()} />}

        {loading ? (
          <LoadingSkeleton rows={3} />
        ) : (
          <>
            {/* Summary Metrics */}
            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard
                label="Active Token"
                value={activeToken ? `#${activeToken.tokenNumber}` : 'None'}
                hint={activeToken ? activeToken.facilityName : 'Book a token to get started'}
                icon={<Ticket className="h-5 w-5" />}
                accent="teal"
              />
              <StatCard
                label="People Ahead"
                value={arrival ? arrival.queueEta.tokensAhead : '—'}
                hint={
                  arrival?.queueEta.estimatedWaitRangeMinutes
                    ? `Est. ${arrival.queueEta.estimatedWaitRangeMinutes.min}–${arrival.queueEta.estimatedWaitRangeMinutes.max} min`
                    : 'No active wait'
                }
                icon={<Clock className="h-5 w-5" />}
                accent="amber"
              />
              <StatCard
                label="Total Bookings"
                value={tokens.length}
                hint={`${recentHistory.length} completed/past`}
                icon={<Bell className="h-5 w-5" />}
                accent="emerald"
              />
            </div>

            {/* Active Token Card */}
            {activeToken ? (
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-teal-700">
                      Active Queue Token
                    </p>
                    <h2 className="mt-1 text-xl font-bold text-slate-900">
                      Token #{activeToken.tokenNumber} · {activeToken.serviceName}
                    </h2>
                    <p className="text-sm text-slate-600">
                      {activeToken.facilityName} ({activeToken.facilityCity})
                    </p>
                  </div>
                  <StatusBadge status={activeToken.status} />
                </div>

                {arrival && (
                  <>
                    <QueueProgressBar
                      currentTokenNumber={arrival.queueEta.currentlyServingTokenNumber ?? 0}
                      myTokenNumber={activeToken.tokenNumber}
                      peopleAhead={arrival.queueEta.tokensAhead}
                    />

                    {arrival.suggestedArrivalWindow && (
                      <div className="rounded-xl bg-teal-50 border border-teal-200 p-4 text-sm text-teal-900">
                        Recommended arrival window:{' '}
                        <strong>
                          {arrival.suggestedArrivalWindow.earliest} –{' '}
                          {arrival.suggestedArrivalWindow.latest}
                        </strong>
                        <p className="mt-1 text-xs text-teal-800">
                          Estimate only (not a guaranteed service time).
                        </p>
                      </div>
                    )}

                    <WeatherAdvisoryBanner
                      weatherAvailable={arrival.weatherAvailable}
                      condition={arrival.weather?.condition}
                      apparentTempC={arrival.weather?.apparentTemperatureC}
                      visibilityMeters={arrival.weather?.visibilityMeters}
                      advisory={arrival.advisory}
                      fallbackReason={arrival.reason}
                    />
                  </>
                )}

                <FacilityLocationMap
                  facilityId={activeToken.facilityId}
                  facilityName={activeToken.facilityName}
                  facilityCity={activeToken.facilityCity}
                  latitude={arrival?.facilityCoordinates?.latitude}
                  longitude={arrival?.facilityCoordinates?.longitude}
                  isDemoMode={isDemoMode}
                />

                <div className="pt-1">
                  <Link
                    to="/citizen/tokens"
                    className="inline-flex min-h-[44px] items-center rounded-xl border border-teal-700 px-4 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-50"
                  >
                    Open Live Token Tracking →
                  </Link>
                </div>
              </section>
            ) : (
              <EmptyState
                title="No active queue token right now"
                description="Search nearby ration shops, hospitals, RTOs, or municipal centres to book a digital token and get a winter-aware arrival window."
                action={
                  <Link
                    to="/facilities"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
                  >
                    <Search className="h-4 w-4" />
                    Find Nearby Services
                  </Link>
                }
              />
            )}

            {/* Notifications & Recent History */}
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h2 className="text-base font-bold text-slate-900">Recent Notifications</h2>
                {notifications.length === 0 ? (
                  <p className="text-sm text-slate-500">No notifications yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {notifications.map((n) => (
                      <li key={n.id} className="py-2.5 text-sm">
                        <p className="font-semibold text-slate-900">{n.title}</p>
                        <p className="text-xs text-slate-600">{n.message}</p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {new Date(n.createdAt).toLocaleString()}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">Recent Booking History</h2>
                  <Link to="/citizen/tokens" className="text-xs font-semibold text-teal-700 hover:underline">
                    View all
                  </Link>
                </div>
                {recentHistory.length === 0 ? (
                  <p className="text-sm text-slate-500">No past tokens recorded yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {recentHistory.map((t) => (
                      <li key={t.id} className="flex items-center justify-between py-2.5 text-sm">
                        <div>
                          <p className="font-semibold text-slate-900">
                            Token #{t.tokenNumber} · {t.serviceName}
                          </p>
                          <p className="text-xs text-slate-500">
                            {t.facilityName} · {t.queueDate}
                          </p>
                        </div>
                        <StatusBadge status={t.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}
      </div>
      <QrScannerModal open={scannerOpen} onClose={() => setScannerOpen(false)} />
    </PortalLayout>
  );
}
