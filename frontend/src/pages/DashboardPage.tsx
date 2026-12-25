import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LiveTimerDisplay } from '../components/LiveTimerDisplay';
import { StatusBadge } from '../components/StatusBadge';
import { aiApi, api, formatDuration } from '../services/api';
import type { AlertRecord, CameraRecord, WorkerRecord } from '../types/domain';

export function DashboardPage() {
  const { data: workers = [], isLoading: workersLoading } = useQuery<WorkerRecord[]>({
    queryKey: ['workers'],
    queryFn: async () => (await api.get('/workers')).data.data,
    refetchInterval: 5000,
  });

  const { data: cameras = [] } = useQuery<CameraRecord[]>({
    queryKey: ['cameras'],
    queryFn: async () => (await api.get('/cameras')).data.data,
    refetchInterval: 5000,
  });

  const { data: alerts = [] } = useQuery<AlertRecord[]>({
    queryKey: ['alerts'],
    queryFn: async () => (await api.get('/alerts?status=OPEN')).data.data,
    refetchInterval: 5000,
  });

  const { data: aiHealth } = useQuery({
    queryKey: ['ai-health'],
    queryFn: async () => {
      try {
        return (await aiApi.get('/health')).data;
      } catch {
        return { status: 'offline', running: false, cameraOnline: false };
      }
    },
    refetchInterval: 5000,
  });

  const activeCount = workers.filter((w) => w.activeTimer?.status === 'ACTIVE').length;
  const reviewCount = workers.filter((w) =>
    ['IDLE_PENDING', 'REVIEW_REQUIRED'].includes(w.activeTimer?.status ?? '')
  ).length;
  const pausedCount = workers.filter((w) => w.activeTimer?.status === 'PAUSED_INACTIVE').length;

  const chartData = workers.map((w) => ({
    name: w.employeeCode,
    activeMin: Math.round((w.activeTimer?.totals.activeSeconds ?? 0) / 60),
    breakMin: Math.round((w.activeTimer?.totals.breakSeconds ?? 0) / 60),
    pausedMin: Math.round((w.activeTimer?.totals.pausedInactiveSeconds ?? 0) / 60),
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Workforce Overview</h2>
          <p className="text-sm text-slate-500">
            Track people live on camera, monitor active work timers, and download daily reports
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/live-camera"
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sky-700"
          >
            Open Big Camera &amp; Timers
          </Link>
          <Link
            to="/workers"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Employee Registry
          </Link>
          <Link
            to="/reports"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Download Reports
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Registered Workers</div>
          <div className="mt-1 text-2xl font-bold">{workers.length}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Active Timers</div>
          <div className="mt-1 text-2xl font-bold text-emerald-700">{activeCount}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Needs Review</div>
          <div className="mt-1 text-2xl font-bold text-amber-600">{reviewCount}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Paused Inactive</div>
          <div className="mt-1 text-2xl font-bold text-rose-600">{pausedCount}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Open Alerts</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{alerts.length}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <h3 className="text-sm font-semibold text-slate-800">
            Worker Interval Summary (Minutes from PostgreSQL Ledger)
          </h3>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" fontSize={12} />
                <YAxis fontSize={12} />
                <Tooltip />
                <Bar dataKey="activeMin" name="Active (min)" fill="#10b981" />
                <Bar dataKey="breakMin" name="Break (min)" fill="#0ea5e9" />
                <Bar dataKey="pausedMin" name="Paused (min)" fill="#f43f5e" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800">Camera &amp; AI Infrastructure</h3>
          <div className="mt-3 space-y-3 text-sm">
            <div className="flex items-center justify-between rounded-md bg-slate-50 p-3">
              <span className="font-medium text-slate-700">AI Vision Engine</span>
              <StatusBadge status={aiHealth?.status === 'ok' ? 'ONLINE' : 'OFFLINE'} />
            </div>
            {cameras.map((cam) => (
              <div key={cam.id} className="flex items-center justify-between rounded-md bg-slate-50 p-3">
                <div>
                  <div className="font-medium text-slate-800">{cam.name}</div>
                  <div className="text-xs text-slate-500">
                    {cam.code} &bull; {cam.sourceType}
                  </div>
                </div>
                <StatusBadge status={cam.status} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-800">Live Worker Status</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Worker</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Timer State</th>
                <th className="px-4 py-3">Active Time</th>
                <th className="px-4 py-3">Break Time</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {workersLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    Loading workers...
                  </td>
                </tr>
              ) : (
                workers.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs">{w.employeeCode}</td>
                    <td className="px-4 py-3 font-medium">{w.name}</td>
                    <td className="px-4 py-3 text-slate-600">{w.department?.name ?? '-'}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={w.activeTimer?.status ?? 'NOT_STARTED'} />
                    </td>
                    <td className="px-4 py-3">
                      <LiveTimerDisplay
                        totals={w.activeTimer?.totals}
                        isActive={w.activeTimer?.status === 'ACTIVE'}
                      />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {formatDuration(w.activeTimer?.totals.breakSeconds ?? 0)}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/workers/${w.id}`}
                        className="text-xs font-medium text-sky-600 hover:underline"
                      >
                        Inspect
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
