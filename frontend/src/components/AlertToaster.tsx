import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, CheckCircle2, Info, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { type LiveToast, useNotificationStore } from '../store/notificationStore';

const SEVERITY_CARD: Record<LiveToast['severity'], string> = {
  CRITICAL: 'border-rose-400 bg-rose-50 text-rose-950',
  WARNING: 'border-amber-400 bg-amber-50 text-amber-950',
  INFO: 'border-sky-300 bg-white text-slate-900',
};

export function AlertToaster() {
  const { toasts, dismissToast, clearAll } = useNotificationStore();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();

  const canReviewAlerts = Boolean(
    user?.isSuperAdmin || user?.permissions.includes('alerts:review')
  );

  const reviewMutation = useMutation({
    mutationFn: async ({
      toastId,
      alertId,
      action,
      reason,
    }: {
      toastId: string;
      alertId: string;
      action: 'acknowledge' | 'confirm-stationary' | 'confirm-inactivity';
      reason?: string;
    }) => {
      await api.post(`/alerts/${alertId}/${action}`, reason ? { reason } : {});
      return toastId;
    },
    onSuccess: (toastId) => {
      dismissToast(toastId);
      queryClient.invalidateQueries({ queryKey: ['alerts'] });
      queryClient.invalidateQueries({ queryKey: ['workers'] });
    },
  });

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Live operational alerts"
      className="no-print fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-3"
    >
      {toasts.length > 1 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={clearAll}
            className="rounded-full bg-slate-900/90 px-3 py-1 text-[11px] font-medium text-white shadow hover:bg-slate-800"
          >
            Dismiss all ({toasts.length})
          </button>
        </div>
      )}

      {toasts.map((toast) => {
        const Icon =
          toast.severity === 'CRITICAL'
            ? AlertTriangle
            : toast.severity === 'WARNING'
              ? Bell
              : Info;

        return (
          <div
            key={toast.id}
            role="status"
            className={`rounded-lg border-l-4 p-4 shadow-xl ring-1 ring-black/10 ${SEVERITY_CARD[toast.severity]}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="text-xs font-bold uppercase tracking-wide">
                  {toast.alertType}
                </span>
                <span className="text-[11px] opacity-70">
                  {new Date(toast.createdAt).toLocaleTimeString()}
                </span>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
                className="rounded p-0.5 opacity-60 hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-1.5 text-sm font-semibold">{toast.title}</div>
            <div className="mt-0.5 text-xs opacity-90">{toast.message}</div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
              {canReviewAlerts && toast.alertId && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      reviewMutation.mutate({
                        toastId: toast.id,
                        alertId: toast.alertId!,
                        action: 'acknowledge',
                      })
                    }
                    className="rounded border border-current/25 bg-white/80 px-2 py-1 font-medium hover:bg-white"
                  >
                    Acknowledge
                  </button>
                  {toast.workerId && toast.alertType === 'POSSIBLE_INACTIVITY' && (
                    <button
                      type="button"
                      onClick={() =>
                        reviewMutation.mutate({
                          toastId: toast.id,
                          alertId: toast.alertId!,
                          action: 'confirm-stationary',
                          reason: 'Confirmed stationary work from live pop-up',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 font-medium text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Stationary Work
                    </button>
                  )}
                </>
              )}
              <Link
                to="/alerts"
                onClick={() => dismissToast(toast.id)}
                className="rounded bg-slate-900 px-2 py-1 font-medium text-white hover:bg-slate-800"
              >
                Open Alerts
              </Link>
            </div>
          </div>
        );
      })}
    </div>
  );
}
