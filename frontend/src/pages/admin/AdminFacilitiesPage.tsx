import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { facilityService } from '../../services/facilityService';
import type { Facility, FacilityApprovalStatus } from '../../types/facility';

export function AdminFacilitiesPage() {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [filter, setFilter] = useState<FacilityApprovalStatus>('PENDING');
  const [selected, setSelected] = useState<Facility | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const list = await facilityService.listAdminFacilities();
      setFacilities(list);
    } catch {
      setError('Failed to load facilities.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const counts = {
    PENDING: facilities.filter((f) => f.approvalStatus === 'PENDING').length,
    APPROVED: facilities.filter((f) => f.approvalStatus === 'APPROVED').length,
    REJECTED: facilities.filter((f) => f.approvalStatus === 'REJECTED').length,
  };

  const visibleFacilities = facilities.filter((f) => f.approvalStatus === filter);

  async function handleApprove(id: string) {
    setError(null);
    try {
      const updated = await facilityService.approveFacility(id);
      setSelected(updated);
      await loadAll();
    } catch {
      setError('Unable to approve facility.');
    }
  }

  async function handleReject(id: string) {
    if (rejectionReason.trim().length < 5) {
      setError('Please provide a rejection reason of at least 5 characters.');
      return;
    }

    setError(null);
    try {
      const updated = await facilityService.rejectFacility(id, rejectionReason.trim());
      setSelected(updated);
      setRejectionReason('');
      await loadAll();
    } catch {
      setError('Unable to reject facility.');
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex items-center gap-3 border-b border-slate-800 pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white">Government Admin Approval</h1>
            <p className="text-sm text-slate-400">
              Review, approve, or reject public service facility registrations
            </p>
          </div>
        </header>

        <div className="grid grid-cols-3 gap-4">
          {(['PENDING', 'APPROVED', 'REJECTED'] as const).map((status) => (
            <button
              key={status}
              onClick={() => setFilter(status)}
              className={`rounded-xl border p-4 text-left transition ${
                filter === status
                  ? 'border-sky-500 bg-sky-500/10'
                  : 'border-slate-800 bg-slate-900 hover:border-slate-700'
              }`}
            >
              <p className="text-xs font-medium text-slate-400">{status}</p>
              <p className="mt-1 text-2xl font-bold text-white">{counts[status]}</p>
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-lg font-semibold text-white">{filter} Facilities</h2>
            {loading ? (
              <p className="mt-4 text-sm text-slate-400">Loading...</p>
            ) : visibleFacilities.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">No {filter.toLowerCase()} facilities.</p>
            ) : (
              <div className="mt-4 space-y-3">
                {visibleFacilities.map((facility) => (
                  <button
                    key={facility.id}
                    onClick={() => setSelected(facility)}
                    className={`w-full rounded-xl border p-4 text-left transition ${
                      selected?.id === facility.id
                        ? 'border-sky-500 bg-slate-950'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <p className="font-medium text-white">{facility.name}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      {facility.category} · {facility.city}, {facility.state}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-lg font-semibold text-white">Facility Details</h2>
            {!selected ? (
              <p className="mt-4 text-sm text-slate-400">
                Select a facility from the list to inspect and take action.
              </p>
            ) : (
              <div className="mt-4 space-y-4 text-sm">
                <div>
                  <h3 className="text-base font-semibold text-white">{selected.name}</h3>
                  <p className="text-xs text-sky-400">{selected.category}</p>
                </div>
                <p className="text-slate-300">{selected.description ?? 'No description provided.'}</p>
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300 space-y-1">
                  <p>
                    <span className="text-slate-400">Address:</span> {selected.address},{' '}
                    {selected.city}, {selected.state} - {selected.postalCode}
                  </p>
                  <p>
                    <span className="text-slate-400">Status:</span> {selected.approvalStatus}
                  </p>
                  {selected.rejectionReason && (
                    <p className="text-rose-300">
                      <span className="font-semibold">Rejection Reason:</span>{' '}
                      {selected.rejectionReason}
                    </p>
                  )}
                </div>

                {selected.approvalStatus === 'PENDING' && (
                  <div className="space-y-3 border-t border-slate-800 pt-4">
                    <button
                      onClick={() => handleApprove(selected.id)}
                      className="w-full rounded-lg bg-emerald-500 py-2 text-sm font-medium text-slate-950 hover:bg-emerald-400 transition"
                    >
                      Approve Facility
                    </button>

                    <div className="space-y-2">
                      <textarea
                        rows={2}
                        value={rejectionReason}
                        onChange={(e) => setRejectionReason(e.target.value)}
                        placeholder="Enter rejection reason (minimum 5 characters)..."
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                      />
                      <button
                        onClick={() => handleReject(selected.id)}
                        className="w-full rounded-lg border border-rose-500/50 bg-rose-500/15 py-2 text-sm font-medium text-rose-300 hover:bg-rose-500/25 transition"
                      >
                        Reject Facility
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
