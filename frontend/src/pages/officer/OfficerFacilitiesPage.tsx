import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Plus, PowerOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDemo } from '../../context/DemoContext';
import { PortalLayout } from '../../layouts/PortalLayout';
import {
  ErrorState,
  LoadingSkeleton,
  StatusBadge,
} from '../../components/ui/SharedUI';
import { FacilityQrCard } from '../../components/qr/FacilityQrCard';
import { facilityService } from '../../services/facilityService';
import { queueService } from '../../services/queueService';
import type { QueueRecord } from '../../types/queue';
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
  const { isDemoMode } = useAuth();
  const { state: demoState, registerFacilityDemo } = useDemo();

  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [selectedFacility, setSelectedFacility] = useState<Facility | null>(null);
  const [services, setServices] = useState<FacilityServiceItem[]>([]);
  const [serviceQueues, setServiceQueues] = useState<Record<string, QueueRecord | null>>({});
  const [queueActionBusy, setQueueActionBusy] = useState<string | null>(null);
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
  const [hasIndoorWaiting, setHasIndoorWaiting] = useState(false);
  const [dynamicCategories, setDynamicCategories] = useState<Array<{ value: string; label: string }>>([]);

  // Service form
  const [serviceName, setServiceName] = useState('');
  const [serviceDesc, setServiceDesc] = useState('');
  const [avgMinutes, setAvgMinutes] = useState('10');
  const [dailyCap, setDailyCap] = useState('50');

  const loadFacilities = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (isDemoMode) {
      setFacilities(demoState.facilities);
      setDynamicCategories(
        demoState.categories
          .filter((c) => c.isActive)
          .map((c) => ({ value: c.code, label: c.displayName }))
      );
      setLoading(false);
      return;
    }
    try {
      const [list, cats] = await Promise.all([
        facilityService.listOfficerFacilities(),
        facilityService.listPublicCategories().catch(() => []),
      ]);
      setFacilities(list);
      if (cats.length > 0) {
        setDynamicCategories(cats.map((c) => ({ value: c.code, label: c.displayName })));
      }
    } catch {
      setError('Unable to load your facilities.');
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, demoState.facilities]);

  useEffect(() => {
    void loadFacilities();
  }, [loadFacilities]);

  async function loadFacilityConfig(facility: Facility) {
    setSelectedFacility(facility);
    setError(null);
    if (facility.approvalStatus !== 'APPROVED') {
      setServices([]);
      setHours(defaultSchedule());
      return;
    }

    if (isDemoMode) {
      setServices(demoState.services.filter((s) => s.facilityId === facility.id));
      setHours(defaultSchedule());
      return;
    }

    try {
      const [svcList, hrList] = await Promise.all([
        facilityService.listFacilityServices(facility.id),
        facilityService.getOperatingHours(facility.id),
      ]);
      setServices(svcList);
      setHours(hrList.length === 7 ? hrList : defaultSchedule());

      const qEntries = await Promise.all(
        svcList
          .filter((s) => s.isActive)
          .map(async (s) => {
            try {
              const res = await queueService.getTodayQueue(s.id);
              return [s.id, res.queue] as const;
            } catch {
              return [s.id, null] as const;
            }
          })
      );
      const qMap: Record<string, QueueRecord | null> = {};
      for (const [sid, q] of qEntries) {
        qMap[sid] = q;
      }
      setServiceQueues(qMap);
    } catch {
      setError('Unable to load services or operating hours for this facility.');
    }
  }

  async function handleSubmitFacility(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);

    if (isDemoMode) {
      registerFacilityDemo({
        name,
        category,
        address,
        city,
        state,
        postalCode,
        description: description || undefined,
      });
      setSuccess('Facility registration submitted for admin approval (Demo).');
      setName('');
      setDescription('');
      setAddress('');
      setCity('');
      setState('');
      setPostalCode('');
      setSubmitting(false);
      return;
    }

    try {
      await facilityService.registerFacility({
        name,
        category,
        description: description || undefined,
        address,
        city,
        state,
        postalCode,
        latitude: latitude ? Number(latitude) : undefined,
        longitude: longitude ? Number(longitude) : undefined,
        hasIndoorWaiting,
      });
      setSuccess('Facility registration submitted for government admin approval.');
      setName('');
      setDescription('');
      setAddress('');
      setCity('');
      setState('');
      setPostalCode('');
      setLatitude('');
      setLongitude('');
      setHasIndoorWaiting(false);
      await loadFacilities();
    } catch (err: unknown) {
      const msg =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          'string'
          ? (err as { response: { data: { message: string } } }).response.data.message
          : 'Failed to submit facility registration.';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddService(e: FormEvent) {
    e.preventDefault();
    if (!selectedFacility) return;
    if (isDemoMode) {
      setSuccess('Service configuration is pre-populated in Demo Mode.');
      return;
    }
    setError(null);
    setSuccess(null);

    try {
      await facilityService.createService(selectedFacility.id, {
        name: serviceName,
        description: serviceDesc || undefined,
        averageServiceMinutes: Number(avgMinutes),
        dailyCapacity: Number(dailyCap),
      });
      setServiceName('');
      setServiceDesc('');
      setSuccess('Service added.');
      await loadFacilityConfig(selectedFacility);
    } catch (err: unknown) {
      const msg =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          'string'
          ? (err as { response: { data: { message: string } } }).response.data.message
          : 'Unable to create service.';
      setError(msg);
    }
  }

  async function handleDeactivateService(serviceId: string) {
    if (!selectedFacility || isDemoMode) return;
    setError(null);
    try {
      await facilityService.deactivateService(serviceId);
      setSuccess('Service deactivated.');
      await loadFacilityConfig(selectedFacility);
    } catch {
      setError('Unable to deactivate service.');
    }
  }

  async function handleActivateService(serviceId: string) {
    if (!selectedFacility || isDemoMode) return;
    setError(null);
    setSuccess(null);
    setQueueActionBusy(serviceId);
    try {
      await facilityService.updateService(serviceId, { isActive: true });
      try {
        await queueService.openTodayQueue(serviceId);
        setSuccess('Service activated and today’s queue opened.');
      } catch {
        setSuccess('Service activated.');
      }
      await loadFacilityConfig(selectedFacility);
    } catch {
      setError('Unable to activate service.');
    } finally {
      setQueueActionBusy(null);
    }
  }

  async function handleQuickQueueAction(
    serviceId: string,
    action: 'OPEN' | 'PAUSE' | 'RESUME' | 'CLOSE',
    queueId?: string
  ) {
    if (isDemoMode || !selectedFacility) return;
    setError(null);
    setSuccess(null);
    setQueueActionBusy(serviceId);
    try {
      let updated: QueueRecord;
      if (action === 'OPEN') {
        updated = await queueService.openTodayQueue(serviceId);
        setSuccess('Today’s queue opened. Citizens can now book tokens.');
      } else if (action === 'PAUSE' && queueId) {
        updated = await queueService.pauseQueue(queueId);
        setSuccess('Queue paused.');
      } else if (action === 'RESUME' && queueId) {
        updated = await queueService.resumeQueue(queueId);
        setSuccess('Queue resumed.');
      } else if (action === 'CLOSE' && queueId) {
        updated = await queueService.closeQueue(queueId);
        setSuccess('Queue closed for today.');
      } else {
        return;
      }
      setServiceQueues((prev) => ({ ...prev, [serviceId]: updated }));
    } catch {
      setError('Unable to update queue status right now.');
    } finally {
      setQueueActionBusy(null);
    }
  }

  async function handleSaveHours(e: FormEvent) {
    e.preventDefault();
    if (!selectedFacility) return;
    if (isDemoMode) {
      setSuccess('Operating hours saved in Demo Mode.');
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      const saved = await facilityService.saveOperatingHours(selectedFacility.id, hours);
      setHours(saved);
      setSuccess('Weekly operating hours saved.');
    } catch (err: unknown) {
      const data =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as {
              response?: {
                data?: {
                  message?: string;
                  error?: { details?: Array<{ field?: string; message?: string }> };
                };
              };
            }).response?.data
          : undefined;
      const details = data?.error?.details;
      const formattedDetails = Array.isArray(details)
        ? details
            .map((d) => (d.field && d.field !== 'body' ? `${d.field}: ${d.message}` : d.message))
            .filter(Boolean)
            .join('; ')
        : '';
      setError(formattedDetails || data?.message || 'Unable to save operating hours.');
    }
  }

  function updateHour(index: number, patch: Partial<OperatingHourEntry>) {
    setHours((prev) => prev.map((entry, idx) => (idx === index ? { ...entry, ...patch } : entry)));
  }

  return (
    <PortalLayout
      title="Officer Facility Management"
      subtitle="Register public facilities, configure services, and set weekly operating hours"
    >
      <div className="space-y-6">
        <div className="flex justify-end">
          <Link
            to="/officer/queues"
            className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 transition"
          >
            Open Queue Dashboard →
          </Link>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadFacilities()} />}
        {success && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            {success}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Facility Registration Form */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold text-slate-900">Register a Public Facility</h2>
            <p className="mt-1 text-xs text-slate-500">
              All new facility registrations enter PENDING status for admin approval.
            </p>

            <form onSubmit={handleSubmitFacility} className="mt-4 space-y-3">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Facility name"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as FacilityCategory)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {(dynamicCategories.length > 0 ? dynamicCategories : CATEGORIES).map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short description (optional)"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              />
              <input
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street address"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="City"
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
                <input
                  type="text"
                  required
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  placeholder="State"
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
                <input
                  type="text"
                  required
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  placeholder="PIN (6 digits)"
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  step="any"
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  placeholder="Latitude (optional)"
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
                <input
                  type="number"
                  step="any"
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  placeholder="Longitude (optional)"
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasIndoorWaiting}
                  onChange={(e) => setHasIndoorWaiting(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Facility has sheltered indoor waiting area</span>
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : 'Submit Facility Request'}
              </button>
            </form>
          </section>

          {/* My Facilities List */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold text-slate-900">My Facilities</h2>
            {loading ? (
              <div className="mt-4">
                <LoadingSkeleton rows={2} />
              </div>
            ) : facilities.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No facilities registered yet.</p>
            ) : (
              <div className="mt-4 space-y-3">
                {facilities.map((fac) => (
                  <button
                    key={fac.id}
                    type="button"
                    onClick={() => void loadFacilityConfig(fac)}
                    className={`w-full text-left rounded-xl border p-4 transition ${
                      selectedFacility?.id === fac.id
                        ? 'border-teal-600 bg-teal-50/40'
                        : 'border-slate-200 bg-[#f8faf9] hover:border-teal-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">{fac.name}</p>
                        <p className="text-xs text-slate-500">
                          {fac.category} · {fac.city}, {fac.state}
                        </p>
                      </div>
                      <StatusBadge status={fac.approvalStatus} />
                    </div>
                    {fac.approvalStatus === 'REJECTED' && fac.rejectionReason && (
                      <p className="mt-2 text-xs text-rose-700">Reason: {fac.rejectionReason}</p>
                    )}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Service & Operating Hours Configuration */}
        {selectedFacility && selectedFacility.approvalStatus === 'APPROVED' && (
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
              <h2 className="text-lg font-bold text-slate-900">
                Services — {selectedFacility.name}
              </h2>

              <form onSubmit={handleAddService} className="space-y-3 border-b border-slate-100 pb-4">
                <input
                  type="text"
                  required
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  placeholder="Service name (e.g. General OPD)"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
                <input
                  type="text"
                  value={serviceDesc}
                  onChange={(e) => setServiceDesc(e.target.value)}
                  placeholder="Description (optional)"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="number"
                    min={1}
                    max={480}
                    required
                    value={avgMinutes}
                    onChange={(e) => setAvgMinutes(e.target.value)}
                    placeholder="Avg minutes"
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    required
                    value={dailyCap}
                    onChange={(e) => setDailyCap(e.target.value)}
                    placeholder="Daily capacity"
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  <Plus className="h-4 w-4" />
                  Add Service
                </button>
              </form>

              <div className="space-y-2">
                {services.length === 0 ? (
                  <p className="text-xs text-slate-500">No services configured yet.</p>
                ) : (
                  services.map((svc) => {
                    const q = serviceQueues[svc.id] ?? null;
                    const qStatus = q ? q.status : 'CLOSED';
                    const isBusy = queueActionBusy === svc.id;
                    return (
                      <div
                        key={svc.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#f8faf9] p-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-semibold text-slate-900">{svc.name}</p>
                            {svc.isActive && <StatusBadge status={qStatus} />}
                          </div>
                          <p className="text-slate-600">
                            {svc.averageServiceMinutes}m avg · Capacity {svc.dailyCapacity}/day ·{' '}
                            {svc.isActive ? 'Active' : 'Inactive'}
                          </p>
                        </div>
                        {svc.isActive && !isDemoMode && (
                          <div className="flex flex-wrap items-center gap-2">
                            {(!q || q.status === 'CLOSED') && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickQueueAction(svc.id, 'OPEN')}
                                className="inline-flex min-h-[36px] items-center rounded-lg bg-teal-700 px-3 py-1 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                              >
                                {isBusy ? 'Updating...' : 'Open Queue'}
                              </button>
                            )}
                            {q?.status === 'OPEN' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleQuickQueueAction(svc.id, 'PAUSE', q.id)
                                  }
                                  className="inline-flex min-h-[36px] items-center rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                                >
                                  Pause
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleQuickQueueAction(svc.id, 'CLOSE', q.id)
                                  }
                                  className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                                >
                                  Close
                                </button>
                              </>
                            )}
                            {q?.status === 'PAUSED' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleQuickQueueAction(svc.id, 'RESUME', q.id)
                                  }
                                  className="inline-flex min-h-[36px] items-center rounded-lg bg-teal-700 px-3 py-1 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                                >
                                  Resume
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleQuickQueueAction(svc.id, 'CLOSE', q.id)
                                  }
                                  className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                                >
                                  Close
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeactivateService(svc.id)}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-300 px-2.5 py-1 text-rose-700 hover:bg-rose-50"
                            >
                              <PowerOff className="h-3.5 w-3.5" />
                              Deactivate
                            </button>
                          </div>
                        )}
                        {!svc.isActive && !isDemoMode && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleActivateService(svc.id)}
                            className="inline-flex min-h-[36px] items-center rounded-lg bg-teal-700 px-3 py-1 font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                          >
                            {isBusy ? 'Starting...' : 'Activate & Start Service'}
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
              <div className="flex items-center gap-2">
                <Clock className="h-5 w-5 text-teal-700" />
                <h2 className="text-lg font-bold text-slate-900">Weekly Operating Hours</h2>
              </div>

              <form onSubmit={handleSaveHours} className="space-y-2.5">
                {hours.map((entry, idx) => (
                  <div
                    key={entry.dayOfWeek}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#f8faf9] px-3 py-2 text-xs"
                  >
                    <span className="w-24 font-semibold text-slate-800">{entry.dayOfWeek}</span>
                    <label className="flex items-center gap-1.5 text-slate-700">
                      <input
                        type="checkbox"
                        checked={entry.isClosed}
                        onChange={(e) =>
                          updateHour(idx, {
                            isClosed: e.target.checked,
                            openingTime: e.target.checked ? null : entry.openingTime ?? '09:00',
                            closingTime: e.target.checked ? null : entry.closingTime ?? '17:00',
                          })
                        }
                      />
                      Closed
                    </label>
                    {!entry.isClosed && (
                      <div className="flex items-center gap-2">
                        <input
                          type="time"
                          value={(entry.openingTime ?? '09:00').slice(0, 5)}
                          onChange={(e) => updateHour(idx, { openingTime: e.target.value })}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-900"
                        />
                        <span>to</span>
                        <input
                          type="time"
                          value={(entry.closingTime ?? '17:00').slice(0, 5)}
                          onChange={(e) => updateHour(idx, { closingTime: e.target.value })}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-900"
                        />
                      </div>
                    )}
                  </div>
                ))}
                <button
                  type="submit"
                  className="mt-2 min-h-[44px] w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  Save Operating Hours
                </button>
              </form>
            </section>
          </div>
        )}

        {selectedFacility && selectedFacility.approvalStatus === 'APPROVED' && (
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-slate-900">
              Facility &amp; Service QR Codes (For Citizen Scanning)
            </h2>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              <FacilityQrCard
                facilityId={selectedFacility.id}
                facilityName={selectedFacility.name}
              />
              {services
                .filter((s) => s.isActive)
                .map((svc) => (
                  <FacilityQrCard
                    key={svc.id}
                    facilityId={selectedFacility.id}
                    facilityName={selectedFacility.name}
                    serviceId={svc.id}
                    serviceName={svc.name}
                  />
                ))}
            </div>
          </section>
        )}
      </div>
    </PortalLayout>
  );
}
