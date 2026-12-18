import { useCallback, useEffect, useState } from 'react';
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
  StatusBadge,
} from '../../components/ui/SharedUI';
import {
  adminService,
  type AdminDashboardStats,
  type AdminOfficer,
  type AdminQueueOverview,
  type AuditLogItem,
} from '../../services/adminService';
import { facilityService } from '../../services/facilityService';
import type { Facility, FacilityApprovalStatus, ServiceCategoryItem } from '../../types/facility';

type AdminTab = 'overview' | 'facilities' | 'officers' | 'queues' | 'categories' | 'audit';

export function AdminFacilitiesPage() {
  const { isDemoMode } = useAuth();
  const {
    state: demoState,
    approveFacilityDemo,
    rejectFacilityDemo,
    createCategoryDemo,
    updateCategoryDemo,
  } = useDemo();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilityFilter, setFacilityFilter] = useState<FacilityApprovalStatus>('PENDING');
  const [selectedFacility, setSelectedFacility] = useState<Facility | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  const [officers, setOfficers] = useState<AdminOfficer[]>([]);
  const [officerRejectReason, setOfficerRejectReason] = useState('');
  const [queues, setQueues] = useState<AdminQueueOverview[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [categories, setCategories] = useState<ServiceCategoryItem[]>([]);
  const [newCatCode, setNewCatCode] = useState('');
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);

    if (isDemoMode) {
      const facs = demoState.facilities;
      const approved = facs.filter((f) => f.approvalStatus === 'APPROVED').length;
      const pending = facs.filter((f) => f.approvalStatus === 'PENDING').length;
      const rejected = facs.filter((f) => f.approvalStatus === 'REJECTED').length;
      setFacilities(facs);
      setStats({
        facilities: { total: facs.length, approved, pending, rejected },
        officers: { active: 1, pendingOrInactive: 0 },
        queues: {
          open: Object.values(demoState.queues).filter((q) => q.status === 'OPEN').length,
          paused: Object.values(demoState.queues).filter((q) => q.status === 'PAUSED').length,
          closed: Object.values(demoState.queues).filter((q) => q.status === 'CLOSED').length,
        },
        todaysTokens: demoState.tokens.length,
        dailyTokenActivity: [
          { date: 'Today (Demo)', count: demoState.tokens.length },
        ],
      });
      setOfficers([
        {
          id: 'demo-officer-1',
          cognitoSub: 'demo-officer-sub',
          fullName: 'Priya Thakur (Demo Officer)',
          email: 'officer.demo@queuemitra.local',
          phone: '+919816000002',
          role: 'OFFICER',
          isActive: true,
          assignedFacilitiesCount: approved,
          createdAt: new Date().toISOString(),
        },
      ]);
      setQueues(
        Object.values(demoState.queues).map((q) => {
          const svc = demoState.services.find((s) => s.id === q.serviceId);
          const fac = facs.find((f) => f.id === svc?.facilityId);
          return {
            queueId: q.queueId,
            facilityId: fac?.id ?? '',
            facilityName: fac?.name ?? 'Demo Facility',
            facilityCity: fac?.city ?? 'Shimla',
            serviceId: q.serviceId,
            serviceName: svc?.name ?? 'Service',
            queueDate: 'Today',
            status: q.status,
            currentTokenNumber: q.currentTokenNumber,
            waitingCount: demoState.tokens.filter(
              (t) => t.queueId === q.queueId && (t.status === 'BOOKED' || t.status === 'ARRIVED')
            ).length,
            completedCount: demoState.tokens.filter(
              (t) => t.queueId === q.queueId && t.status === 'COMPLETED'
            ).length,
            averageServiceMinutes: svc?.averageServiceMinutes ?? 10,
          };
        })
      );
      setAuditLogs([
        {
          id: 'demo-audit-1',
          actorUserId: 'demo-admin-1',
          actorName: 'Rajesh Verma (Demo Admin)',
          actorRole: 'ADMIN',
          action: 'DEMO_MODE_INITIALIZED',
          entityType: 'SYSTEM',
          entityId: null,
          metadata: {},
          createdAt: new Date().toISOString(),
        },
      ]);
      setLoading(false);
      return;
    }

    try {
      const [dash, facList, offList, qList, logRes, catList] = await Promise.all([
        adminService.getDashboard(),
        facilityService.listAdminFacilities(),
        adminService.listOfficers(),
        adminService.listPlatformQueues(),
        adminService.listAuditLogs({
          action: auditActionFilter.trim() || undefined,
          page: 1,
          limit: 25,
        }),
        adminService.listCategories().catch(() => []),
      ]);
      setStats(dash);
      setFacilities(facList);
      setOfficers(offList);
      setQueues(qList);
      setAuditLogs(logRes.logs);
      setCategories(catList);
    } catch {
      setError('Failed to load admin oversight data.');
    } finally {
      setLoading(false);
    }
  }, [auditActionFilter, isDemoMode, demoState.facilities, demoState.queues, demoState.services, demoState.tokens]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleApproveFacility(id: string) {
    if (!window.confirm('Approve this facility?')) return;
    setError(null);
    setSuccess(null);

    if (isDemoMode) {
      approveFacilityDemo(id);
      setSelectedFacility((prev) =>
        prev ? { ...prev, approvalStatus: 'APPROVED', rejectionReason: null } : null
      );
      setSuccess('Facility approved.');
      return;
    }

    try {
      const updated = await facilityService.approveFacility(id);
      setSelectedFacility(updated);
      setSuccess('Facility approved.');
      await loadData();
    } catch {
      setError('Unable to approve facility.');
    }
  }

  async function handleRejectFacility(id: string) {
    if (rejectionReason.trim().length < 5) {
      setError('Provide a rejection reason of at least 5 characters.');
      return;
    }
    if (!window.confirm('Reject this facility?')) return;
    setError(null);
    setSuccess(null);

    if (isDemoMode) {
      rejectFacilityDemo(id, rejectionReason.trim());
      setSelectedFacility((prev) =>
        prev ? { ...prev, approvalStatus: 'REJECTED', rejectionReason: rejectionReason.trim() } : null
      );
      setRejectionReason('');
      setSuccess('Facility rejected.');
      return;
    }

    try {
      const updated = await facilityService.rejectFacility(id, rejectionReason.trim());
      setSelectedFacility(updated);
      setRejectionReason('');
      setSuccess('Facility rejected.');
      await loadData();
    } catch {
      setError('Unable to reject facility.');
    }
  }

  async function handleApproveOfficer(officer: AdminOfficer) {
    if (!window.confirm('Approve this officer and assign OFFICER permissions?')) return;
    if (isDemoMode) {
      setSuccess('Officer approved.');
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      await adminService.approveOfficer(officer.id, officer.email);
      setSuccess('Officer approved.');
      await loadData();
    } catch {
      setError('Unable to approve officer.');
    }
  }

  async function handleRejectOfficer(id: string) {
    if (officerRejectReason.trim().length < 5) {
      setError('Provide a rejection reason of at least 5 characters.');
      return;
    }
    if (!window.confirm('Reject this officer registration?')) return;
    if (isDemoMode) {
      setSuccess('Officer registration rejected.');
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      await adminService.rejectOfficer(id, officerRejectReason.trim());
      setOfficerRejectReason('');
      setSuccess('Officer registration rejected.');
      await loadData();
    } catch {
      setError('Unable to reject officer.');
    }
  }

  async function handleToggleOfficer(officer: AdminOfficer) {
    const nextActive = !officer.isActive;
    if (
      !window.confirm(
        `${nextActive ? 'Activate' : 'Deactivate'} officer ${officer.fullName}?`
      )
    ) {
      return;
    }
    if (isDemoMode) {
      setSuccess(`Officer ${nextActive ? 'activated' : 'deactivated'}.`);
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      await adminService.updateOfficerStatus(officer.id, nextActive, officer.email);
      setSuccess(`Officer ${nextActive ? 'activated' : 'deactivated'}.`);
      await loadData();
    } catch {
      setError('Unable to update officer status.');
    }
  }

  const visibleFacilities = facilities.filter((f) => f.approvalStatus === facilityFilter);

  const facilityChartData = stats
    ? [
        { name: 'Approved', count: stats.facilities.approved },
        { name: 'Pending', count: stats.facilities.pending },
        { name: 'Rejected', count: stats.facilities.rejected },
      ]
    : [];

  return (
    <PortalLayout
      title="Government Admin Oversight"
      subtitle="Manage facilities, officers, live queues, and immutable audit logs"
    >
      <div className="space-y-6">
        <nav className="flex flex-wrap gap-2">
          {(
            [
              ['overview', 'Overview'],
              ['facilities', 'Facilities'],
              ['officers', 'Officers'],
              ['queues', 'Live Queues'],
              ['categories', 'Categories'],
              ['audit', 'Audit Logs'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`min-h-[44px] rounded-xl px-4 py-2 text-sm font-semibold transition ${
                tab === key
                  ? 'bg-teal-700 text-white shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {error && <ErrorState message={error} onRetry={() => void loadData()} />}
        {success && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            {success}
          </div>
        )}

        {loading ? (
          <LoadingSkeleton rows={3} />
        ) : (
          <>
            {tab === 'overview' && stats && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <StatCard label="Total Facilities" value={stats.facilities.total} />
                  <StatCard label="Approved Facilities" value={stats.facilities.approved} accent="emerald" />
                  <StatCard label="Pending Facilities" value={stats.facilities.pending} accent="amber" />
                  <StatCard label="Rejected Facilities" value={stats.facilities.rejected} />
                  <StatCard label="Active Officers" value={stats.officers.active} accent="emerald" />
                  <StatCard
                    label="Pending/Inactive Officers"
                    value={stats.officers.pendingOrInactive}
                    accent="amber"
                  />
                  <StatCard label="Today's Tokens" value={stats.todaysTokens} />
                  <StatCard label="Open Queues" value={stats.queues.open} />
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                    <h2 className="mb-4 text-sm font-bold text-slate-900">
                      Facility Approval Status
                    </h2>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={facilityChartData}>
                          <XAxis dataKey="name" stroke="#475569" fontSize={12} />
                          <YAxis allowDecimals={false} stroke="#475569" fontSize={12} />
                          <Tooltip />
                          <Bar dataKey="count" fill="#0f766e" radius={[6, 6, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </section>

                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                    <h2 className="mb-4 text-sm font-bold text-slate-900">
                      Daily Token Activity
                    </h2>
                    {stats.dailyTokenActivity.length === 0 ? (
                      <p className="text-sm text-slate-500">No recent token activity.</p>
                    ) : (
                      <div className="h-56 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={stats.dailyTokenActivity}>
                            <XAxis dataKey="date" stroke="#475569" fontSize={11} />
                            <YAxis allowDecimals={false} stroke="#475569" fontSize={12} />
                            <Tooltip />
                            <Bar dataKey="count" fill="#d97706" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {tab === 'facilities' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  {(['PENDING', 'APPROVED', 'REJECTED'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setFacilityFilter(s);
                        setSelectedFacility(null);
                      }}
                      className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                        facilityFilter === s
                          ? 'bg-teal-700 text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-2.5">
                    {visibleFacilities.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        No {facilityFilter.toLowerCase()} facilities.
                      </p>
                    ) : (
                      visibleFacilities.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setSelectedFacility(f)}
                          className={`w-full rounded-xl border p-4 text-left transition ${
                            selectedFacility?.id === f.id
                              ? 'border-teal-600 bg-teal-50/40'
                              : 'border-slate-200 bg-[#f8faf9] hover:border-teal-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-slate-900">{f.name}</p>
                            <StatusBadge status={f.approvalStatus} />
                          </div>
                          <p className="mt-1 text-xs text-slate-600">
                            {f.category} · {f.city}, {f.state}
                          </p>
                        </button>
                      ))
                    )}
                  </section>

                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    {!selectedFacility ? (
                      <p className="text-sm text-slate-500">Select a facility to inspect.</p>
                    ) : (
                      <div className="space-y-3 text-sm">
                        <h3 className="text-lg font-bold text-slate-900">{selectedFacility.name}</h3>
                        <p className="text-xs font-semibold text-teal-700">
                          {selectedFacility.category}
                        </p>
                        <p className="text-slate-600">
                          {selectedFacility.address}, {selectedFacility.city},{' '}
                          {selectedFacility.state} - {selectedFacility.postalCode}
                        </p>
                        {selectedFacility.rejectionReason && (
                          <p className="text-xs font-medium text-rose-700">
                            Rejection Reason: {selectedFacility.rejectionReason}
                          </p>
                        )}
                        {selectedFacility.approvalStatus === 'PENDING' && (
                          <div className="space-y-3 border-t border-slate-200 pt-3">
                            <button
                              type="button"
                              onClick={() => void handleApproveFacility(selectedFacility.id)}
                              className="min-h-[44px] w-full rounded-xl bg-emerald-600 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                            >
                              Approve Facility
                            </button>
                            <textarea
                              rows={2}
                              value={rejectionReason}
                              onChange={(e) => setRejectionReason(e.target.value)}
                              placeholder="Rejection reason (min 5 chars)..."
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() => void handleRejectFacility(selectedFacility.id)}
                              className="min-h-[44px] w-full rounded-xl border border-rose-300 bg-rose-50 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              Reject Facility
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {tab === 'officers' && (
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-bold text-slate-900">Officer Accounts</h2>
                  <input
                    type="text"
                    value={officerRejectReason}
                    onChange={(e) => setOfficerRejectReason(e.target.value)}
                    placeholder="Rejection reason (for Reject action)..."
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 min-w-[260px]"
                  />
                </div>
                {officers.length === 0 ? (
                  <p className="text-sm text-slate-500">No officer accounts found.</p>
                ) : (
                  <div className="space-y-2.5">
                    {officers.map((off) => (
                      <div
                        key={off.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#f8faf9] p-4 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-900 text-sm">{off.fullName}</p>
                          <p className="text-slate-600">
                            {off.email} · Assigned facilities: {off.assignedFacilitiesCount}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={off.isActive ? 'ACTIVE' : 'PENDING / INACTIVE'} />
                          {!off.isActive && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleApproveOfficer(off)}
                                className="min-h-[36px] rounded-lg bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-700"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRejectOfficer(off.id)}
                                className="min-h-[36px] rounded-lg border border-rose-300 bg-rose-50 px-3 py-1 font-semibold text-rose-700"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleOfficer(off)}
                            className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {off.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {tab === 'queues' && (
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-3">
                <h2 className="text-lg font-bold text-slate-900">
                  Platform-Wide Live Queues (Read-Only)
                </h2>
                {queues.length === 0 ? (
                  <p className="text-sm text-slate-500">No queues opened today.</p>
                ) : (
                  <div className="space-y-2.5">
                    {queues.map((q) => (
                      <div
                        key={q.queueId}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#f8faf9] p-4 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-900 text-sm">
                            {q.facilityName} — {q.serviceName}
                          </p>
                          <p className="text-slate-600">
                            {q.facilityCity} · Serving: #{q.currentTokenNumber} · Waiting:{' '}
                            {q.waitingCount} · Completed: {q.completedCount}
                          </p>
                        </div>
                        <StatusBadge status={q.status} />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {tab === 'categories' && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-5">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Service Categories</h2>
                  <p className="text-xs text-slate-500">
                    Manage facility categories available to officers and citizens.
                  </p>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newCatCode.trim() || !newCatName.trim()) return;
                    setError(null);
                    setSuccess(null);
                    if (isDemoMode) {
                      createCategoryDemo({
                        code: newCatCode.trim(),
                        displayName: newCatName.trim(),
                        description: newCatDesc.trim() || undefined,
                      });
                      setCategories(demoState.categories);
                      setNewCatCode('');
                      setNewCatName('');
                      setNewCatDesc('');
                      setSuccess('Category created (Demo).');
                      return;
                    }
                    try {
                      const created = await adminService.createCategory({
                        code: newCatCode.trim().toUpperCase(),
                        displayName: newCatName.trim(),
                        description: newCatDesc.trim() || undefined,
                      });
                      setCategories((prev) => [...prev, created]);
                      setNewCatCode('');
                      setNewCatName('');
                      setNewCatDesc('');
                      setSuccess(`Category '${created.displayName}' created.`);
                    } catch {
                      setError('Failed to create category.');
                    }
                  }}
                  className="grid grid-cols-1 gap-3 sm:grid-cols-4"
                >
                  <input
                    type="text"
                    required
                    value={newCatCode}
                    onChange={(e) => setNewCatCode(e.target.value)}
                    placeholder="CODE (e.g. PASSPORT)"
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                  <input
                    type="text"
                    required
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="Display Name"
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                  <input
                    type="text"
                    value={newCatDesc}
                    onChange={(e) => setNewCatDesc(e.target.value)}
                    placeholder="Description (optional)"
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    Add Category
                  </button>
                </form>

                <div className="space-y-2">
                  {(isDemoMode ? demoState.categories : categories).map((cat) => (
                    <div
                      key={cat.code}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#f8faf9] p-3 text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900">
                          {cat.displayName}{' '}
                          <span className="font-mono text-[11px] text-slate-500">({cat.code})</span>
                        </p>
                        {cat.description && <p className="text-slate-600">{cat.description}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          if (isDemoMode) {
                            updateCategoryDemo(cat.code, { isActive: !cat.isActive });
                            return;
                          }
                          const updated = cat.isActive
                            ? await adminService.deactivateCategory(cat.code)
                            : await adminService.updateCategory(cat.code, { isActive: true });
                          setCategories((prev) =>
                            prev.map((c) => (c.code === cat.code ? updated : c))
                          );
                        }}
                        className={`min-h-[36px] rounded-lg px-3 py-1 font-semibold ${
                          cat.isActive
                            ? 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            : 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        {cat.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {tab === 'audit' && (
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-bold text-slate-900">Immutable Audit Logs</h2>
                  <input
                    type="text"
                    value={auditActionFilter}
                    onChange={(e) => setAuditActionFilter(e.target.value)}
                    placeholder="Filter by action (e.g. FACILITY_APPROVED)..."
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 min-w-[260px]"
                  />
                </div>
                {auditLogs.length === 0 ? (
                  <p className="text-sm text-slate-500">No audit logs matched.</p>
                ) : (
                  <div className="space-y-2">
                    {auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="rounded-xl border border-slate-200 bg-[#f8faf9] p-3 text-xs"
                      >
                        <div className="flex flex-wrap justify-between gap-2">
                          <span className="font-bold text-teal-800">{log.action}</span>
                          <span className="text-slate-500">
                            {new Date(log.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-600">
                          Actor: {log.actorName ?? 'System'} ({log.actorRole ?? 'N/A'}) · Entity:{' '}
                          {log.entityType}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </PortalLayout>
  );
}
