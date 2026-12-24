import { useEffect, useState } from 'react';
import { formatDuration } from '../services/api';
import type { IntervalSummary } from '../types/domain';

export function LiveTimerDisplay({
  totals,
  isActive,
}: {
  totals?: IntervalSummary | null;
  isActive: boolean;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const openStartedAt = totals?.openIntervalStartedAt ?? null;
  const openIsActive = isActive && totals?.openIntervalType === 'ACTIVE' && Boolean(openStartedAt);

  useEffect(() => {
    if (!openIsActive) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [openIsActive]);

  if (!totals) {
    return <span className="font-mono font-semibold">00:00:00</span>;
  }

  let displaySeconds = totals.activeSeconds;
  if (openIsActive && openStartedAt && totals.closedActiveSeconds !== undefined) {
    const openSec = Math.max(0, Math.floor((nowMs - new Date(openStartedAt).getTime()) / 1000));
    displaySeconds = Math.max(totals.activeSeconds, totals.closedActiveSeconds + openSec);
  }

  return <span className="font-mono font-semibold">{formatDuration(displaySeconds)}</span>;
}
