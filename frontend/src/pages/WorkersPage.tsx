import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LiveTimerDisplay } from '../components/LiveTimerDisplay';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import type { WorkerRecord } from '../types/domain';

export function WorkersPage() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editingWorker, setEditingWorker] = useState<WorkerRecord | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  const [employeeCode, setEmployeeCode] = useState('');
  const [name, setName] = useState('');
  const [badgeUid, setBadgeUid] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [workstationId, setWorkstationId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: workers = [] } = useQuery<WorkerRecord[]>({
    queryKey: ['workers'],
    queryFn: async () => (await api.get('/workers')).data.data,
    refetchInterval: 4000,
  });

  const { data: factories = [] } = useQuery<any[]>({
    queryKey: ['factories'],
    queryFn: async () => (await api.get('/factories')).data.data,
  });

  const factory = factories[0];
  const departments = factory?.departments ?? [];
  const shifts = factory?.shifts ?? [];
  const selectedDept = departments.find((d: any) => d.id === (departmentId || departments[0]?.id));
  const workstations = selectedDept?.workstations ?? [];

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['workers'] });
  };

  const createWorker = useMutation({
    mutationFn: async () =>
      api.post('/workers', {
        factoryId: factory.id,
        departmentId: departmentId || departments[0]?.id,
        workstationId: workstationId || workstations[0]?.id || null,
        shiftId: shiftId || shifts[0]?.id || null,
        employeeCode,
        name,
        ...(badgeUid ? { badgeUid } : {}),
      }),
    onSuccess: () => {
      setShowForm(false);
      setEmployeeCode('');
      setName('');
      setBadgeUid('');
      setError(null);
      setFeedback('Employee registered cleanly in workforce registry.');
      invalidate();
    },
    onError: (err: any) => setError(err?.response?.data?.error?.message || 'Failed to register worker'),
  });

  const updateWorker = useMutation({
    mutationFn: async (payload: { id: string; body: Record<string, unknown> }) =>
      api.patch(`/workers/${payload.id}`, payload.body),
    onSuccess: () => {
      setEditingWorker(null);
      setFeedback('Employee record updated.');
      setError(null);
      invalidate();
    },
    onError: (err: any) => setError(err?.response?.data?.error?.message || 'Failed to update employee'),
  });

  const issueBadge = useMutation({
    mutationFn: async ({ id, newBadge }: { id: string; newBadge: string }) =>
      api.post(`/workers/${id}/badges`, { badgeUid: newBadge }),
    onSuccess: () => {
      setFeedback('New employee badge issued (previous badge revoked).');
      invalidate();
    },
    onError: (err: any) => setError(err?.response?.data?.error?.message || 'Failed to issue badge'),
  });

  const attendanceAction = useMutation({
    mutationFn: async ({ path, workerId }: { path: string; workerId: string }) =>
      api.post(`/attendance/${path}`, { workerId }),
    onSuccess: invalidate,
    onError: (err: any) => setError(err?.response?.data?.error?.message || 'Attendance action failed'),
  });

  const timerAction = useMutation({
    mutationFn: async ({
      path,
      workerId,
      reason,
    }: {
      path: string;
      workerId: string;
      reason?: string;
    }) => api.post(`/timers/${path}`, { workerId, ...(reason ? { reason } : {}) }),
    onSuccess: invalidate,
    onError: (err: any) => setError(err?.response?.data?.error?.message || 'Timer action failed'),
  });

  const filteredWorkers = workers.filter((w) => {
    if (statusFilter !== 'ALL' && w.status !== statusFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return (
      w.name.toLowerCase().includes(q) ||
      w.employeeCode.toLowerCase().includes(q) ||
      (w.department?.name ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Employee Registry &amp; Attendance</h2>
          <p className="text-sm text-slate-500">
            Register employees, assign departments/workstations/shifts/badges, and control shift timers
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingWorker(null);
            setShowForm((v) => !v);
          }}
          className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
        >
          {showForm ? 'Cancel' : 'Register Employee'}
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
          {feedback}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          placeholder="Search employee name, code, or department..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full max-w-sm rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
        />
        <select
          aria-label="Filter by employee status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
        >
          <option value="ALL">All Statuses ({workers.length})</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="INACTIVE">INACTIVE</option>
        </select>
      </div>

      {showForm && factory && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createWorker.mutate();
          }}
          className="grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-3"
        >
          <input
            required
            placeholder="Employee Code (e.g. EMP-1003)"
            value={employeeCode}
            onChange={(e) => setEmployeeCode(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            required
            placeholder="Full Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            placeholder="Badge UID (optional)"
            value={badgeUid}
            onChange={(e) => setBadgeUid(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={departmentId || departments[0]?.id || ''}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm"
          >
            {departments.map((d: any) => (
              <option key={d.id} value={d.id}>
                Dept: {d.name}
              </option>
            ))}
          </select>
          <select
            value={workstationId || workstations[0]?.id || ''}
            onChange={(e) => setWorkstationId(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm"
          >
            {workstations.map((ws: any) => (
              <option key={ws.id} value={ws.id}>
                Station: {ws.name}
              </option>
            ))}
          </select>
          <select
            value={shiftId || shifts[0]?.id || ''}
            onChange={(e) => setShiftId(e.target.value)}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm"
          >
            {shifts.map((s: any) => (
              <option key={s.id} value={s.id}>
                Shift: {s.name} ({s.startTime}-{s.endTime})
              </option>
            ))}
          </select>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={createWorker.isPending}
              className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              Save Employee
            </button>
          </div>
        </form>
      )}

      {editingWorker && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateWorker.mutate({
              id: editingWorker.id,
              body: {
                name: editingWorker.name,
                departmentId: editingWorker.departmentId,
                workstationId: editingWorker.workstationId,
                shiftId: editingWorker.shiftId,
                status: editingWorker.status,
              },
            });
          }}
          className="grid grid-cols-1 gap-4 rounded-lg border border-sky-200 bg-sky-50/50 p-5 shadow-sm sm:grid-cols-3"
        >
          <div className="sm:col-span-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">
              Edit Employee: {editingWorker.employeeCode}
            </h3>
            <button
              type="button"
              onClick={() => setEditingWorker(null)}
              className="text-xs text-slate-600 hover:underline"
            >
              Close
            </button>
          </div>
          <input
            required
            value={editingWorker.name}
            onChange={(e) => setEditingWorker({ ...editingWorker, name: e.target.value })}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <select
            value={editingWorker.workstationId ?? ''}
            onChange={(e) =>
              setEditingWorker({ ...editingWorker, workstationId: e.target.value || null })
            }
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">No workstation</option>
            {departments
              .flatMap((d: any) => d.workstations ?? [])
              .map((ws: any) => (
                <option key={ws.id} value={ws.id}>
                  Station: {ws.name}
                </option>
              ))}
          </select>
          <select
            value={editingWorker.status}
            onChange={(e) =>
              setEditingWorker({
                ...editingWorker,
                status: e.target.value as 'ACTIVE' | 'INACTIVE',
              })
            }
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="ACTIVE">ACTIVE</option>
            <option value="INACTIVE">INACTIVE</option>
          </select>
          <div className="sm:col-span-3 flex gap-2">
            <button
              type="submit"
              className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
            >
              Update Employee
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Employee</th>
              <th className="px-4 py-3">Station / Shift / Badge</th>
              <th className="px-4 py-3">Attendance</th>
              <th className="px-4 py-3">Timer State</th>
              <th className="px-4 py-3">Active Time</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredWorkers.map((w) => {
              const checkedIn = (w.attendanceRecords?.length ?? 0) > 0;
              const tState = w.activeTimer?.status ?? 'NOT_STARTED';
              const activeBadge = w.badges?.[0]?.badgeUid;
              return (
                <tr key={w.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Link to={`/workers/${w.id}`} className="font-medium text-sky-700 hover:underline">
                        {w.name}
                      </Link>
                      {w.status === 'INACTIVE' && <StatusBadge status="INACTIVE" />}
                    </div>
                    <div className="font-mono text-xs text-slate-500">
                      {w.employeeCode} &bull; {w.department?.name ?? '-'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    <div>{w.workstation?.name ?? 'Unassigned'}</div>
                    <div>{w.shift?.name ?? '-'}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      Badge: {activeBadge ?? 'None'}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={checkedIn ? 'CHECKED_IN' : 'NOT_CHECKED_IN'} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={tState} />
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <LiveTimerDisplay
                      totals={w.activeTimer?.totals}
                      isActive={tState === 'ACTIVE'}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {!checkedIn ? (
                        <button
                          type="button"
                          onClick={() => attendanceAction.mutate({ path: 'check-in', workerId: w.id })}
                          className="rounded border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100"
                        >
                          Check In
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => attendanceAction.mutate({ path: 'check-out', workerId: w.id })}
                          className="rounded border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100"
                        >
                          Check Out
                        </button>
                      )}

                      {checkedIn && (tState === 'NOT_STARTED' || tState === 'COMPLETED') && (
                        <button
                          type="button"
                          onClick={() => timerAction.mutate({ path: 'start', workerId: w.id })}
                          className="rounded bg-emerald-600 px-2 py-1 text-white hover:bg-emerald-700"
                        >
                          Start Timer
                        </button>
                      )}
                      {tState === 'ACTIVE' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              timerAction.mutate({
                                path: 'break',
                                workerId: w.id,
                                reason: 'Authorised break',
                              })
                            }
                            className="rounded bg-sky-600 px-2 py-1 text-white hover:bg-sky-700"
                          >
                            Break
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const reason = window.prompt('Reason for manual pause:');
                              if (reason && reason.trim().length >= 3) {
                                timerAction.mutate({ path: 'pause', workerId: w.id, reason });
                              }
                            }}
                            className="rounded bg-amber-600 px-2 py-1 text-white hover:bg-amber-700"
                          >
                            Pause
                          </button>
                          <button
                            type="button"
                            onClick={() => timerAction.mutate({ path: 'stop', workerId: w.id })}
                            className="rounded bg-slate-700 px-2 py-1 text-white hover:bg-slate-800"
                          >
                            Stop
                          </button>
                        </>
                      )}
                      {(tState === 'ON_BREAK' || tState === 'PAUSED_INACTIVE' || tState === 'IDLE_PENDING') && (
                        <button
                          type="button"
                          onClick={() => timerAction.mutate({ path: 'resume', workerId: w.id })}
                          className="rounded bg-emerald-600 px-2 py-1 text-white hover:bg-emerald-700"
                        >
                          Resume
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setEditingWorker(w)}
                        className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-100"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const newBadge = window.prompt(
                            `Enter new badge UID for ${w.name}:`,
                            `BADGE-${w.employeeCode}`
                          );
                          if (newBadge && newBadge.trim().length >= 3) {
                            issueBadge.mutate({ id: w.id, newBadge: newBadge.trim() });
                          }
                        }}
                        className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-100"
                      >
                        Badge
                      </button>
                      <Link
                        to={`/workers/${w.id}`}
                        className="rounded border border-sky-200 bg-sky-50 px-2 py-1 font-medium text-sky-700 hover:bg-sky-100"
                      >
                        Report
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
