import type { ActivityEventType, IdentityStatus, IntervalType, TimerState } from '@prisma/client';
import { AppError } from '../../middleware/errorHandler.js';

export const VALID_TIMER_TRANSITIONS: Record<TimerState, TimerState[]> = {
  NOT_STARTED: ['ACTIVE', 'COMPLETED'],
  ACTIVE: ['IDLE_PENDING', 'PAUSED_INACTIVE', 'ON_BREAK', 'REVIEW_REQUIRED', 'COMPLETED'],
  IDLE_PENDING: ['ACTIVE', 'PAUSED_INACTIVE', 'REVIEW_REQUIRED', 'ON_BREAK', 'COMPLETED'],
  PAUSED_INACTIVE: ['ACTIVE', 'REVIEW_REQUIRED', 'COMPLETED'],
  ON_BREAK: ['ACTIVE', 'COMPLETED'],
  REVIEW_REQUIRED: ['ACTIVE', 'PAUSED_INACTIVE', 'ON_BREAK', 'COMPLETED'],
  COMPLETED: [],
};

export function assertValidTransition(fromState: TimerState, toState: TimerState): void {
  if (fromState === toState) {
    return;
  }
  const allowed = VALID_TIMER_TRANSITIONS[fromState] ?? [];
  if (!allowed.includes(toState)) {
    throw new AppError(
      409,
      'INVALID_TIMER_TRANSITION',
      `Cannot transition timer from ${fromState} to ${toState}`
    );
  }
}

export function canAutoPauseForActivity(params: {
  activityType: ActivityEventType;
  identityStatus: IdentityStatus;
  cameraOnline: boolean;
  aiOnline: boolean;
  autoPausePolicyEnabled: boolean;
}): boolean {
  if (!params.autoPausePolicyEnabled) return false;
  if (!params.cameraOnline || !params.aiOnline) return false;
  if (params.identityStatus !== 'VERIFIED') return false;
  // UNKNOWN, REVIEW_REQUIRED, and stationary/active work NEVER auto-pause
  return params.activityType === 'POSSIBLE_INACTIVITY';
}

export interface PersistedIntervalLike {
  startedAt: Date;
  endedAt: Date | null;
  intervalType: IntervalType;
}

export interface IntervalSummary {
  activeSeconds: number;
  closedActiveSeconds: number;
  breakSeconds: number;
  pausedInactiveSeconds: number;
  openIntervalStartedAt: string | null;
  openIntervalType: IntervalType | null;
}

export function computeIntervalTotals(
  intervals: PersistedIntervalLike[],
  now: Date = new Date()
): IntervalSummary {
  let activeSeconds = 0;
  let closedActiveSeconds = 0;
  let breakSeconds = 0;
  let pausedInactiveSeconds = 0;
  let openIntervalStartedAt: string | null = null;
  let openIntervalType: IntervalType | null = null;

  for (const interval of intervals) {
    const end = interval.endedAt ?? now;
    const durationSec = Math.max(0, Math.floor((end.getTime() - interval.startedAt.getTime()) / 1000));
    if (interval.intervalType === 'ACTIVE') {
      activeSeconds += durationSec;
      if (interval.endedAt !== null) {
        closedActiveSeconds += durationSec;
      }
    } else if (interval.intervalType === 'BREAK') {
      breakSeconds += durationSec;
    } else if (interval.intervalType === 'PAUSED_INACTIVE') {
      pausedInactiveSeconds += durationSec;
    }

    if (interval.endedAt === null) {
      openIntervalStartedAt = interval.startedAt.toISOString();
      openIntervalType = interval.intervalType;
    }
  }

  return {
    activeSeconds,
    closedActiveSeconds,
    breakSeconds,
    pausedInactiveSeconds,
    openIntervalStartedAt,
    openIntervalType,
  };
}
