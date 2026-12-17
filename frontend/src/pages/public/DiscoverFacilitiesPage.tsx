import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Compass, MapPin, Navigation, Search, Ticket } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  citizenService,
  type CitizenToken,
  type PublicQueueAvailability,
} from '../../services/citizenService';
import { facilityService } from '../../services/facilityService';
import type {
  FacilityCategory,
  FacilityServiceItem,
  OperatingHourEntry,
  PublicFacilitySummary,
} from '../../types/facility';

const CATEGORIES: readonly { value: FacilityCategory | ''; label: string }[] = [
  { value: '', label: 'All Categories' },
  { value: 'HOSPITAL', label: 'Hospitals' },
  { value: 'RATION_SHOP', label: 'Ration Shops' },
  { value: 'GOVERNMENT_OFFICE', label: 'Government Offices' },
  { value: 'RTO', label: 'RTO Offices' },
  { value: 'SERVICE_CENTER', label: 'Service Centers' },
  { value: 'OTHER', label: 'Other' },
];

export function DiscoverFacilitiesPage() {
  const { isAuthenticated, user } = useAuth();

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<FacilityCategory | ''>('');
  const [facilities, setFacilities] = useState<PublicFacilitySummary[]>([]);
  const [selected, setSelected] = useState<PublicFacilitySummary | null>(null);
  const [services, setServices] = useState<FacilityServiceItem[]>([]);
  const [availability, setAvailability] = useState<Record<string, PublicQueueAvailability>>({});
  const [hours, setHours] = useState<OperatingHourEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [bookingServiceId, setBookingServiceId] = useState<string | null>(null);
  const [alternatives, setAlternatives] = useState<
    Awaited<ReturnType<typeof facilityService.findAlternativeFacilities>> | null
  >(null);
  const [altLoading, setAltLoading] = useState(false);
  const [userCoords, setUserCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [bookedConfirmation, setBookedConfirmation] = useState<{
    token: CitizenToken;
    serviceName: string;
    facilityName: string;
  } | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);

  async function loadList() {
    setLoading(true);
    try {
      const res = await facilityService.listPublicFacilities({ search, category });
      setFacilities(res.facilities);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadList();
  }, [category]);

  async function selectFacility(facility: PublicFacilitySummary, resetMessages = true) {
    setSelected(facility);
    if (resetMessages) {
      setBookedConfirmation(null);
      setBookingError(null);
    }
    setAlternatives(null);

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

  async function handleFindAlternatives(svc: FacilityServiceItem) {
    setAltLoading(true);
    setBookingError(null);
    try {
      const res = await facilityService.findAlternativeFacilities({
        serviceId: svc.id,
        latitude: userCoords?.lat,
        longitude: userCoords?.lon,
        city: !userCoords && selected ? selected.city : undefined,
      });
      setAlternatives(res);
    } catch {
      setBookingError('Unable to search alternative facilities right now.');
    } finally {
      setAltLoading(false);
    }
  }

  function handleRequestLocation() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
      },
      () => {
        setUserCoords(null);
      }
    );
  }

  async function handleBook(svc: FacilityServiceItem) {
    const q = availability[svc.id];
    if (!q?.queueId || !selected) return;

    setBookingError(null);
    setBookingServiceId(svc.id);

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

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h1 className="text-2xl font-bold text-white">Discover Public Service Facilities</h1>
            <p className="text-sm text-slate-400">
              Browse approved facilities, check live queue status, and book a token
            </p>
          </div>
          {isAuthenticated && user?.role === 'CITIZEN' && (
            <Link
              to="/citizen/tokens"
              className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-sky-400"
            >
              <Ticket className="h-4 w-4" />
              My Tokens
            </Link>
          )}
        </header>

        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by facility name or city..."
              className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-9 pr-3 py-2 text-sm text-white"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as FacilityCategory | '')}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
          >
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadList()}
            className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-sky-400"
          >
            Search
          </button>
          <button
            type="button"
            onClick={handleRequestLocation}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
          >
            <Navigation className="h-3.5 w-3.5 text-sky-400" />
            {userCoords ? 'Location Enabled' : 'Use My Location (Optional)'}
          </button>
        </div>

        {bookedConfirmation && (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5">
            <div className="flex items-center gap-2 text-emerald-300 font-semibold">
              <CheckCircle2 className="h-5 w-5" />
              Token Confirmed — #{bookedConfirmation.token.tokenNumber}
            </div>
            <p className="mt-1 text-sm text-slate-200">
              {bookedConfirmation.facilityName} · {bookedConfirmation.serviceName} · Status:{' '}
              {bookedConfirmation.token.status}
            </p>
            <Link
              to="/citizen/tokens"
              className="mt-3 inline-block text-xs font-medium text-sky-400 hover:underline"
            >
              View in My Tokens →
            </Link>
          </div>
        )}

        {bookingError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
            {bookingError}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-3">
            {loading ? (
              <p className="text-sm text-slate-400">Loading facilities...</p>
            ) : facilities.length === 0 ? (
              <p className="text-sm text-slate-400">No approved facilities matched your search.</p>
            ) : (
              facilities.map((facility) => (
                <button
                  key={facility.id}
                  type="button"
                  onClick={() => void selectFacility(facility)}
                  className={`w-full text-left rounded-xl border p-4 transition ${
                    selected?.id === facility.id
                      ? 'border-sky-500 bg-slate-900'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  <h2 className="font-semibold text-white">{facility.name}</h2>
                  <p className="mt-1 flex items-center gap-1 text-xs text-slate-400">
                    <MapPin className="h-3.5 w-3.5" />
                    {facility.city}, {facility.state} · {facility.category}
                  </p>
                </button>
              ))
            )}
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            {!selected ? (
              <p className="text-sm text-slate-400">
                Select a facility to view services, queue availability, and operating hours.
              </p>
            ) : (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-semibold text-white">{selected.name}</h2>
                  <p className="text-xs text-sky-400">{selected.category}</p>
                  <p className="mt-2 text-sm text-slate-300">{selected.address}</p>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-white">Available Services & Today&apos;s Queue</h3>
                  {services.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-400">No active services listed.</p>
                  ) : (
                    <ul className="mt-2 space-y-3">
                      {services.map((svc) => {
                        const q = availability[svc.id];
                        return (
                          <li
                            key={svc.id}
                            className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-medium text-white text-sm">{svc.name}</p>
                                <p className="text-slate-400">
                                  ~{svc.averageServiceMinutes} mins · Daily capacity {svc.dailyCapacity}
                                </p>
                              </div>
                              <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                                {q ? q.status : 'CLOSED'}
                              </span>
                            </div>

                            {q && (
                              <p className="text-slate-400">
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
                                    className="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                                  >
                                    {bookingServiceId === svc.id ? 'Booking...' : 'Book Token'}
                                  </button>
                                ) : (
                                  <Link
                                    to="/login"
                                    className="inline-block text-sky-400 hover:underline"
                                  >
                                    Sign in as Citizen to book →
                                  </Link>
                                )
                              ) : (
                                <p className="text-slate-500">Booking currently unavailable</p>
                              )}

                              <button
                                type="button"
                                onClick={() => void handleFindAlternatives(svc)}
                                className="inline-flex items-center gap-1 text-xs text-sky-300 hover:underline"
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
                  <div className="border-t border-slate-800 pt-4 space-y-3">
                    <h3 className="text-sm font-semibold text-sky-300">
                      Alternative Facilities
                      {alternatives ? ` for ${alternatives.requestedServiceName}` : ''}
                    </h3>
                    {altLoading ? (
                      <p className="text-xs text-slate-400">Searching open alternatives...</p>
                    ) : alternatives && alternatives.alternatives.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        No open alternative facilities with available tokens were found.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {alternatives?.alternatives.map((alt) => (
                          <div
                            key={alt.facilityId}
                            className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs space-y-1.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-semibold text-white">{alt.facilityName}</p>
                                <p className="text-slate-400">
                                  {alt.category} · {alt.city}, {alt.state}
                                </p>
                              </div>
                              <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                                {alt.tokensAvailable} left
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {alt.explanations.map((exp) => (
                                <span
                                  key={exp}
                                  className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
                                >
                                  {exp}
                                </span>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const match = facilities.find((f) => f.id === alt.facilityId);
                                if (match) {
                                  void selectFacility(match);
                                } else {
                                  void facilityService
                                    .getPublicFacility(alt.facilityId)
                                    .then((f) => selectFacility(f));
                                }
                              }}
                              className="mt-1 inline-block text-sky-400 hover:underline"
                            >
                              View Facility &amp; Book →
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <h3 className="text-sm font-semibold text-white">Operating Hours</h3>
                  {hours.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-400">Schedule not published yet.</p>
                  ) : (
                    <ul className="mt-2 space-y-1 text-xs">
                      {hours.map((h) => (
                        <li key={h.dayOfWeek} className="flex justify-between text-slate-300">
                          <span>{h.dayOfWeek}</span>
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
      </div>
    </main>
  );
}
