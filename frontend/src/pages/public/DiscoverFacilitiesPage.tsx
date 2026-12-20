import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Compass,
  MapPin,
  Navigation,
  QrCode,
  Search,
  Snowflake,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDemo } from '../../context/DemoContext';
import { PortalLayout } from '../../layouts/PortalLayout';
import { QrScannerModal } from '../../components/qr/QrScannerModal';
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  StatusBadge,
} from '../../components/ui/SharedUI';
import {
  citizenService,
  type CitizenToken,
  type PublicQueueAvailability,
} from '../../services/citizenService';

interface AlternativeDisplayItem {
  facilityId: string;
  facilityName: string;
  city: string;
  serviceId: string;
  distanceLabel: string;
  remainingCapacity: number;
  estimatedWaitRangeMinutes: { min: number; max: number } | null;
}
import { facilityService } from '../../services/facilityService';
import type {
  FacilityCategory,
  FacilityServiceItem,
  OperatingHourEntry,
  PublicFacilitySummary,
} from '../../types/facility';

const CATEGORIES: Array<{ value: '' | FacilityCategory; label: string }> = [
  { value: '', label: 'All Categories' },
  { value: 'HOSPITAL', label: 'Hospitals' },
  { value: 'RATION_SHOP', label: 'Ration Shops' },
  { value: 'GOVERNMENT_OFFICE', label: 'Municipal / Govt Offices' },
  { value: 'RTO', label: 'RTO Offices' },
  { value: 'SERVICE_CENTER', label: 'Service Centres' },
  { value: 'OTHER', label: 'Other' },
];

export function DiscoverFacilitiesPage() {
  const { user, isAuthenticated, isDemoMode } = useAuth();
  const { state: demoState, bookTokenDemo } = useDemo();
  const [searchParams] = useSearchParams();

  const [search, setSearch] = useState(searchParams.get('city') ?? '');
  const [category, setCategory] = useState<'' | FacilityCategory>(
    (searchParams.get('category') as FacilityCategory) || ''
  );
  const [dynamicCategories, setDynamicCategories] = useState<
    Array<{ value: '' | FacilityCategory; label: string }>
  >([]);
  const [facilities, setFacilities] = useState<PublicFacilitySummary[]>([]);
  const [selected, setSelected] = useState<PublicFacilitySummary | null>(null);
  const [services, setServices] = useState<FacilityServiceItem[]>([]);
  const [hours, setHours] = useState<OperatingHourEntry[]>([]);
  const [availability, setAvailability] = useState<Record<string, PublicQueueAvailability>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [bookingServiceId, setBookingServiceId] = useState<string | null>(null);
  const [bookedConfirmation, setBookedConfirmation] = useState<{
    token: CitizenToken;
    serviceName: string;
    facilityName: string;
  } | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);

  const [userCoords, setUserCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const [alternatives, setAlternatives] = useState<{
    serviceName: string;
    items: AlternativeDisplayItem[];
    usedCoordinates: boolean;
  } | null>(null);
  const [altLoading, setAltLoading] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const qrFacilityId = searchParams.get('facilityId');
  const qrServiceId = searchParams.get('serviceId');

  const loadFacilities = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setError(null);

    if (isDemoMode) {
      setDynamicCategories([
        { value: '', label: 'All Categories' },
        ...demoState.categories
          .filter((c) => c.isActive)
          .map((c) => ({ value: c.code as FacilityCategory, label: c.displayName })),
      ]);
      const q = search.trim().toLowerCase();
      const filtered = demoState.facilities.filter(
        (f) =>
          f.approvalStatus === 'APPROVED' &&
          (!category || f.category === category) &&
          (!q || f.name.toLowerCase().includes(q) || f.city.toLowerCase().includes(q))
      );
      setFacilities(filtered);
      setLoading(false);
      return;
    }

    try {
      const [res, cats] = await Promise.all([
        facilityService.listPublicFacilities({
          search: search.trim() || undefined,
          category: category || undefined,
        }),
        facilityService.listPublicCategories().catch(() => []),
      ]);
      setFacilities(res.facilities);
      setSelected((prev) => {
        if (!prev) return prev;
        return res.facilities.find((f) => f.id === prev.id) ?? prev;
      });
      if (cats.length > 0) {
        setDynamicCategories([
          { value: '', label: 'All Categories' },
          ...cats.map((c) => ({ value: c.code as FacilityCategory, label: c.displayName })),
        ]);
      }
    } catch {
      setError('Unable to load public facilities right now.');
    } finally {
      setLoading(false);
    }
  }, [search, category, isDemoMode, demoState.facilities]);

  useEffect(() => {
    void loadFacilities();
  }, [loadFacilities]);

  useEffect(() => {
    if (isDemoMode) return;

    const refreshLive = () => {
      if (document.visibilityState !== 'visible') return;
      void loadFacilities(true);
      if (selected) {
        void (async () => {
          try {
            const svcList = await facilityService.listPublicFacilityServices(selected.id);
            setServices(svcList);
            const queueEntries = await Promise.all(
              svcList.map(async (svc) => {
                try {
                  const q = await citizenService.getPublicQueueToday(svc.id);
                  return [svc.id, q] as const;
                } catch {
                  return null;
                }
              })
            );
            const map: Record<string, PublicQueueAvailability> = {};
            for (const entry of queueEntries) {
              if (entry) map[entry[0]] = entry[1];
            }
            setAvailability(map);
          } catch {
            // Keep existing availability on transient poll failure
          }
        })();
      }
    };

    const timer = window.setInterval(refreshLive, 5_000);
    window.addEventListener('focus', refreshLive);
    document.addEventListener('visibilitychange', refreshLive);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshLive);
      document.removeEventListener('visibilitychange', refreshLive);
    };
  }, [loadFacilities, selected, isDemoMode]);

  useEffect(() => {
    if (!qrFacilityId || facilities.length === 0) return;
    if (selected?.id === qrFacilityId) return;
    const match = facilities.find((f) => f.id === qrFacilityId);
    if (match) {
      void selectFacility(match);
    }
  }, [qrFacilityId, facilities]);

  async function selectFacility(facility: PublicFacilitySummary, resetMessages = true) {
    setSelected(facility);
    if (resetMessages) {
      setBookedConfirmation(null);
      setBookingError(null);
    }
    setAlternatives(null);

    if (isDemoMode) {
      const facServices = demoState.services.filter((s) => s.facilityId === facility.id && s.isActive);
      setServices(facServices);
      setHours([
        { dayOfWeek: 'MONDAY', openingTime: '08:00', closingTime: '18:00', isClosed: false },
        { dayOfWeek: 'TUESDAY', openingTime: '08:00', closingTime: '18:00', isClosed: false },
        { dayOfWeek: 'WEDNESDAY', openingTime: '08:00', closingTime: '18:00', isClosed: false },
        { dayOfWeek: 'THURSDAY', openingTime: '08:00', closingTime: '18:00', isClosed: false },
        { dayOfWeek: 'FRIDAY', openingTime: '08:00', closingTime: '18:00', isClosed: false },
        { dayOfWeek: 'SATURDAY', openingTime: '09:00', closingTime: '14:00', isClosed: false },
        { dayOfWeek: 'SUNDAY', openingTime: null, closingTime: null, isClosed: true },
      ]);
      const map: Record<string, PublicQueueAvailability> = {};
      for (const svc of facServices) {
        const q = demoState.queues[svc.id];
        if (q) {
          const waitingCount = demoState.tokens.filter(
            (t) => t.queueId === q.queueId && (t.status === 'BOOKED' || t.status === 'ARRIVED')
          ).length;
          map[svc.id] = {
            queueId: q.queueId,
            serviceId: svc.id,
            queueDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
            status: q.status,
            bookingAvailable: q.status === 'OPEN',
            waitingTokensCount: waitingCount,
            currentTokenNumber: q.currentTokenNumber,
            dailyCapacity: svc.dailyCapacity,
          };
        }
      }
      setAvailability(map);
      return;
    }

    const [svcList, hrList] = await Promise.all([
      facilityService.listPublicFacilityServices(facility.id),
      facilityService.getPublicFacilityOperatingHours(facility.id),
    ]);
    setServices(svcList);
    setHours(hrList);

    const queueEntries = await Promise.all(
      svcList.map(async (svc) => {
        try {
          const q = await citizenService.getPublicQueueToday(svc.id);
          return [svc.id, q] as const;
        } catch {
          return null;
        }
      })
    );
    const map: Record<string, PublicQueueAvailability> = {};
    for (const entry of queueEntries) {
      if (entry) map[entry[0]] = entry[1];
    }
    setAvailability(map);
  }

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    void loadFacilities();
  }

  function handleRequestLocation() {
    if (!navigator.geolocation) {
      setGeoMessage('Browser geolocation is unavailable; use city search instead.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setGeoMessage('Location captured for this session to sort nearby alternatives.');
      },
      () => {
        setUserCoords(null);
        setGeoMessage('Location permission declined. Showing all matching facilities by city.');
      }
    );
  }

  async function handleBook(svc: FacilityServiceItem) {
    const q = availability[svc.id];
    if (!q?.queueId || !selected) return;

    setBookingError(null);
    setBookingServiceId(svc.id);

    if (isDemoMode) {
      try {
        const token = bookTokenDemo(svc.id);
        setBookedConfirmation({
          token,
          serviceName: svc.name,
          facilityName: selected.name,
        });
        await selectFacility(selected, false);
      } catch (err) {
        setBookingError(err instanceof Error ? err.message : 'Unable to book demo token.');
      } finally {
        setBookingServiceId(null);
      }
      return;
    }

    try {
      const token = await citizenService.bookToken(q.queueId, svc.id);
      setBookedConfirmation({
        token,
        serviceName: svc.name,
        facilityName: selected.name,
      });
      await selectFacility(selected, false);
    } catch (err: unknown) {
      const msg =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          'string'
          ? (err as { response: { data: { message: string } } }).response.data.message
          : 'Unable to book token. Please try again.';
      setBookingError(msg);
    } finally {
      setBookingServiceId(null);
    }
  }

  async function handleFindAlternatives(svc: FacilityServiceItem) {
    setAltLoading(true);
    setAlternatives(null);

    if (isDemoMode) {
      const others: AlternativeDisplayItem[] = demoState.facilities
        .filter((f) => f.approvalStatus === 'APPROVED' && f.id !== selected?.id)
        .map((f) => ({
          facilityId: f.id,
          facilityName: f.name,
          city: f.city,
          serviceId: svc.id,
          estimatedWaitRangeMinutes: { min: 16, max: 24 },
          remainingCapacity: 25,
          distanceLabel: '~1.4 km straight-line (Demo)',
        }));
      setAlternatives({ serviceName: svc.name, items: others, usedCoordinates: Boolean(userCoords) });
      setAltLoading(false);
      return;
    }

    try {
      const res = await facilityService.findAlternativeFacilities({
        serviceId: svc.id,
        city: search.trim() || selected?.city,
        latitude: userCoords?.lat,
        longitude: userCoords?.lon,
        limit: 5,
      });
      setAlternatives({
        serviceName: svc.name,
        items: res.alternatives.map((a) => ({
          facilityId: a.facilityId,
          facilityName: a.facilityName,
          city: a.city,
          serviceId: a.serviceId,
          distanceLabel: a.distanceLabel,
          remainingCapacity: a.tokensAvailable,
          estimatedWaitRangeMinutes: a.eta?.estimatedWaitRangeMinutes ?? null,
        })),
        usedCoordinates: res.isDistanceBased,
      });
    } catch {
      setAlternatives({ serviceName: svc.name, items: [], usedCoordinates: false });
    } finally {
      setAltLoading(false);
    }
  }

  const content = (
    <div className="space-y-6">
      <form onSubmit={handleSearch} className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by facility name or city..."
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as '' | FacilityCategory)}
          className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
        >
        {(dynamicCategories.length > 0 ? dynamicCategories : CATEGORIES).map((c) => (
            <option key={c.label} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="min-h-[44px] rounded-xl bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 transition"
        >
          Search
        </button>
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-teal-700 bg-white px-4 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50"
        >
          <QrCode className="h-3.5 w-3.5" />
          Scan QR Code
        </button>
        <button
          type="button"
          onClick={handleRequestLocation}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <Navigation className="h-3.5 w-3.5 text-teal-700" />
          {userCoords ? 'Location Enabled' : 'Use My Location (Optional)'}
        </button>
      </form>

      {geoMessage && <p className="text-xs text-slate-600">{geoMessage}</p>}
      {error && <ErrorState message={error} onRetry={() => void loadFacilities()} />}

      {bookedConfirmation && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
          <div className="flex items-center gap-2 text-emerald-900 font-bold">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            Token Confirmed — #{bookedConfirmation.token.tokenNumber}
          </div>
          <p className="mt-1 text-sm text-emerald-800">
            {bookedConfirmation.facilityName} · {bookedConfirmation.serviceName} · Status:{' '}
            {bookedConfirmation.token.status}
          </p>
          <Link
            to="/citizen/tokens"
            className="mt-3 inline-block text-xs font-semibold text-teal-800 hover:underline"
          >
            View in My Tokens →
          </Link>
        </div>
      )}

      {bookingError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
        >
          {bookingError}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          {loading ? (
            <LoadingSkeleton rows={3} />
          ) : facilities.length === 0 ? (
            <EmptyState
              title="No approved facilities matched your search"
              description="Try clearing the category filter or searching another city."
            />
          ) : (
            facilities.map((facility) => (
              <button
                key={facility.id}
                type="button"
                onClick={() => void selectFacility(facility)}
                className={`w-full text-left rounded-2xl border p-4 shadow-sm transition ${
                  selected?.id === facility.id
                    ? 'border-teal-600 bg-teal-50/40'
                    : 'border-slate-200 bg-white hover:border-teal-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold text-slate-900">{facility.name}</h2>
                  <StatusBadge
                    status={
                      selected?.id === facility.id &&
                      services.some((s) => availability[s.id]?.status === 'OPEN')
                        ? 'OPEN'
                        : facility.operatingStatus
                    }
                  />
                </div>
                <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                  <MapPin className="h-3.5 w-3.5 text-teal-700" />
                  <span>
                    {facility.city}, {facility.state} · {facility.category}
                  </span>
                  {facility.hasIndoorWaiting && (
                    <span className="rounded-full bg-teal-50 border border-teal-200 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                      Indoor Waiting
                    </span>
                  )}
                </p>
              </button>
            ))
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {!selected ? (
            <p className="text-sm text-slate-500">
              Select a facility to view services, queue availability, and operating hours.
            </p>
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-slate-900">{selected.name}</h2>
                <p className="text-xs font-semibold text-teal-700">{selected.category}</p>
                <p className="mt-2 text-sm text-slate-600">{selected.address}</p>
              </div>

              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Available Services &amp; Today&apos;s Queue
                </h3>
                {services.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">No active services listed.</p>
                ) : (
                  <ul className="mt-2 space-y-3">
                    {services.map((svc) => {
                      const q = availability[svc.id];
                      const isQrHighlighted = qrServiceId === svc.id;
                      return (
                        <li
                          key={svc.id}
                          className={`rounded-xl border p-3.5 text-xs space-y-2 ${
                            isQrHighlighted
                              ? 'border-teal-600 bg-teal-50/50 ring-2 ring-teal-500/20'
                              : 'border-slate-200 bg-[#f8faf9]'
                          }`}
                        >
                          {isQrHighlighted && (
                            <span className="inline-block rounded-full bg-teal-700 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                              QR Scanned Service
                            </span>
                          )}
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-slate-900 text-sm">{svc.name}</p>
                              <p className="text-slate-600">
                                ~{svc.averageServiceMinutes} mins · Daily capacity {svc.dailyCapacity}
                              </p>
                            </div>
                            <StatusBadge status={q ? q.status : 'CLOSED'} />
                          </div>

                          {q && (
                            <p className="text-slate-600">
                              Waiting: {q.waitingTokensCount} · Current Token: #{q.currentTokenNumber}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-3 pt-1">
                            {q?.bookingAvailable ? (
                              isAuthenticated && user?.role === 'CITIZEN' ? (
                                <button
                                  type="button"
                                  disabled={bookingServiceId === svc.id}
                                  onClick={() => void handleBook(svc)}
                                  className="min-h-[44px] rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                                >
                                  {bookingServiceId === svc.id ? 'Booking...' : 'Book Token'}
                                </button>
                              ) : (
                                <Link
                                  to="/login"
                                  className="inline-block font-semibold text-teal-700 hover:underline"
                                >
                                  Sign in as Citizen to book →
                                </Link>
                              )
                            ) : (
                              <p className="text-slate-500 font-medium">
                                Booking currently unavailable
                              </p>
                            )}

                            <button
                              type="button"
                              onClick={() => void handleFindAlternatives(svc)}
                              className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                            >
                              <Compass className="h-3.5 w-3.5" />
                              Find nearby alternatives
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {(altLoading || alternatives) && (
                <div className="border-t border-slate-200 pt-4 space-y-3">
                  <h3 className="text-sm font-bold text-teal-800">
                    Alternative Facilities for {alternatives?.serviceName}
                  </h3>
                  {altLoading ? (
                    <p className="text-xs text-slate-500">Searching participating facilities...</p>
                  ) : alternatives && alternatives.items.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No open alternative facilities with available capacity were found right now.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {alternatives?.items.map((alt) => (
                        <li
                          key={`${alt.facilityId}-${alt.serviceId}`}
                          className="rounded-xl border border-slate-200 bg-[#f8faf9] p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{alt.facilityName}</span>
                            {alt.distanceLabel && (
                              <span className="text-teal-700 font-medium">{alt.distanceLabel}</span>
                            )}
                          </div>
                          <p className="text-slate-600">
                            {alt.city} · Est. wait:{' '}
                            {alt.estimatedWaitRangeMinutes
                              ? `${alt.estimatedWaitRangeMinutes.min}–${alt.estimatedWaitRangeMinutes.max} min`
                              : 'Unavailable'}{' '}
                            · Capacity left: {alt.remainingCapacity}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              const found = facilities.find((f) => f.id === alt.facilityId);
                              if (found) void selectFacility(found);
                            }}
                            className="font-semibold text-teal-700 hover:underline"
                          >
                            Inspect this facility →
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div>
                <h3 className="text-sm font-bold text-slate-900">Operating Hours</h3>
                {hours.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">Operating hours not published.</p>
                ) : (
                  <ul className="mt-2 space-y-1 text-xs text-slate-600">
                    {hours.map((h) => (
                      <li key={h.dayOfWeek} className="flex justify-between">
                        <span className="font-medium">{h.dayOfWeek}</span>
                        <span>
                          {h.isClosed ? 'Closed' : `${h.openingTime} – ${h.closingTime}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
      <QrScannerModal open={scannerOpen} onClose={() => setScannerOpen(false)} />
    </div>
  );

  if (isAuthenticated) {
    return (
      <PortalLayout
        title="Discover Public Service Facilities"
        subtitle="Browse approved facilities, check live queue status, and book a token"
      >
        {content}
      </PortalLayout>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8faf9] text-slate-900">
      <header className="border-b border-slate-200 bg-white px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white">
              <Snowflake className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Discover Public Service Facilities
              </h1>
              <p className="text-xs text-slate-500">
                Browse approved facilities, check live queue status, and book a token
              </p>
            </div>
          </Link>
          <div className="flex items-center gap-3">
            <Link
              to="/login"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Sign In
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{content}</main>
      <QrScannerModal open={scannerOpen} onClose={() => setScannerOpen(false)} />
    </div>
  );
}
