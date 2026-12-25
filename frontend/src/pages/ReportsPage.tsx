import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { StatusBadge } from '../components/StatusBadge';
import { API_BASE_URL, api, formatDuration } from '../services/api';
import { useAuthStore } from '../store/authStore';
import type { ReportRow, WorkerRecord } from '../types/domain';

export function ReportsPage() {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const accessToken = useAuthStore((s) => s.accessToken);

  const { data: report } = useQuery({
    queryKey: ['reports', period],
    queryFn: async () => (await api.get(`/reports/${period}`)).data.data,
  });

  const { data: workers = [] } = useQuery<WorkerRecord[]>({
    queryKey: ['workers'],
    queryFn: async () => (await api.get('/workers')).data.data,
  });

  const activeWorkerId = selectedWorkerId || workers[0]?.id || '';

  const { data: individualReport } = useQuery({
    queryKey: ['reports', 'worker', activeWorkerId, period],
    queryFn: async () =>
      (await api.get(`/reports/workers/${activeWorkerId}?period=${period}`)).data.data,
    enabled: Boolean(activeWorkerId),
  });

  const rows: ReportRow[] = report?.rows ?? [];

  const downloadCsv = async (endpointPath: string, filename: string) => {
    const res = await fetch(`${API_BASE_URL}${endpointPath}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const selectedWorker = workers.find((w) => w.id === activeWorkerId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Employee &amp; Individual Work-Time Reports
          </h2>
          <p className="text-sm text-slate-500">
            Reconciled directly from persisted PostgreSQL work intervals and activity logs
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          {(['daily', 'weekly', 'monthly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize ${
                period === p
                  ? 'bg-sky-600 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {p}
            </button>
          ))}
          <button
            type="button"
            onClick={() =>
              downloadCsv(`/reports/${period}?format=csv`, `workforce-report-${period}.csv`)
            }
            className="rounded-md bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-900"
          >
            Download All Employees CSV
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">All Employees Overview</h3>
        <div className="mt-3 h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={rows.map((r) => ({
                name: r.employeeCode,
                activeMin: Math.round(r.activeSeconds / 60),
                breakMin: Math.round(r.breakSeconds / 60),
                pausedMin: Math.round(r.pausedInactiveSeconds / 60),
              }))}
            >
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

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">Employee</th>
              <th className="px-4 py-3">Department</th>
              <th className="px-4 py-3">Check-ins</th>
              <th className="px-4 py-3">Sessions</th>
              <th className="px-4 py-3">Active Time</th>
              <th className="px-4 py-3">Break Time</th>
              <th className="px-4 py-3">Paused Time</th>
              <th className="px-4 py-3">Alerts</th>
              <th className="no-print px-4 py-3">Individual CSV</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.map((r) => (
              <tr key={r.workerId}>
                <td className="px-4 py-3 font-mono text-xs">{r.employeeCode}</td>
                <td className="px-4 py-3 font-medium">{r.workerName}</td>
                <td className="px-4 py-3 text-slate-600">{r.department}</td>
                <td className="px-4 py-3">{r.attendanceCount}</td>
                <td className="px-4 py-3">{r.sessionCount}</td>
                <td className="px-4 py-3 font-mono font-semibold text-emerald-700">
                  {formatDuration(r.activeSeconds)}
                </td>
                <td className="px-4 py-3 font-mono text-sky-700">
                  {formatDuration(r.breakSeconds)}
                </td>
                <td className="px-4 py-3 font-mono text-rose-700">
                  {formatDuration(r.pausedInactiveSeconds)}
                </td>
                <td className="px-4 py-3">{r.alertCount}</td>
                <td className="no-print px-4 py-3">
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        `/reports/workers/${r.workerId}?period=${period}&format=csv`,
                        `${r.employeeCode}-report-${period}.csv`
                      )
                    }
                    className="rounded border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
                  >
                    Download CSV
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Individual Employee Report Generator
            </h3>
            <p className="text-xs text-slate-500">
              Select an employee to inspect their full {period} work-interval ledger, activity
              signals, and download or print their individual report
            </p>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            <select
              aria-label="Select employee for individual report"
              value={activeWorkerId}
              onChange={(e) => setSelectedWorkerId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              {workers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.employeeCode} - {w.name}
                </option>
              ))}
            </select>
            {activeWorkerId && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      `/reports/workers/${activeWorkerId}?period=${period}&format=csv`,
                      `${selectedWorker?.employeeCode ?? activeWorkerId}-report-${period}.csv`
                    )
                  }
                  className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  Download Individual CSV
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-md bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-900"
                >
                  Print / Save PDF
                </button>
              </>
            )}
          </div>
        </div>

        {individualReport && (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="text-slate-500">Employee</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {individualReport.worker.name}
                </div>
                <div className="font-mono text-slate-500">
                  {individualReport.worker.employeeCode}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="text-slate-500">Active Time</div>
                <div className="mt-1 font-mono text-base font-bold text-emerald-700">
                  {formatDuration(individualReport.summary.activeSeconds)}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="text-slate-500">Break Time</div>
                <div className="mt-1 font-mono text-base font-bold text-sky-700">
                  {formatDuration(individualReport.summary.breakSeconds)}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="text-slate-500">Paused Time</div>
                <div className="mt-1 font-mono text-base font-bold text-rose-700">
                  {formatDuration(individualReport.summary.pausedInactiveSeconds)}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="text-slate-500">Sessions / Alerts</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {individualReport.summary.sessionCount} sessions /{' '}
                  {individualReport.summary.alertCount} alerts
                </div>
              </div>
            </div>

            {Object.keys(individualReport.summary.activityBreakdown ?? {}).length > 0 && (
              <div className="flex flex-wrap gap-2">
                {Object.entries(individualReport.summary.activityBreakdown).map(([k, v]) => (
                  <span
                    key={k}
                    className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs"
                  >
                    <strong>{k}</strong>: {String(v)}
                  </span>
                ))}
              </div>
            )}

            <div className="overflow-x-auto rounded border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Interval Type</th>
                    <th className="px-3 py-2">Start</th>
                    <th className="px-3 py-2">End</th>
                    <th className="px-3 py-2">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {individualReport.intervals.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                        No work intervals recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    individualReport.intervals.map((iv: any) => (
                      <tr key={iv.id}>
                        <td className="px-3 py-2">
                          <StatusBadge status={iv.intervalType} />
                        </td>
                        <td className="px-3 py-2 font-mono">
                          {new Date(iv.startedAt).toLocaleString()}
                        </td>
                        <td className="px-3 py-2 font-mono">
                          {iv.endedAt ? new Date(iv.endedAt).toLocaleString() : 'OPEN'}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold">
                          {formatDuration(iv.durationSeconds)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
