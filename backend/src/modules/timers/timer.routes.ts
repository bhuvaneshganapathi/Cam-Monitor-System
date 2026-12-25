import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { assertDepartmentAccess, requirePermission } from '../../middleware/rbac.js';
import {
  correctWorkerInterval,
  startWorkerSession,
  transitionWorkerTimer,
} from './timer.service.js';

export const timersRouter = Router();

const startTimerSchema = z.object({
  workerId: z.string().uuid(),
  reason: z.string().max(300).optional(),
  idempotencyKey: z.string().min(4).max(160).optional(),
  requireVerifiedAssignment: z.boolean().optional(),
});

const transitionSchema = z.object({
  workerId: z.string().uuid(),
  reason: z.string().min(3).max(300).optional(),
  idempotencyKey: z.string().min(4).max(160).optional(),
});

const correctIntervalSchema = z.object({
  intervalId: z.string().uuid(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  intervalType: z.enum(['ACTIVE', 'BREAK', 'PAUSED_INACTIVE']),
  reason: z.string().min(5).max(300),
});

async function authorizeWorkerTimerOp(workerId: string, reqAuth: Express.Request['auth']) {
  const worker = await prisma.worker.findUnique({ where: { id: workerId } });
  if (!worker) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
  assertDepartmentAccess(reqAuth!, worker.factoryId, worker.departmentId);
  return worker;
}

timersRouter.post('/start', requireAuth, requirePermission('timers:manage'), async (req, res) => {
  const body = startTimerSchema.parse(req.body);
  await authorizeWorkerTimerOp(body.workerId, req.auth);

  const result = await startWorkerSession({
    workerId: body.workerId,
    actorId: req.auth!.userId,
    reason: body.reason,
    idempotencyKey: body.idempotencyKey,
    requireVerifiedAssignment: body.requireVerifiedAssignment,
    ipAddress: req.ip ?? null,
  });

  res.status(result.idempotentReplay ? 200 : 201).json({ data: result });
});

timersRouter.post('/pause', requireAuth, requirePermission('timers:manage'), async (req, res) => {
  const body = transitionSchema.parse(req.body);
  await authorizeWorkerTimerOp(body.workerId, req.auth);

  const result = await transitionWorkerTimer({
    workerId: body.workerId,
    toState: 'PAUSED_INACTIVE',
    eventType: 'INACTIVITY_PAUSED',
    actorId: req.auth!.userId,
    reason: body.reason,
    idempotencyKey: body.idempotencyKey,
    requireReason: true,
    ipAddress: req.ip ?? null,
  });

  res.json({ data: result });
});

timersRouter.post('/break', requireAuth, requirePermission('timers:manage'), async (req, res) => {
  const body = transitionSchema.parse(req.body);
  await authorizeWorkerTimerOp(body.workerId, req.auth);

  const result = await transitionWorkerTimer({
    workerId: body.workerId,
    toState: 'ON_BREAK',
    eventType: 'BREAK_STARTED',
    actorId: req.auth!.userId,
    reason: body.reason ?? 'Authorised break',
    idempotencyKey: body.idempotencyKey,
    ipAddress: req.ip ?? null,
  });

  res.json({ data: result });
});

timersRouter.post('/resume', requireAuth, requirePermission('timers:manage'), async (req, res) => {
  const body = transitionSchema.parse(req.body);
  await authorizeWorkerTimerOp(body.workerId, req.auth);

  const result = await transitionWorkerTimer({
    workerId: body.workerId,
    toState: 'ACTIVE',
    eventType: 'WORK_RESUMED',
    actorId: req.auth!.userId,
    reason: body.reason ?? 'Authorised resume',
    idempotencyKey: body.idempotencyKey,
    ipAddress: req.ip ?? null,
  });

  res.json({ data: result });
});

timersRouter.post('/stop', requireAuth, requirePermission('timers:manage'), async (req, res) => {
  const body = transitionSchema.parse(req.body);
  await authorizeWorkerTimerOp(body.workerId, req.auth);

  const result = await transitionWorkerTimer({
    workerId: body.workerId,
    toState: 'COMPLETED',
    eventType: 'SESSION_COMPLETED',
    actorId: req.auth!.userId,
    reason: body.reason ?? 'Shift session completed',
    idempotencyKey: body.idempotencyKey,
    ipAddress: req.ip ?? null,
  });

  res.json({ data: result });
});

timersRouter.post('/correct', requireAuth, requirePermission('timers:correct'), async (req, res) => {
  const body = correctIntervalSchema.parse(req.body);
  const interval = await prisma.workInterval.findUnique({
    where: { id: body.intervalId },
    include: { workSession: { include: { worker: true } } },
  });
  if (!interval) throw new AppError(404, 'NOT_FOUND', 'Interval not found');
  assertDepartmentAccess(
    req.auth!,
    interval.workSession.factoryId,
    interval.workSession.worker.departmentId
  );

  const updated = await correctWorkerInterval({
    intervalId: body.intervalId,
    actorId: req.auth!.userId,
    startedAt: new Date(body.startedAt),
    endedAt: body.endedAt ? new Date(body.endedAt) : null,
    intervalType: body.intervalType,
    reason: body.reason,
    ipAddress: req.ip ?? null,
  });

  res.json({ data: updated });
});

const pauseOffCameraSchema = z.object({
  activeWorkerIdsOnCamera: z.array(z.string().uuid()),
  reason: z.string().min(3).max(300).optional(),
});

timersRouter.post(
  '/pause-off-camera',
  requireAuth,
  requirePermission('timers:manage'),
  async (req, res) => {
    const body = pauseOffCameraSchema.parse(req.body);
    const activeSet = new Set(body.activeWorkerIdsOnCamera);

    const openSessions = await prisma.workSession.findMany({
      where: {
        endedAt: null,
        status: { in: ['ACTIVE', 'IDLE_PENDING'] },
        ...(req.auth!.isSuperAdmin
          ? {}
          : { factoryId: { in: req.auth!.factoryIds } }),
      },
      include: { worker: true },
    });

    const pausedWorkerIds: string[] = [];
    for (const s of openSessions) {
      if (!activeSet.has(s.workerId)) {
        await transitionWorkerTimer({
          workerId: s.workerId,
          toState: 'PAUSED_INACTIVE',
          eventType: 'INACTIVITY_PAUSED',
          actorId: req.auth!.userId,
          reason: body.reason ?? 'Worker not actively working on camera',
          requireReason: true,
          ipAddress: req.ip ?? null,
        });
        pausedWorkerIds.push(s.workerId);
      }
    }

    res.json({ data: { pausedCount: pausedWorkerIds.length, pausedWorkerIds } });
  }
);
