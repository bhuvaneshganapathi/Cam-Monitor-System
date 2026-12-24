import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  assertFactoryAccess,
  getAuthorizedFactoryFilter,
  requireAnyPermission,
  requirePermission,
} from '../../middleware/rbac.js';
import { recordAuditLog } from '../audit/audit.service.js';

export const factoriesRouter = Router();

const createFactorySchema = z.object({
  name: z.string().min(2).max(120),
  code: z.string().min(2).max(40),
  address: z.string().max(240).optional(),
  timezone: z.string().min(2).max(60).default('UTC'),
});

const createDepartmentSchema = z.object({
  factoryId: z.string().uuid(),
  name: z.string().min(2).max(120),
  code: z.string().min(2).max(40),
});

const createWorkstationSchema = z.object({
  departmentId: z.string().uuid(),
  name: z.string().min(2).max(120),
  code: z.string().min(2).max(40),
  expectedTask: z.string().max(64).optional(),
});

const createShiftSchema = z.object({
  factoryId: z.string().uuid(),
  policyId: z.string().uuid().optional(),
  name: z.string().min(2).max(100),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
});

const updatePolicySchema = z.object({
  samplingWindowSeconds: z.number().int().min(1).max(30).optional(),
  stationaryCandidateSec: z.number().int().min(3).max(300).optional(),
  warningPeriodSeconds: z.number().int().min(1).max(300).optional(),
  inactivityValidationSec: z.number().int().min(5).max(600).optional(),
  resumeValidationSeconds: z.number().int().min(1).max(60).optional(),
  autoPauseOnValidatedIdle: z.boolean().optional(),
});

factoriesRouter.get('/', requireAuth, async (req, res) => {
  const filter = getAuthorizedFactoryFilter(req.auth!);
  const factories = await prisma.factory.findMany({
    where: filter ? { id: filter } : {},
    include: {
      departments: {
        include: { workstations: true },
        orderBy: { name: 'asc' },
      },
      shifts: { orderBy: { name: 'asc' } },
      activityPolicies: { orderBy: { name: 'asc' } },
    },
    orderBy: { name: 'asc' },
  });
  res.json({ data: factories });
});

factoriesRouter.post('/', requireAuth, requirePermission('factories:manage'), async (req, res) => {
  const body = createFactorySchema.parse(req.body);
  const existing = await prisma.factory.findUnique({ where: { code: body.code } });
  if (existing) throw new AppError(409, 'FACTORY_CODE_EXISTS', 'Factory code already exists');

  const created = await prisma.$transaction(async (tx) => {
    const factory = await tx.factory.create({ data: body });
    await recordAuditLog(
      {
        factoryId: factory.id,
        actorId: req.auth!.userId,
        action: 'FACTORY_CREATED',
        entityType: 'factory',
        entityId: factory.id,
        afterJson: body,
        ipAddress: req.ip ?? null,
      },
      tx
    );
    return factory;
  });

  res.status(201).json({ data: created });
});

factoriesRouter.post(
  '/departments',
  requireAuth,
  requirePermission('departments:manage'),
  async (req, res) => {
    const body = createDepartmentSchema.parse(req.body);
    assertFactoryAccess(req.auth!, body.factoryId);

    const dept = await prisma.department.create({ data: body });
    await recordAuditLog({
      factoryId: body.factoryId,
      actorId: req.auth!.userId,
      action: 'DEPARTMENT_CREATED',
      entityType: 'department',
      entityId: dept.id,
      afterJson: body,
      ipAddress: req.ip ?? null,
    });
    res.status(201).json({ data: dept });
  }
);

factoriesRouter.post(
  '/workstations',
  requireAuth,
  requirePermission('departments:manage'),
  async (req, res) => {
    const body = createWorkstationSchema.parse(req.body);
    const dept = await prisma.department.findUnique({ where: { id: body.departmentId } });
    if (!dept) throw new AppError(404, 'NOT_FOUND', 'Department not found');
    assertFactoryAccess(req.auth!, dept.factoryId);

    const ws = await prisma.workstation.create({
      data: {
        departmentId: body.departmentId,
        name: body.name,
        code: body.code,
        zoneConfig: body.expectedTask ? { expectedTask: body.expectedTask } : undefined,
      },
    });
    res.status(201).json({ data: ws });
  }
);

factoriesRouter.post(
  '/shifts',
  requireAuth,
  requireAnyPermission('departments:manage', 'factories:manage'),
  async (req, res) => {
    const body = createShiftSchema.parse(req.body);
    assertFactoryAccess(req.auth!, body.factoryId);

    const shift = await prisma.shift.create({ data: body });
    res.status(201).json({ data: shift });
  }
);

factoriesRouter.patch(
  '/policies/:policyId',
  requireAuth,
  requireAnyPermission('departments:manage', 'factories:manage'),
  async (req, res) => {
    const policyId = String(req.params.policyId);
    const body = updatePolicySchema.parse(req.body);

    const existing = await prisma.activityPolicy.findUnique({ where: { id: policyId } });
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Activity policy not found');
    assertFactoryAccess(req.auth!, existing.factoryId);

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.activityPolicy.update({
        where: { id: policyId },
        data: body,
      });
      await recordAuditLog(
        {
          factoryId: existing.factoryId,
          actorId: req.auth!.userId,
          action: 'POLICY_UPDATED',
          entityType: 'activity_policy',
          entityId: policyId,
          beforeJson: existing,
          afterJson: next,
          ipAddress: req.ip ?? null,
        },
        tx
      );
      return next;
    });

    res.json({ data: updated });
  }
);
