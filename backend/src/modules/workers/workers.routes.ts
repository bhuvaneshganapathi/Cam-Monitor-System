import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  assertDepartmentAccess,
  assertFactoryAccess,
  assertWorkerReadAccess,
  getAuthorizedFactoryFilter,
  requireAnyPermission,
  requirePermission,
} from '../../middleware/rbac.js';
import { emitScopedEvent } from '../../sockets/realtime.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { getWorkerTimerSnapshot } from '../timers/timer.service.js';
import { computeIntervalTotals } from '../timers/timer.state-machine.js';

export const workersRouter = Router();

const createWorkerSchema = z.object({
  factoryId: z.string().uuid(),
  departmentId: z.string().uuid(),
  workstationId: z.string().uuid().optional().nullable(),
  shiftId: z.string().uuid().optional().nullable(),
  userId: z.string().uuid().optional().nullable(),
  employeeCode: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  badgeUid: z.string().min(3).max(80).optional(),
});

const updateWorkerSchema = z.object({
  departmentId: z.string().uuid().optional(),
  workstationId: z.string().uuid().nullable().optional(),
  shiftId: z.string().uuid().nullable().optional(),
  name: z.string().min(2).max(120).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

const issueBadgeSchema = z.object({
  badgeUid: z.string().min(3).max(80),
});

const disputeSchema = z.object({
  inactivityEventId: z.string().uuid().optional(),
  reason: z.string().min(5).max(500),
});

workersRouter.get(
  '/',
  requireAuth,
  requireAnyPermission('workers:read', 'self:read'),
  async (req, res) => {
    const auth = req.auth!;
    const isSelfOnly =
      !auth.isSuperAdmin && !auth.permissions.includes('workers:read') && auth.permissions.includes('self:read');

    if (isSelfOnly) {
      if (!auth.workerId) {
        res.json({ data: [] });
        return;
      }
      const selfWorker = await prisma.worker.findUnique({
        where: { id: auth.workerId },
        include: {
          department: { select: { id: true, name: true } },
          workstation: { select: { id: true, name: true, code: true } },
          shift: { select: { id: true, name: true, startTime: true, endTime: true } },
          workSessions: {
            where: { endedAt: null },
            include: { intervals: true },
            take: 1,
          },
          attendanceRecords: {
            where: { status: 'CHECKED_IN', checkOutAt: null },
            take: 1,
          },
        },
      });
      res.json({
        data: selfWorker
          ? [
              {
                ...selfWorker,
                activeTimer: selfWorker.workSessions[0]
                  ? {
                      status: selfWorker.workSessions[0].status,
                      totals: computeIntervalTotals(selfWorker.workSessions[0].intervals),
                    }
                  : null,
              },
            ]
          : [],
      });
      return;
    }

    const factoryScope = getAuthorizedFactoryFilter(auth);
    const workers = await prisma.worker.findMany({
      where: {
        ...(factoryScope ? { factoryId: factoryScope } : {}),
        ...(auth.departmentIds.length > 0 && !auth.isSuperAdmin
          ? { departmentId: { in: auth.departmentIds } }
          : {}),
      },
      include: {
        department: { select: { id: true, name: true } },
        workstation: { select: { id: true, name: true, code: true } },
        shift: { select: { id: true, name: true, startTime: true, endTime: true } },
        badges: { where: { revokedAt: null }, select: { id: true, badgeUid: true, issuedAt: true } },
        attendanceRecords: {
          where: { status: 'CHECKED_IN', checkOutAt: null },
          take: 1,
        },
        workSessions: {
          where: { endedAt: null },
          include: { intervals: true },
          take: 1,
        },
      },
      orderBy: { employeeCode: 'asc' },
    });

    res.json({
      data: workers.map((w) => ({
        ...w,
        activeTimer: w.workSessions[0]
          ? {
              sessionId: w.workSessions[0].id,
              status: w.workSessions[0].status,
              totals: computeIntervalTotals(w.workSessions[0].intervals),
            }
          : {
              sessionId: null,
              status: 'NOT_STARTED',
              totals: computeIntervalTotals([]),
            },
      })),
    });
  }
);

workersRouter.post('/', requireAuth, requirePermission('workers:write'), async (req, res) => {
  const body = createWorkerSchema.parse(req.body);
  assertFactoryAccess(req.auth!, body.factoryId);

  const dept = await prisma.department.findUnique({ where: { id: body.departmentId } });
  if (!dept || dept.factoryId !== body.factoryId) {
    throw new AppError(400, 'INVALID_DEPARTMENT', 'Department does not belong to factory');
  }

  const existing = await prisma.worker.findUnique({
    where: { factoryId_employeeCode: { factoryId: body.factoryId, employeeCode: body.employeeCode } },
  });
  if (existing) {
    throw new AppError(409, 'EMPLOYEE_CODE_EXISTS', 'Employee code already registered in this factory');
  }

  const worker = await prisma.$transaction(async (tx) => {
    const created = await tx.worker.create({
      data: {
        factoryId: body.factoryId,
        departmentId: body.departmentId,
        workstationId: body.workstationId ?? null,
        shiftId: body.shiftId ?? null,
        userId: body.userId ?? null,
        employeeCode: body.employeeCode,
        name: body.name,
      },
    });

    if (body.badgeUid) {
      await tx.workerBadge.create({
        data: {
          workerId: created.id,
          badgeUid: body.badgeUid,
          badgeHash: crypto.createHash('sha256').update(body.badgeUid).digest('hex'),
        },
      });
    }

    await recordAuditLog(
      {
        factoryId: body.factoryId,
        actorId: req.auth!.userId,
        action: 'WORKER_CREATED',
        entityType: 'worker',
        entityId: created.id,
        afterJson: { employeeCode: created.employeeCode, name: created.name },
        ipAddress: req.ip ?? null,
      },
      tx
    );

    return created;
  });

  res.status(201).json({ data: worker });
});

workersRouter.get(
  '/:id',
  requireAuth,
  requireAnyPermission('workers:read', 'self:read'),
  async (req, res) => {
    const worker = await prisma.worker.findUnique({
      where: { id: String(req.params.id) },
      include: {
        department: true,
        workstation: true,
        shift: true,
        badges: { where: { revokedAt: null } },
      },
    });
    if (!worker) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
    assertWorkerReadAccess(req.auth!, worker);
    res.json({ data: worker });
  }
);

workersRouter.patch('/:id', requireAuth, requirePermission('workers:write'), async (req, res) => {
  const id = String(req.params.id);
  const body = updateWorkerSchema.parse(req.body);
  const existing = await prisma.worker.findUnique({ where: { id } });
  if (!existing) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
  assertDepartmentAccess(req.auth!, existing.factoryId, existing.departmentId);

  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.worker.update({ where: { id }, data: body });
    await recordAuditLog(
      {
        factoryId: existing.factoryId,
        actorId: req.auth!.userId,
        action: 'WORKER_UPDATED',
        entityType: 'worker',
        entityId: id,
        beforeJson: existing,
        afterJson: next,
        ipAddress: req.ip ?? null,
      },
      tx
    );
    return next;
  });

  res.json({ data: updated });
});

workersRouter.post(
  '/:id/badges',
  requireAuth,
  requirePermission('workers:write'),
  async (req, res) => {
    const id = String(req.params.id);
    const body = issueBadgeSchema.parse(req.body);
    const worker = await prisma.worker.findUnique({ where: { id } });
    if (!worker) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
    assertDepartmentAccess(req.auth!, worker.factoryId, worker.departmentId);

    const badgeHash = crypto.createHash('sha256').update(body.badgeUid).digest('hex');
    const badge = await prisma.$transaction(async (tx) => {
      await tx.workerBadge.updateMany({
        where: { workerId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return tx.workerBadge.create({
        data: {
          workerId: id,
          badgeUid: body.badgeUid,
          badgeHash,
        },
      });
    });

    res.status(201).json({ data: badge });
  }
);

workersRouter.get(
  '/:id/timer',
  requireAuth,
  requireAnyPermission('workers:read', 'self:read'),
  async (req, res) => {
    const worker = await prisma.worker.findUnique({ where: { id: String(req.params.id) } });
    if (!worker) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
    assertWorkerReadAccess(req.auth!, worker);

    const snapshot = await getWorkerTimerSnapshot(worker.id);
    res.json({ data: snapshot });
  }
);

workersRouter.get(
  '/:id/activity',
  requireAuth,
  requireAnyPermission('workers:read', 'self:read'),
  async (req, res) => {
    const worker = await prisma.worker.findUnique({ where: { id: String(req.params.id) } });
    if (!worker) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
    assertWorkerReadAccess(req.auth!, worker);

    const events = await prisma.activityEvent.findMany({
      where: { workerId: worker.id },
      orderBy: { observedAt: 'desc' },
      take: 100,
    });
    res.json({ data: events });
  }
);

workersRouter.get(
  '/:id/history',
  requireAuth,
  requireAnyPermission('workers:read', 'self:read'),
  async (req, res) => {
    const worker = await prisma.worker.findUnique({ where: { id: String(req.params.id) } });
    if (!worker) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
    assertWorkerReadAccess(req.auth!, worker);

    const [attendance, sessions, inactivity, alerts] = await Promise.all([
      prisma.attendanceRecord.findMany({
        where: { workerId: worker.id },
        orderBy: { checkInAt: 'desc' },
        take: 30,
      }),
      prisma.workSession.findMany({
        where: { workerId: worker.id },
        include: {
          intervals: { orderBy: { startedAt: 'asc' } },
          timerEvents: { orderBy: { occurredAt: 'desc' }, take: 50 },
        },
        orderBy: { startedAt: 'desc' },
        take: 15,
      }),
      prisma.inactivityEvent.findMany({
        where: { workerId: worker.id },
        orderBy: { startAt: 'desc' },
        take: 30,
      }),
      prisma.alert.findMany({
        where: { workerId: worker.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ]);

    res.json({
      data: {
        attendance,
        sessions: sessions.map((s) => ({
          ...s,
          totals: computeIntervalTotals(s.intervals),
        })),
        inactivity,
        alerts,
      },
    });
  }
);

workersRouter.post(
  '/:id/disputes',
  requireAuth,
  requireAnyPermission('self:dispute', 'workers:read'),
  async (req, res) => {
    const worker = await prisma.worker.findUnique({ where: { id: String(req.params.id) } });
    if (!worker) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
    assertWorkerReadAccess(req.auth!, worker);

    const body = disputeSchema.parse(req.body);

    const alert = await prisma.$transaction(async (tx) => {
      if (body.inactivityEventId) {
        await tx.inactivityEvent.updateMany({
          where: { id: body.inactivityEventId, workerId: worker.id },
          data: { status: 'DISPUTED' },
        });
      }

      const createdAlert = await tx.alert.create({
        data: {
          factoryId: worker.factoryId,
          departmentId: worker.departmentId,
          workerId: worker.id,
          alertType: 'DISPUTE_SUBMITTED',
          severity: 'INFO',
          status: 'OPEN',
          title: `Worker dispute: ${worker.name} (${worker.employeeCode})`,
          message: body.reason,
        },
      });

      await recordAuditLog(
        {
          factoryId: worker.factoryId,
          actorId: req.auth!.userId,
          action: 'WORKER_DISPUTE_SUBMITTED',
          entityType: 'alert',
          entityId: createdAlert.id,
          afterJson: { workerId: worker.id, reason: body.reason },
          reason: body.reason,
          ipAddress: req.ip ?? null,
        },
        tx
      );

      return createdAlert;
    });

    emitScopedEvent('alert:created', alert, {
      factoryId: worker.factoryId,
      departmentId: worker.departmentId,
      workerId: worker.id,
    });

    res.status(201).json({ data: alert });
  }
);
