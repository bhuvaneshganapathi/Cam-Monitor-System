import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  assertDepartmentAccess,
  getAuthorizedFactoryFilter,
  requirePermission,
} from '../../middleware/rbac.js';
import { emitScopedEvent } from '../../sockets/realtime.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { transitionWorkerTimer } from '../timers/timer.service.js';

export const alertsRouter = Router();

const listAlertsSchema = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED']).optional(),
  alertType: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const reviewActionSchema = z.object({
  reason: z.string().min(3).max(400),
});

alertsRouter.get('/', requireAuth, requirePermission('alerts:read'), async (req, res) => {
  const query = listAlertsSchema.parse(req.query);
  const auth = req.auth!;
  const factoryScope = getAuthorizedFactoryFilter(auth);

  const alerts = await prisma.alert.findMany({
    where: {
      ...(factoryScope ? { factoryId: factoryScope } : {}),
      ...(auth.departmentIds.length > 0 && !auth.isSuperAdmin
        ? { OR: [{ departmentId: { in: auth.departmentIds } }, { departmentId: null }] }
        : {}),
      ...(query.status ? { status: query.status } : {}),
    },
    include: {
      worker: { select: { id: true, employeeCode: true, name: true } },
      camera: { select: { id: true, code: true, name: true } },
      acknowledgedBy: { select: { id: true, fullName: true } },
      resolvedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: query.limit,
  });

  res.json({ data: alerts });
});

alertsRouter.post(
  '/:id/acknowledge',
  requireAuth,
  requirePermission('alerts:review'),
  async (req, res) => {
    const id = String(req.params.id);
    const alert = await prisma.alert.findUnique({ where: { id } });
    if (!alert) throw new AppError(404, 'ALERT_NOT_FOUND', 'Alert not found');
    assertDepartmentAccess(req.auth!, alert.factoryId, alert.departmentId);

    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.alert.update({
        where: { id },
        data: {
          status: 'ACKNOWLEDGED',
          acknowledgedById: req.auth!.userId,
          acknowledgedAt: now,
        },
      });
      await recordAuditLog(
        {
          factoryId: alert.factoryId,
          actorId: req.auth!.userId,
          action: 'ALERT_ACKNOWLEDGED',
          entityType: 'alert',
          entityId: id,
          beforeJson: { status: alert.status },
          afterJson: { status: next.status },
          ipAddress: req.ip ?? null,
        },
        tx
      );
      return next;
    });

    emitScopedEvent('alert:acknowledged', updated, {
      factoryId: alert.factoryId,
      departmentId: alert.departmentId,
      workerId: alert.workerId,
    });
    res.json({ data: updated });
  }
);

alertsRouter.post(
  '/:id/confirm-stationary',
  requireAuth,
  requirePermission('alerts:review'),
  async (req, res) => {
    const id = String(req.params.id);
    const body = reviewActionSchema.parse(req.body);
    const alert = await prisma.alert.findUnique({ where: { id } });
    if (!alert) throw new AppError(404, 'ALERT_NOT_FOUND', 'Alert not found');
    assertDepartmentAccess(req.auth!, alert.factoryId, alert.departmentId);

    const now = new Date();

    if (alert.workerId) {
      const openSession = await prisma.workSession.findFirst({
        where: { workerId: alert.workerId, endedAt: null },
      });
      if (openSession && openSession.status !== 'ACTIVE' && openSession.status !== 'COMPLETED') {
        await transitionWorkerTimer({
          workerId: alert.workerId,
          toState: 'ACTIVE',
          eventType: 'STATIONARY_CONFIRMED',
          actorId: req.auth!.userId,
          reason: body.reason,
          ipAddress: req.ip ?? null,
        });
      }

      await prisma.inactivityEvent.updateMany({
        where: { workerId: alert.workerId, resolvedAt: null },
        data: { status: 'CONFIRMED_STATIONARY', resolvedAt: now },
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.alert.update({
        where: { id },
        data: {
          status: 'RESOLVED',
          resolvedById: req.auth!.userId,
          resolvedAt: now,
          resolutionReason: `Confirmed stationary work: ${body.reason}`,
        },
      });
      await recordAuditLog(
        {
          factoryId: alert.factoryId,
          actorId: req.auth!.userId,
          action: 'ALERT_STATIONARY_CONFIRMED',
          entityType: 'alert',
          entityId: id,
          beforeJson: { status: alert.status },
          afterJson: { status: next.status, resolutionReason: next.resolutionReason },
          reason: body.reason,
          ipAddress: req.ip ?? null,
        },
        tx
      );
      return next;
    });

    emitScopedEvent('alert:acknowledged', updated, {
      factoryId: alert.factoryId,
      departmentId: alert.departmentId,
      workerId: alert.workerId,
    });
    res.json({ data: updated });
  }
);

alertsRouter.post(
  '/:id/confirm-inactivity',
  requireAuth,
  requirePermission('alerts:review'),
  async (req, res) => {
    const id = String(req.params.id);
    const body = reviewActionSchema.parse(req.body);
    const alert = await prisma.alert.findUnique({ where: { id } });
    if (!alert) throw new AppError(404, 'ALERT_NOT_FOUND', 'Alert not found');
    assertDepartmentAccess(req.auth!, alert.factoryId, alert.departmentId);

    const now = new Date();
    if (alert.workerId) {
      const openSession = await prisma.workSession.findFirst({
        where: { workerId: alert.workerId, endedAt: null },
      });
      if (
        openSession &&
        (openSession.status === 'ACTIVE' ||
          openSession.status === 'IDLE_PENDING' ||
          openSession.status === 'REVIEW_REQUIRED')
      ) {
        await transitionWorkerTimer({
          workerId: alert.workerId,
          toState: 'PAUSED_INACTIVE',
          eventType: 'INACTIVITY_PAUSED',
          actorId: req.auth!.userId,
          reason: body.reason,
          ipAddress: req.ip ?? null,
        });
      }

      await prisma.inactivityEvent.updateMany({
        where: { workerId: alert.workerId, resolvedAt: null },
        data: { status: 'VALIDATED_PAUSE', validatedAt: now, resolvedAt: now },
      });
    }

    const updated = await prisma.alert.update({
      where: { id },
      data: {
        status: 'RESOLVED',
        resolvedById: req.auth!.userId,
        resolvedAt: now,
        resolutionReason: `Confirmed inactivity: ${body.reason}`,
      },
    });

    emitScopedEvent('alert:acknowledged', updated, {
      factoryId: alert.factoryId,
      departmentId: alert.departmentId,
      workerId: alert.workerId,
    });
    res.json({ data: updated });
  }
);

alertsRouter.post(
  '/:id/resolve',
  requireAuth,
  requirePermission('alerts:review'),
  async (req, res) => {
    const id = String(req.params.id);
    const body = reviewActionSchema.parse(req.body);
    const alert = await prisma.alert.findUnique({ where: { id } });
    if (!alert) throw new AppError(404, 'ALERT_NOT_FOUND', 'Alert not found');
    assertDepartmentAccess(req.auth!, alert.factoryId, alert.departmentId);

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.alert.update({
        where: { id },
        data: {
          status: 'RESOLVED',
          resolvedById: req.auth!.userId,
          resolvedAt: new Date(),
          resolutionReason: body.reason,
        },
      });
      await recordAuditLog(
        {
          factoryId: alert.factoryId,
          actorId: req.auth!.userId,
          action: 'ALERT_RESOLVED',
          entityType: 'alert',
          entityId: id,
          beforeJson: { status: alert.status },
          afterJson: { status: next.status, resolutionReason: body.reason },
          reason: body.reason,
          ipAddress: req.ip ?? null,
        },
        tx
      );
      return next;
    });

    emitScopedEvent('alert:acknowledged', updated, {
      factoryId: alert.factoryId,
      departmentId: alert.departmentId,
      workerId: alert.workerId,
    });
    res.json({ data: updated });
  }
);
