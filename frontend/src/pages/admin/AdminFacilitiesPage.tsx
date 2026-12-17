import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { NotificationBell } from '../../components/notifications/NotificationBell';
import {
  adminService,
  type AdminDashboardStats,
  type AdminOfficer,
  type AdminQueueOverview,
  type AuditLogItem,
} from '../../services/adminService';
import { facilityService } from '../../services/facilityService';
import type { Facility, FacilityApprovalStatus } from '../../types/facility';

type AdminTab = 'overview' | 'facilities' | 'officers' | 'queues' | 'audit';

export function AdminFacilitiesPage() {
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

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dash, facList, offList, qList, logRes] = await Promise.all([
        adminService.getDashboard(),
        facilityService.listAdminFacilities(),
        adminService.listOfficers(),
        adminService.listPlatformQueues(),
        adminService.listAuditLogs({
          action: auditActionFilter.trim() || undefined,
          page: 1,
          limit: 25,
        }),
      ]);
      setStats(dash);
      setFacilities(facList);
      setOfficers(offList);
      setQueues(qList);
      setAuditLogs(logRes.logs);
    } catch {
      setError('Failed to load admin oversight data.');
    } finally {
      setLoading(false);
    }
  }, [auditActionFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleApproveFacility(id: string) {
    if (!window.confirm('Approve this facility?')) return;
    setError(null);
    setSuccess(null);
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

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white">Government Admin Oversight</h1>
              <p className="text-sm text-slate-400">
                Manage facilities, officers, live queues, and immutable audit logs
              </p>
            </div>
          </div>
          <NotificationBell />
        </header>

        <nav className="flex flex-wrap gap-2">
          {(
            [
              ['overview', 'Overview'],
              ['facilities', 'Facilities'],
              ['officers', 'Officers'],
              ['queues', 'Live Queues'],
              ['audit', 'Audit Logs'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                tab === key
                  ? 'bg-sky-500 text-slate-950'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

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

        {loading ? (
          <p className="text-sm text-slate-400">Loading oversight dashboard...</p>
        ) : (
          <>
            {tab === 'overview' && stats && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <StatCard label="Total Facilities" value={stats.facilities.total} />
                  <StatCard label="Approved Facilities" value={stats.facilities.approved} />
                  <StatCard label="Pending Facilities" value={stats.facilities.pending} />
                  <StatCard label="Rejected Facilities" value={stats.facilities.rejected} />
                  <StatCard label="Active Officers" value={stats.officers.active} />
                  <StatCard label="Pending/Inactive Officers" value={stats.officers.pendingOrInactive} />
                  <StatCard label="Today's Tokens" value={stats.todaysTokens} />
                  <StatCard label="Open Queues" value={stats.queues.open} />
                </div>

                <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
                  <h2 className="text-base font-semibold text-white">Daily Token Activity</h2>
                  {stats.dailyTokenActivity.length === 0 ? (
                    <p className="mt-4 text-xs text-slate-400">No token activity recorded yet.</p>
                  ) : (
                    <div className="mt-4 h-60 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={stats.dailyTokenActivity}>
                          <XAxis dataKey="date" stroke="#94a3b8" fontSize={12} />
                          <YAxis stroke="#94a3b8" fontSize={12} />
                          <Tooltip />
                          <Bar dataKey="count" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </section>
              </div>
            )}

            {tab === 'facilities' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  {(['PENDING', 'APPROVED', 'REJECTED'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setFacilityFilter(s)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        facilityFilter === s
                          ? 'bg-sky-500 text-slate-950'
                          : 'border border-slate-800 bg-slate-900 text-slate-300'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-2.5">
                    {visibleFacilities.length === 0 ? (
                      <p className="text-sm text-slate-400">No {facilityFilter.toLowerCase()} facilities.</p>
                    ) : (
                      visibleFacilities.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setSelectedFacility(f)}
                          className={`w-full rounded-xl border p-4 text-left ${
                            selectedFacility?.id === f.id
                              ? 'border-sky-500 bg-slate-950'
                              : 'border-slate-800 bg-slate-950/60'
                          }`}
                        >
                          <p className="font-medium text-white">{f.name}</p>
                          <p className="text-xs text-slate-400">
                            {f.category} · {f.city}, {f.state}
                          </p>
                        </button>
                      ))
                    )}
                  </section>

                  <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                    {!selectedFacility ? (
                      <p className="text-sm text-slate-400">Select a facility to inspect.</p>
                    ) : (
                      <div className="space-y-3 text-sm">
                        <h3 className="text-lg font-semibold text-white">{selectedFacility.name}</h3>
                        <p className="text-xs text-sky-400">{selectedFacility.category}</p>
                        <p className="text-slate-300">
                          {selectedFacility.address}, {selectedFacility.city}, {selectedFacility.state}{' '}
                          - {selectedFacility.postalCode}
                        </p>
                        {selectedFacility.rejectionReason && (
                          <p className="text-xs text-rose-300">
                            Rejection Reason: {selectedFacility.rejectionReason}
                          </p>
                        )}
                        {selectedFacility.approvalStatus === 'PENDING' && (
                          <div className="space-y-3 border-t border-slate-800 pt-3">
                            <button
                              type="button"
                              onClick={() => void handleApproveFacility(selectedFacility.id)}
                              className="w-full rounded-lg bg-emerald-500 py-2 text-sm font-medium text-slate-950"
                            >
                              Approve Facility
                            </button>
                            <textarea
                              rows={2}
                              value={rejectionReason}
                              onChange={(e) => setRejectionReason(e.target.value)}
                              placeholder="Rejection reason (min 5 chars)..."
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                            />
                            <button
                              type="button"
                              onClick={() => void handleRejectFacility(selectedFacility.id)}
                              className="w-full rounded-lg border border-rose-500/40 bg-rose-500/15 py-2 text-sm text-rose-300"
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
              <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-white">Officer Accounts</h2>
                  <input
                    type="text"
                    value={officerRejectReason}
                    onChange={(e) => setOfficerRejectReason(e.target.value)}
                    placeholder="Rejection reason (for Reject action)..."
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white min-w-[260px]"
                  />
                </div>
                {officers.length === 0 ? (
                  <p className="text-sm text-slate-400">No officer accounts found.</p>
                ) : (
                  <div className="space-y-2.5">
                    {officers.map((off) => (
                      <div
                        key={off.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-white text-sm">{off.fullName}</p>
                          <p className="text-slate-400">
                            {off.email} · Assigned facilities: {off.assignedFacilitiesCount}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-medium ${
                              off.isActive
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {off.isActive ? 'ACTIVE' : 'PENDING / INACTIVE'}
                          </span>
                          {!off.isActive && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleApproveOfficer(off)}
                                className="rounded bg-emerald-500 px-3 py-1 font-medium text-slate-950"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRejectOfficer(off.id)}
                                className="rounded border border-rose-500/40 px-3 py-1 text-rose-300"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleOfficer(off)}
                            className="rounded border border-slate-700 px-3 py-1 text-slate-200"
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
              <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-3">
                <h2 className="text-lg font-semibold text-white">
                  Platform-Wide Live Queues (Read-Only)
                </h2>
                {queues.length === 0 ? (
                  <p className="text-sm text-slate-400">No queues opened today.</p>
                ) : (
                  <div className="space-y-2.5">
                    {queues.map((q) => (
                      <div
                        key={q.queueId}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-white text-sm">
                            {q.facilityName} — {q.serviceName}
                          </p>
                          <p className="text-slate-400">
                            {q.facilityCity} · Serving: #{q.currentTokenNumber} · Waiting:{' '}
                            {q.waitingCount} · Completed: {q.completedCount}
                          </p>
                        </div>
                        <span className="rounded-full bg-slate-800 px-3 py-1 font-medium text-sky-300">
                          {q.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {tab === 'audit' && (
              <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-white">Immutable Audit Logs</h2>
                  <input
                    type="text"
                    value={auditActionFilter}
                    onChange={(e) => setAuditActionFilter(e.target.value)}
                    placeholder="Filter by action (e.g. FACILITY_APPROVED)..."
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white min-w-[260px]"
                  />
                </div>
                {auditLogs.length === 0 ? (
                  <p className="text-sm text-slate-400">No audit logs found.</p>
                ) : (
                  <div className="space-y-2">
                    {auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
                      >
                        <div className="flex justify-between">
                          <span className="font-semibold text-sky-300">{log.action}</span>
                          <span className="text-slate-500">
                            {new Date(log.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-300">
                          Actor: {log.actorName ?? 'System'} ({log.actorRole ?? '—'}) · Entity:{' '}
                          {log.entityType} {log.entityId ?? ''}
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
    </main>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <p className="text-xs text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-white">{value}</p>
    </div>
  );
}
