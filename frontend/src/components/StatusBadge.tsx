import type { TimerState } from '../types/domain';

const STATE_STYLES: Record<string, string> = {
  ACTIVE: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  IDLE_PENDING: 'bg-amber-100 text-amber-800 border-amber-200',
  PAUSED_INACTIVE: 'bg-rose-100 text-rose-800 border-rose-200',
  ON_BREAK: 'bg-sky-100 text-sky-800 border-sky-200',
  REVIEW_REQUIRED: 'bg-orange-100 text-orange-800 border-orange-200',
  COMPLETED: 'bg-slate-200 text-slate-800 border-slate-300',
  NOT_STARTED: 'bg-slate-100 text-slate-600 border-slate-200',
  ONLINE: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  OFFLINE: 'bg-rose-100 text-rose-800 border-rose-200',
  DEGRADED: 'bg-amber-100 text-amber-800 border-amber-200',
  VERIFIED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  UNVERIFIED: 'bg-amber-100 text-amber-800 border-amber-200',
  AMBIGUOUS: 'bg-rose-100 text-rose-800 border-rose-200',
  OPEN: 'bg-rose-100 text-rose-800 border-rose-200',
  ACKNOWLEDGED: 'bg-amber-100 text-amber-800 border-amber-200',
  RESOLVED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
};

export function StatusBadge({ status }: { status: TimerState | string }) {
  const style = STATE_STYLES[status] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${style}`}>
      {status}
    </span>
  );
}
