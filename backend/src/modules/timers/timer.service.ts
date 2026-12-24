import crypto from 'node:crypto';
import type { IntervalType, Prisma, TimerEventType, TimerState } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { AppError } from '../../middleware/errorHandler.js';
import { emitScopedEvent } from '../../sockets/realtime.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { assertValidTransition, computeIntervalTotals } from './timer.state-machine.js';

export interface TransitionParams {
  workerId: string;
  toState: TimerState;
  eventType: TimerEventType;
  actorId?: string | null;
  reason?: string | null;
  idempotencyKey?: string;
  sourceEventId?: string | null;
  occurredAt?: Date;
  requireReason?: boolean;
  ipAddress?: string | null;
}

function targetIntervalTypeForState(state: TimerState): IntervalType | null {
  if (state === 'ACTIVE' || state === 'IDLE_PENDING' || state === 'REVIEW_REQUIRED') {
    return 'ACTIVE';
  }
  if (state === 'ON_BREAK') {
    return 'BREAK';
  }
  if (state === 'PAUSED_INACTIVE') {
    return 'PAUSED_INACTIVE';
  }
  return null;
}

export async function getWorkerTimerSnapshot(workerId: string) {
  const worker = await prisma.worker.findUnique({
    where: { id: workerId },
    select: { id: true, factoryId: true, departmentId: true, employeeCode: true, name: true },
  });
  if (!worker) {
    throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
  }

  const session = await prisma.workSession.findFirst({
    where: { workerId },
    orderBy: { startedAt: 'desc' },
    include: {
      intervals: { orderBy: { startedAt: 'asc' } },
      timerEvents: { orderBy: { occurredAt: 'desc' }, take: 20 },
    },
  });

  if (!session) {
    return {
      worker,
      session: null,
      status: 'NOT_STARTED' as TimerState,
      totals: computeIntervalTotals([]),
      intervals: [],
      recentEvents: [],
    };
  }

  return {
    worker,
    session: {
      id: session.id,
      status: session.status,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      attendanceId: session.attendanceId,
    },
    status: session.status,
    totals: computeIntervalTotals(session.intervals),
    intervals: session.intervals,
    recentEvents: session.timerEvents,
  };
}

export async function startWorkerSession(params: {
  workerId: string;
  actorId: string;
  reason?: string;
  idempotencyKey?: string;
  requireVerifiedAssignment?: boolean;
  ipAddress?: string | null;
}) {
  const idempotencyKey = params.idempotencyKey ?? `start:${params.workerId}:${crypto.randomUUID()}`;
  const now = new Date();

  const existingEvent = await prisma.timerEvent.findUnique({
    where: { idempotencyKey },
    include: { workSession: { include: { intervals: true } } },
  });
  if (existingEvent) {
    return {
      idempotentReplay: true,
      session: existingEvent.workSession,
      totals: computeIntervalTotals(existingEvent.workSession.intervals, now),
    };
  }

  const worker = await prisma.worker.findUnique({ where: { id: params.workerId } });
  if (!worker || worker.status !== 'ACTIVE') {
    throw new AppError(404, 'WORKER_NOT_FOUND', 'Active worker not found');
  }

  const attendance = await prisma.attendanceRecord.findFirst({
    where: { workerId: worker.id, status: 'CHECKED_IN', checkOutAt: null },
    orderBy: { checkInAt: 'desc' },
  });
  if (!attendance) {
    throw new AppError(
      409,
      'ATTENDANCE_REQUIRED',
      'Worker must be checked in before starting a work timer'
    );
  }

  if (params.requireVerifiedAssignment) {
    const activeAssignment = await prisma.workerCameraAssignment.findFirst({
      where: {
        workerId: worker.id,
        identityStatus: 'VERIFIED',
        validTo: null,
      },
    });
    if (!activeAssignment) {
      throw new AppError(
        409,
        'VERIFIED_TRACK_REQUIRED',
        'A verified worker-track association is required before starting'
      );
    }
  }

  const result = await prisma.$transaction(async (tx) => {
    const existingOpen = await tx.workSession.findFirst({
      where: { workerId: worker.id, endedAt: null },
      include: { intervals: true },
    });

    if (existingOpen && existingOpen.status === 'ACTIVE') {
      return { session: existingOpen, idempotentReplay: false };
    }

    const session = existingOpen
      ? await tx.workSession.update({
          where: { id: existingOpen.id },
          data: { status: 'ACTIVE' },
        })
      : await tx.workSession.create({
          data: {
            factoryId: worker.factoryId,
            workerId: worker.id,
            attendanceId: attendance.id,
            status: 'ACTIVE',
            startedAt: now,
          },
        });

    const openInterval = await tx.workInterval.findFirst({
      where: { workSessionId: session.id, endedAt: null },
    });
    if (!openInterval) {
      await tx.workInterval.create({
        data: {
          workSessionId: session.id,
          startedAt: now,
          endedAt: null,
          intervalType: 'ACTIVE',
        },
      });
    }

    await tx.timerEvent.create({
      data: {
        workSessionId: session.id,
        eventType: 'WORK_STARTED',
        fromState: existingOpen?.status ?? 'NOT_STARTED',
        toState: 'ACTIVE',
        actorId: params.actorId,
        reason: params.reason ?? 'Authorized work session started',
        idempotencyKey,
        occurredAt: now,
      },
    });

    await recordAuditLog(
      {
        factoryId: worker.factoryId,
        actorId: params.actorId,
        action: 'TIMER_STARTED',
        entityType: 'work_session',
        entityId: session.id,
        afterJson: { workerId: worker.id, status: 'ACTIVE' },
        reason: params.reason ?? null,
        ipAddress: params.ipAddress ?? null,
      },
      tx
    );

    const hydrated = await tx.workSession.findUniqueOrThrow({
      where: { id: session.id },
      include: { intervals: { orderBy: { startedAt: 'asc' } } },
    });

    return { session: hydrated, idempotentReplay: false };
  });

  const totals = computeIntervalTotals(result.session.intervals, now);
  emitScopedEvent(
    'worker:timer_updated',
    {
      workerId: worker.id,
      sessionId: result.session.id,
      status: result.session.status,
      totals,
      timestamp: now.toISOString(),
    },
    { factoryId: worker.factoryId, departmentId: worker.departmentId, workerId: worker.id }
  );

  return {
    idempotentReplay: result.idempotentReplay,
    session: result.session,
    totals,
  };
}

export async function transitionWorkerTimer(params: TransitionParams) {
  const now = params.occurredAt ?? new Date();
  const idempotencyKey =
    params.idempotencyKey ?? `${params.eventType}:${params.workerId}:${crypto.randomUUID()}`;

  const replay = await prisma.timerEvent.findUnique({
    where: { idempotencyKey },
    include: { workSession: { include: { intervals: { orderBy: { startedAt: 'asc' } } } } },
  });
  if (replay) {
    return {
      idempotentReplay: true,
      session: replay.workSession,
      totals: computeIntervalTotals(replay.workSession.intervals, now),
    };
  }

  if (params.requireReason && (!params.reason || params.reason.trim().length < 3)) {
    throw new AppError(400, 'REASON_REQUIRED', 'A supervisor reason is required for this transition');
  }

  const worker = await prisma.worker.findUnique({ where: { id: params.workerId } });
  if (!worker) {
    throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
  }

  const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const openSession = await tx.workSession.findFirst({
      where: { workerId: worker.id, endedAt: null },
      orderBy: { startedAt: 'desc' },
    });
    if (!openSession) {
      throw new AppError(409, 'NO_OPEN_SESSION', 'Worker has no open work session');
    }

    // Row lock to serialize concurrent transitions on the same work_session
    await tx.$queryRaw`SELECT id FROM work_sessions WHERE id = ${openSession.id}::uuid FOR UPDATE`;

    const lockedSession = await tx.workSession.findUniqueOrThrow({
      where: { id: openSession.id },
    });

    const fromState = lockedSession.status;
    assertValidTransition(fromState, params.toState);

    if (fromState !== params.toState) {
      const currentIntervalType = targetIntervalTypeForState(fromState);
      const nextIntervalType = targetIntervalTypeForState(params.toState);

      if (currentIntervalType !== nextIntervalType) {
        await tx.workInterval.updateMany({
          where: { workSessionId: lockedSession.id, endedAt: null },
          data: { endedAt: now },
        });

        if (nextIntervalType !== null) {
          await tx.workInterval.create({
            data: {
              workSessionId: lockedSession.id,
              startedAt: now,
              endedAt: null,
              intervalType: nextIntervalType,
              sourceEventId: params.sourceEventId ?? null,
            },
          });
        }
      }

      await tx.workSession.update({
        where: { id: lockedSession.id },
        data: {
          status: params.toState,
          ...(params.toState === 'COMPLETED' ? { endedAt: now } : {}),
        },
      });
    }

    await tx.timerEvent.create({
      data: {
        workSessionId: lockedSession.id,
        eventType: params.eventType,
        fromState,
        toState: params.toState,
        actorId: params.actorId ?? null,
        reason: params.reason ?? null,
        idempotencyKey,
        occurredAt: now,
      },
    });

    if (params.actorId) {
      await recordAuditLog(
        {
          factoryId: worker.factoryId,
          actorId: params.actorId,
          action: `TIMER_${params.eventType}`,
          entityType: 'work_session',
          entityId: lockedSession.id,
          beforeJson: { status: fromState },
          afterJson: { status: params.toState },
          reason: params.reason ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx
      );
    }

    const hydrated = await tx.workSession.findUniqueOrThrow({
      where: { id: lockedSession.id },
      include: { intervals: { orderBy: { startedAt: 'asc' } } },
    });

    return { session: hydrated, fromState };
  });

  const totals = computeIntervalTotals(outcome.session.intervals, now);
  const socketPayload = {
    workerId: worker.id,
    sessionId: outcome.session.id,
    fromState: outcome.fromState,
    status: outcome.session.status,
    totals,
    reason: params.reason ?? null,
    timestamp: now.toISOString(),
  };

  const target = {
    factoryId: worker.factoryId,
    departmentId: worker.departmentId,
    workerId: worker.id,
  };
  emitScopedEvent('worker:timer_updated', socketPayload, target);

  if (params.toState === 'PAUSED_INACTIVE' && outcome.fromState !== 'PAUSED_INACTIVE') {
    emitScopedEvent('worker:timer_paused', socketPayload, target);
  } else if (params.toState === 'ACTIVE' && outcome.fromState === 'PAUSED_INACTIVE') {
    emitScopedEvent('worker:timer_resumed', socketPayload, target);
  } else if (params.toState === 'IDLE_PENDING') {
    emitScopedEvent('worker:inactivity_warning', socketPayload, target);
  }

  return {
    idempotentReplay: false,
    session: outcome.session,
    totals,
  };
}

export async function correctWorkerInterval(params: {
  intervalId: string;
  actorId: string;
  startedAt: Date;
  endedAt: Date | null;
  intervalType: IntervalType;
  reason: string;
  ipAddress?: string | null;
}) {
  if (params.endedAt && params.endedAt < params.startedAt) {
    throw new AppError(400, 'NEGATIVE_DURATION', 'Interval end cannot be before start');
  }
  if (!params.reason || params.reason.trim().length < 5) {
    throw new AppError(400, 'REASON_REQUIRED', 'A detailed reason is required for timer corrections');
  }

  const existing = await prisma.workInterval.findUnique({
    where: { id: params.intervalId },
    include: { workSession: { include: { worker: true } } },
  });
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Work interval not found');
  }

  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.workInterval.update({
      where: { id: params.intervalId },
      data: {
        startedAt: params.startedAt,
        endedAt: params.endedAt,
        intervalType: params.intervalType,
      },
    });

    await tx.timerEvent.create({
      data: {
        workSessionId: existing.workSessionId,
        eventType: 'MANUAL_CORRECTION',
        fromState: existing.workSession.status,
        toState: existing.workSession.status,
        actorId: params.actorId,
        reason: params.reason,
        idempotencyKey: `correction:${params.intervalId}:${crypto.randomUUID()}`,
      },
    });

    await recordAuditLog(
      {
        factoryId: existing.workSession.factoryId,
        actorId: params.actorId,
        action: 'TIMER_INTERVAL_CORRECTED',
        entityType: 'work_interval',
        entityId: existing.id,
        beforeJson: {
          startedAt: existing.startedAt,
          endedAt: existing.endedAt,
          intervalType: existing.intervalType,
        },
        afterJson: {
          startedAt: next.startedAt,
          endedAt: next.endedAt,
          intervalType: next.intervalType,
        },
        reason: params.reason,
        ipAddress: params.ipAddress ?? null,
      },
      tx
    );

    return next;
  });

  emitScopedEvent(
    'worker:timer_updated',
    { workerId: existing.workSession.workerId, sessionId: existing.workSessionId },
    {
      factoryId: existing.workSession.factoryId,
      departmentId: existing.workSession.worker.departmentId,
      workerId: existing.workSession.workerId,
    }
  );

  return updated;
}

export async function recoverActiveTimersOnBoot() {
  const openSessions = await prisma.workSession.findMany({
    where: { endedAt: null },
    include: { intervals: true },
  });
  return openSessions.map((session) => ({
    sessionId: session.id,
    workerId: session.workerId,
    status: session.status,
    totals: computeIntervalTotals(session.intervals),
  }));
}
