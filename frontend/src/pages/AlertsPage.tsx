import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import type { AlertRecord } from '../types/domain';

export function AlertsPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: alerts = [] } = useQuery<AlertRecord[]>({
    queryKey: ['alerts', statusFilter],
    queryFn: async () =>
      (await api.get(`/alerts${statusFilter ? `?status=${statusFilter}` : ''}`)).data.data,
    refetchInterval: 4000,
  });

  const actionMutation = useMutation({
    mutationFn: async ({
      id,
      action,
      reason,
    }: {
      id: string;
      action: 'acknowledge' | 'confirm-stationary' | 'confirm-inactivity' | 'resolve';
      reason?: string;
    }) => api.post(`/alerts/${id}/${action}`, reason ? { reason } : {}),
    onSuccess: (_data, vars) => {
      setFeedback(`Alert action (${vars.action}) recorded and audited.`);
      queryClient.invalidateQueries({ queryKey: ['alerts'] });
      queryClient.invalidateQueries({ queryKey: ['workers'] });
    },
  });

  const promptAndRun = (
    id: string,
    action: 'confirm-stationary' | 'confirm-inactivity' | 'resolve',
    defaultText: string
  ) => {
    const reason = window.prompt('Enter supervisor review reason:', defaultText);
    if (reason && reason.trim().length >= 3) {
      actionMutation.mutate({ id, action, reason });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Alert &amp; Supervisor Review Queue</h2>
          <p className="text-sm text-slate-500">
            Confirm stationary work to keep timers active, or confirm policy-validated pauses
          </p>
        </div>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="OPEN">OPEN</option>
          <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
          <option value="RESOLVED">RESOLVED</option>
        </select>
      </div>

      {feedback && (
        <div className="rounded-md border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-900">
          {feedback}
        </div>
      )}

      <div className="space-y-3">
        {alerts.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No alerts match the current filter.
          </div>
        ) : (
          alerts.map((alert) => (
            <div
              key={alert.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <StatusBadge status={alert.status} />
                  <span className="text-xs font-semibold text-slate-500">
                    {alert.alertType} &bull; {alert.severity}
                  </span>
                  <span className="text-xs text-slate-400">
                    {new Date(alert.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="font-semibold text-slate-900">{alert.title}</div>
                <div className="text-sm text-slate-600">{alert.message}</div>
                {alert.resolutionReason && (
                  <div className="text-xs text-emerald-700">
                    Resolution: {alert.resolutionReason}
                  </div>
                )}
              </div>

              {alert.status !== 'RESOLVED' && (
                <div className="flex flex-wrap gap-2 text-xs">
                  {alert.status === 'OPEN' && (
                    <button
                      type="button"
                      onClick={() => actionMutation.mutate({ id: alert.id, action: 'acknowledge' })}
                      className="rounded border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-100"
                    >
                      Acknowledge
                    </button>
                  )}
                  {alert.workerId && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          promptAndRun(
                            alert.id,
                            'confirm-stationary',
                            'Confirmed legitimate stationary assembly/inspection'
                          )
                        }
                        className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700"
                      >
                        Confirm Stationary Work
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          promptAndRun(
                            alert.id,
                            'confirm-inactivity',
                            'Confirmed sustained inactivity under policy'
                          )
                        }
                        className="rounded bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700"
                      >
                        Confirm Inactivity Pause
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => promptAndRun(alert.id, 'resolve', 'Issue reviewed and resolved')}
                    className="rounded bg-slate-800 px-3 py-1.5 font-medium text-white hover:bg-slate-900"
                  >
                    Resolve
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
