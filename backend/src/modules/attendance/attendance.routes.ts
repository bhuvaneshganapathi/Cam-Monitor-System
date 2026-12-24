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
import { recordAuditLog } from '../audit/audit.service.js';

export const attendanceRouter = Router();

const checkInSchema = z.object({
  workerId: z.string().uuid(),
  shiftId: z.string().uuid().optional(),
  checkInAt: z.iso.datetime().optional(),
});

const checkOutSchema = z.object({
  workerId: z.string().uuid(),
  checkOutAt: z.iso.datetime().optional(),
});

attendanceRouter.get('/', requireAuth, requirePermission('workers:read'), async (req, res) => {
  const factoryScope = getAuthorizedFactoryFilter(req.auth!);
  const records = await prisma.attendanceRecord.findMany({
    where: {
      worker: factoryScope ? { factoryId: factoryScope } : {},
    },
    include: {
      worker: { select: { id: true, employeeCode: true, name: true, departmentId: true } },
      shift: { select: { id: true, name: true, startTime: true, endTime: true } },
    },
    orderBy: { checkInAt: 'desc' },
    take: 100,
  });
  res.json({ data: records });
});

attendanceRouter.post(
  '/check-in',
  requireAuth,
  requirePermission('attendance:manage'),
  async (req, res) => {
    const body = checkInSchema.parse(req.body);
    const worker = await prisma.worker.findUnique({ where: { id: body.workerId } });
    if (!worker || worker.status !== 'ACTIVE') {
      throw new AppError(404, 'WORKER_NOT_FOUND', 'Active worker not found');
    }
    assertDepartmentAccess(req.auth!, worker.factoryId, worker.departmentId);

    const shiftId = body.shiftId ?? worker.shiftId;
    if (!shiftId) {
      throw new AppError(400, 'SHIFT_REQUIRED', 'Worker has no assigned shift; specify shiftId');
    }

    const openRecord = await prisma.attendanceRecord.findFirst({
      where: { workerId: worker.id, status: 'CHECKED_IN', checkOutAt: null },
    });
    if (openRecord) {
      throw new AppError(409, 'ALREADY_CHECKED_IN', 'Worker is already checked in');
    }

    const checkInAt = body.checkInAt ? new Date(body.checkInAt) : new Date();
    const record = await prisma.$transaction(async (tx) => {
      const created = await tx.attendanceRecord.create({
        data: {
          workerId: worker.id,
          shiftId,
          checkInAt,
          status: 'CHECKED_IN',
        },
        include: {
          worker: { select: { id: true, employeeCode: true, name: true } },
          shift: { select: { id: true, name: true } },
        },
      });
      await recordAuditLog(
        {
          factoryId: worker.factoryId,
          actorId: req.auth!.userId,
          action: 'ATTENDANCE_CHECK_IN',
          entityType: 'attendance_record',
          entityId: created.id,
          afterJson: { workerId: worker.id, shiftId, checkInAt: checkInAt.toISOString() },
          ipAddress: req.ip ?? null,
        },
        tx
      );
      return created;
    });

    res.status(201).json({ data: record });
  }
);

attendanceRouter.post(
  '/check-out',
  requireAuth,
  requirePermission('attendance:manage'),
  async (req, res) => {
    const body = checkOutSchema.parse(req.body);
    const worker = await prisma.worker.findUnique({ where: { id: body.workerId } });
    if (!worker) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found');
    assertDepartmentAccess(req.auth!, worker.factoryId, worker.departmentId);

    const openRecord = await prisma.attendanceRecord.findFirst({
      where: { workerId: worker.id, status: 'CHECKED_IN', checkOutAt: null },
      orderBy: { checkInAt: 'desc' },
    });
    if (!openRecord) {
      throw new AppError(404, 'NO_OPEN_ATTENDANCE', 'No open attendance check-in found');
    }

    const checkOutAt = body.checkOutAt ? new Date(body.checkOutAt) : new Date();
    if (checkOutAt < openRecord.checkInAt) {
      throw new AppError(400, 'INVALID_TIMESTAMP', 'Check-out time cannot precede check-in time');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.attendanceRecord.update({
        where: { id: openRecord.id },
        data: { checkOutAt, status: 'CHECKED_OUT' },
      });
      await recordAuditLog(
        {
          factoryId: worker.factoryId,
          actorId: req.auth!.userId,
          action: 'ATTENDANCE_CHECK_OUT',
          entityType: 'attendance_record',
          entityId: openRecord.id,
          beforeJson: { status: openRecord.status },
          afterJson: { status: next.status, checkOutAt: checkOutAt.toISOString() },
          ipAddress: req.ip ?? null,
        },
        tx
      );
      return next;
    });

    res.json({ data: updated });
  }
);
