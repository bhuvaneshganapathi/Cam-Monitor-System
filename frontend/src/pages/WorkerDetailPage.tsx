import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { LiveTimerDisplay } from '../components/LiveTimerDisplay';
import { StatusBadge } from '../components/StatusBadge';
import { API_BASE_URL, api, formatDuration } from '../services/api';
import { useAuthStore } from '../store/authStore';

export function WorkerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [disputeReason, setDisputeReason] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const canCorrect = Boolean(user?.isSuperAdmin || user?.permissions.includes('timers:correct'));

  const { data: timerData } = useQuery({
    queryKey: ['worker-detail', id, 'timer'],
    queryFn: async () => (await api.get(`/workers/${id}/timer`)).data.data,
    enabled: Boolean(id),
    refetchInterval: 4000,
  });

  const { data: individualReport } = useQuery({
    queryKey: ['worker-detail', id, 'report', period],
    queryFn: async () => (await api.get(`/reports/workers/${id}?period=${period}`)).data.data,
    enabled: Boolean(id),
    refetchInterval: 5000,
  });

  const { data: activityEvents = [] } = useQuery<any[]>({
    queryKey: ['worker-detail', id, 'activity'],
    queryFn: async () => (await api.get(`/workers/${id}/activity`)).data.data,
    enabled: Boolean(id),
    refetchInterval: 4000,
  });

  const disputeMutation = useMutation({
    mutationFn: async () => api.post(`/workers/${id}/disputes`, { reason: disputeReason }),
    onSuccess: () => {
      setDisputeReason('');
      setFeedback('Dispute submitted for supervisor review.');
      queryClient.invalidateQueries({ queryKey: ['worker-detail', id] });
    },
  });

  const correctMutation = useMutation({
    mutationFn: async (interval: any) => {
      const reason = window.prompt('Audit reason for correcting this interval (min 5 chars):');
      if (!reason || reason.trim().length < 5) {
        throw new Error('Audit reason is required.');
      }
      const nextType = window.prompt(
        'Interval type (ACTIVE, BREAK, PAUSED_INACTIVE):',
        interval.intervalType
      );
      if (!nextType || !['ACTIVE', 'BREAK', 'PAUSED_INACTIVE'].includes(nextType)) {
        throw new Error('Invalid interval type');
      }
      await api.post('/timers/correct', {
        intervalId: interval.id,
        startedAt: interval.startedAt,
        endedAt: interval.endedAt,
        intervalType: nextType,
        reason,
      });
    },
    onSuccess: () => {
      setFeedback('Interval corrected and recorded in audit log.');
      queryClient.invalidateQueries({ queryKey: ['worker-detail', id] });
    },
    onError: (err: any) => setFeedback(err?.message || 'Correction cancelled'),
  });

  const handleDownloadIndividualCsv = async () => {
    if (!id) return;
    const res = await fetch(`${API_BASE_URL}/reports/workers/${id}?period=${period}&format=csv`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const code = timerData?.worker?.employeeCode || id;
    link.download = `${code}-report-${period}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const worker = timerData?.worker;
  const totals = timerData?.totals;
  const breakdown: Record<string, number> = individualReport?.summary?.activityBreakdown ?? {};

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {worker ? `${worker.name} (${worker.employeeCode})` : 'Employee Detail & Report'}
          </h2>
          <p className="text-sm text-slate-500">
            Server-authoritative work-interval ledger, activity timeline, and downloadable individual report
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          {timerData && <StatusBadge status={timerData.status} />}
          {(['daily', 'weekly', 'monthly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium capitalize ${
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
            onClick={handleDownloadIndividualCsv}
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
          >
            Download CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-900"
          >
            Print / Save PDF
          </button>
        </div>
      </div>

      {feedback && (
        <div className="no-print rounded-md border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Live Session Active Time</div>
          <div className="mt-1 text-2xl text-emerald-700">
            <LiveTimerDisplay totals={totals} isActive={timerData?.status === 'ACTIVE'} />
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500 capitalize">{period} Active Total</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-700">
            {formatDuration(individualReport?.summary?.activeSeconds ?? 0)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500 capitalize">{period} Break Total</div>
          <div className="mt-1 font-mono text-2xl font-bold text-sky-700">
            {formatDuration(individualReport?.summary?.breakSeconds ?? 0)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500 capitalize">{period} Paused Inactive</div>
          <div className="mt-1 font-mono text-2xl font-bold text-rose-700">
            {formatDuration(individualReport?.summary?.pausedInactiveSeconds ?? 0)}
          </div>
        </div>
      </div>

      {Object.keys(breakdown).length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800 capitalize">
            {period} Activity Breakdown
          </h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {Object.entries(breakdown).map(([actType, count]) => (
              <div
                key={actType}
                className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
              >
                <span className="font-semibold text-slate-800">{actType}</span>:{' '}
                <span className="font-mono text-slate-600">{count} signals</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800">Persisted Work Intervals</h3>
          <div className="mt-3 space-y-2 text-xs">
            {(timerData?.intervals ?? []).length === 0 ? (
              <div className="text-slate-500">No intervals recorded for the current session.</div>
            ) : (
              timerData.intervals.map((iv: any) => (
                <div
                  key={iv.id}
                  className="flex items-center justify-between rounded border border-slate-200 p-2.5"
                >
                  <div>
                    <StatusBadge status={iv.intervalType} />
                    <div className="mt-1 font-mono text-slate-600">
                      {new Date(iv.startedAt).toLocaleTimeString()} &rarr;{' '}
                      {iv.endedAt ? new Date(iv.endedAt).toLocaleTimeString() : 'OPEN'}
                    </div>
                  </div>
                  {canCorrect && (
                    <button
                      type="button"
                      onClick={() => correctMutation.mutate(iv)}
                      className="no-print rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-100"
                    >
                      Correct
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800">Recent Activity Signals</h3>
          <div className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs">
            {activityEvents.length === 0 ? (
              <div className="text-slate-500">No AI activity events logged yet.</div>
            ) : (
              activityEvents.map((ev: any) => (
                <div key={ev.id} className="flex items-center justify-between rounded bg-slate-50 p-2">
                  <div>
                    <span className="font-semibold text-slate-800">{ev.eventType}</span>{' '}
                    <span className="text-slate-500">({ev.identityStatus})</span>
                    <div className="text-[11px] text-slate-500">
                      Track: {ev.trackId} &bull; Conf: {(ev.confidence * 100).toFixed(0)}%
                    </div>
                  </div>
                  <span className="font-mono text-slate-500">
                    {new Date(ev.observedAt).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="no-print rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">Dispute an Event or Timer Adjustment</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            disputeMutation.mutate();
          }}
          className="mt-3 flex gap-3"
        >
          <input
            required
            minLength={5}
            value={disputeReason}
            onChange={(e) => setDisputeReason(e.target.value)}
            placeholder="Describe why an inactivity warning or interval requires review..."
            className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={disputeMutation.isPending}
            className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
          >
            Submit Dispute
          </button>
        </form>
      </div>
    </div>
  );
}
