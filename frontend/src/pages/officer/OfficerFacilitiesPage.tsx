import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Building2, CheckCircle2, Clock, Plus, PowerOff, XCircle } from 'lucide-react';
import { NotificationBell } from '../../components/notifications/NotificationBell';
import { facilityService } from '../../services/facilityService';
import type {
  DayOfWeek,
  Facility,
  FacilityCategory,
  FacilityServiceItem,
  OperatingHourEntry,
} from '../../types/facility';

const CATEGORIES: readonly { value: FacilityCategory; label: string }[] = [
  { value: 'HOSPITAL', label: 'Hospital / Clinic' },
  { value: 'RATION_SHOP', label: 'Ration Distribution Shop' },
  { value: 'GOVERNMENT_OFFICE', label: 'Government / Municipal Office' },
  { value: 'RTO', label: 'RTO / Transport Office' },
  { value: 'SERVICE_CENTER', label: 'Public Service Center' },
  { value: 'OTHER', label: 'Other' },
];

const DAYS: readonly DayOfWeek[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];

function defaultSchedule(): OperatingHourEntry[] {
  return DAYS.map((day) => ({
    dayOfWeek: day,
    openingTime: day === 'SUNDAY' ? null : '09:00',
    closingTime: day === 'SUNDAY' ? null : '17:00',
    isClosed: day === 'SUNDAY',
  }));
}

export function OfficerFacilitiesPage() {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [selectedFacility, setSelectedFacility] = useState<Facility | null>(null);
  const [services, setServices] = useState<FacilityServiceItem[]>([]);
  const [hours, setHours] = useState<OperatingHourEntry[]>(defaultSchedule());

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Facility form
  const [name, setName] = useState('');
  const [category, setCategory] = useState<FacilityCategory>('HOSPITAL');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');

  // Service form
  const [serviceName, setServiceName] = useState('');
  const [serviceDesc, setServiceDesc] = useState('');
  const [avgMinutes, setAvgMinutes] = useState('10');
  const [dailyCap, setDailyCap] = useState('50');

  async function loadFacilities() {
    setLoading(true);
    try {
      const list = await facilityService.listOfficerFacilities();
      setFacilities(list);
    } catch {
      setError('Unable to load your facilities.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadFacilities();
  }, []);

  async function loadFacilityConfig(facility: Facility) {
    setSelectedFacility(facility);
    setError(null);
    if (facility.approvalStatus !== 'APPROVED') {
      setServices([]);
      setHours(defaultSchedule());
      return;
    }

    try {
      const [svcList, savedHours] = await Promise.all([
        facilityService.listFacilityServices(facility.id),
        facilityService.getOperatingHours(facility.id),
      ]);
      setServices(svcList);
      setHours(savedHours.length === 7 ? savedHours : defaultSchedule());
    } catch {
      setError('Failed to load services or operating hours.');
    }
  }

  async function handleSubmitFacility(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);

    try {
      await facilityService.registerFacility({
        name,
        category,
        description: description.trim() || undefined,
        address,
        city,
        state,
        postalCode,
        latitude: latitude.trim() ? Number(latitude) : undefined,
        longitude: longitude.trim() ? Number(longitude) : undefined,
      });

      setSuccess('Facility submitted for administrator approval.');
      setName('');
      setDescription('');
      setAddress('');
      setCity('');
      setState('');
      setPostalCode('');
      setLatitude('');
      setLongitude('');
      await loadFacilities();
    } catch {
      setError('Failed to submit facility registration.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddService(e: FormEvent) {
    e.preventDefault();
    if (!selectedFacility) return;
    setError(null);
    setSuccess(null);

    try {
      await facilityService.createService(selectedFacility.id, {
        name: serviceName,
        description: serviceDesc.trim() || undefined,
        averageServiceMinutes: Number(avgMinutes),
        dailyCapacity: Number(dailyCap),
      });
      setServiceName('');
      setServiceDesc('');
      setSuccess('Service added.');
      await loadFacilityConfig(selectedFacility);
    } catch {
      setError('Failed to add service.');
    }
  }

  async function handleDeactivateService(serviceId: string) {
    if (!selectedFacility) return;
    setError(null);
    try {
      await facilityService.deactivateService(serviceId);
      setSuccess('Service deactivated.');
      await loadFacilityConfig(selectedFacility);
    } catch {
      setError('Failed to deactivate service.');
    }
  }

  async function handleSaveHours(e: FormEvent) {
    e.preventDefault();
    if (!selectedFacility) return;
    setError(null);
    setSuccess(null);

    try {
      const saved = await facilityService.saveOperatingHours(selectedFacility.id, hours);
      setHours(saved);
      setSuccess('Weekly operating hours saved.');
    } catch {
      setError('Failed to save operating hours. Check opening/closing times.');
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="mx-auto max-w-6xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white">Officer Facility Management</h1>
              <p className="text-sm text-slate-400">
                Register facilities, manage approved services, and configure operating hours
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <NotificationBell />
            <Link
              to="/officer/queues"
              className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-sky-400 transition"
            >
              Queue Dashboard
            </Link>
          </div>
        </header>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-300">
            {success}
          </div>
        )}

        <div className="grid gap-8 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-lg font-semibold text-white">Register a Facility</h2>
            <p className="mt-1 text-xs text-slate-400">
              All new registrations start as PENDING until reviewed by an Administrator.
            </p>

            <form onSubmit={handleSubmitFacility} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300">Facility Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FacilityCategory)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">Street Address</label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="City"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="State"
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  required
                  pattern="\d{6}"
                  placeholder="PIN (6 digits)"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  step="any"
                  placeholder="Latitude (optional)"
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Longitude (optional)"
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-sky-500 py-2.5 text-sm font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50 transition"
              >
                {submitting ? 'Submitting...' : 'Submit Facility Registration'}
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-lg font-semibold text-white">My Facilities & Assignments</h2>
            <p className="mt-1 text-xs text-slate-400">
              Select an APPROVED facility to manage services and weekly hours.
            </p>
            {loading ? (
              <p className="mt-4 text-sm text-slate-400">Loading facilities...</p>
            ) : facilities.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">No facilities yet.</p>
            ) : (
              <div className="mt-4 space-y-3">
                {facilities.map((facility) => (
                  <button
                    key={facility.id}
                    type="button"
                    onClick={() => void loadFacilityConfig(facility)}
                    className={`w-full text-left rounded-xl border p-4 transition ${
                      selectedFacility?.id === facility.id
                        ? 'border-sky-500 bg-slate-950'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-medium text-white">{facility.name}</h3>
                        <p className="text-xs text-slate-400">
                          {facility.category} · {facility.city}, {facility.state}
                        </p>
                      </div>
                      <StatusBadge status={facility.approvalStatus} />
                    </div>
                    {facility.approvalStatus === 'REJECTED' && facility.rejectionReason && (
                      <div className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-200">
                        Rejection reason: {facility.rejectionReason}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {selectedFacility?.approvalStatus === 'APPROVED' && (
          <div className="grid gap-8 lg:grid-cols-2 border-t border-slate-800 pt-8">
            <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
              <h2 className="text-lg font-semibold text-white">
                Services — {selectedFacility.name}
              </h2>

              <form onSubmit={handleAddService} className="space-y-3 border-b border-slate-800 pb-4">
                <input
                  type="text"
                  required
                  placeholder="Service name (e.g. General OPD)"
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  placeholder="Description (optional)"
                  value={serviceDesc}
                  onChange={(e) => setServiceDesc(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="number"
                    min={1}
                    required
                    placeholder="Avg minutes"
                    value={avgMinutes}
                    onChange={(e) => setAvgMinutes(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                  <input
                    type="number"
                    min={1}
                    required
                    placeholder="Daily capacity"
                    value={dailyCap}
                    onChange={(e) => setDailyCap(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-sky-400"
                >
                  <Plus className="h-4 w-4" />
                  Add Service
                </button>
              </form>

              <div className="space-y-2">
                {services.map((svc) => (
                  <div
                    key={svc.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-sm"
                  >
                    <div>
                      <p className="font-medium text-white">
                        {svc.name}{' '}
                        {!svc.isActive && (
                          <span className="text-xs text-rose-400">(Inactive)</span>
                        )}
                      </p>
                      <p className="text-xs text-slate-400">
                        {svc.averageServiceMinutes} min/citizen · {svc.dailyCapacity}/day
                      </p>
                    </div>
                    {svc.isActive && (
                      <button
                        type="button"
                        onClick={() => void handleDeactivateService(svc.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/15"
                      >
                        <PowerOff className="h-3.5 w-3.5" />
                        Deactivate
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
              <h2 className="text-lg font-semibold text-white">Weekly Operating Hours</h2>
              <form onSubmit={handleSaveHours} className="mt-4 space-y-2.5">
                {hours.map((entry, idx) => (
                  <div
                    key={entry.dayOfWeek}
                    className="grid grid-cols-12 items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <span className="col-span-4 font-medium text-slate-200">
                      {entry.dayOfWeek}
                    </span>
                    <label className="col-span-2 flex items-center gap-1 text-slate-400">
                      <input
                        type="checkbox"
                        checked={entry.isClosed}
                        onChange={(e) => {
                          const next = [...hours];
                          next[idx] = {
                            ...entry,
                            isClosed: e.target.checked,
                            openingTime: e.target.checked ? null : entry.openingTime ?? '09:00',
                            closingTime: e.target.checked ? null : entry.closingTime ?? '17:00',
                          };
                          setHours(next);
                        }}
                      />
                      Closed
                    </label>
                    <input
                      type="time"
                      disabled={entry.isClosed}
                      value={entry.openingTime ?? ''}
                      onChange={(e) => {
                        const next = [...hours];
                        next[idx] = { ...entry, openingTime: e.target.value };
                        setHours(next);
                      }}
                      className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white disabled:opacity-40"
                    />
                    <input
                      type="time"
                      disabled={entry.isClosed}
                      value={entry.closingTime ?? ''}
                      onChange={(e) => {
                        const next = [...hours];
                        next[idx] = { ...entry, closingTime: e.target.value };
                        setHours(next);
                      }}
                      className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white disabled:opacity-40"
                    />
                  </div>
                ))}
                <button
                  type="submit"
                  className="mt-3 w-full rounded-lg bg-emerald-500 py-2 text-sm font-medium text-slate-950 hover:bg-emerald-400"
                >
                  Save Operating Hours
                </button>
              </form>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

function StatusBadge({ status }: { status: Facility['approvalStatus'] }) {
  if (status === 'APPROVED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" />
        APPROVED
      </span>
    );
  }
  if (status === 'REJECTED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-300">
        <XCircle className="h-3.5 w-3.5" />
        REJECTED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-300">
      <Clock className="h-3.5 w-3.5" />
      PENDING
    </span>
  );
}
