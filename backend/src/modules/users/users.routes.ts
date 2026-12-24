import argon2 from 'argon2';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { assertFactoryAccess, requirePermission } from '../../middleware/rbac.js';
import { recordAuditLog } from '../audit/audit.service.js';

export const usersRouter = Router();

const createUserSchema = z.object({
  email: z.email().trim().toLowerCase(),
  fullName: z.string().min(2).max(120),
  password: z.string().min(10).max(200),
  roleName: z.enum(['SUPER_ADMIN', 'FACTORY_ADMIN', 'SUPERVISOR', 'SYSTEM_OPERATOR', 'WORKER']),
  factoryId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
});

const updateUserSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  mfaEnabled: z.boolean().optional(),
});

usersRouter.get('/', requireAuth, requirePermission('users:manage'), async (req, res) => {
  const auth = req.auth!;
  const users = await prisma.user.findMany({
    where: auth.isSuperAdmin
      ? {}
      : {
          userRoles: {
            some: {
              factoryId: { in: auth.factoryIds },
            },
          },
        },
    select: {
      id: true,
      email: true,
      fullName: true,
      status: true,
      mfaEnabled: true,
      mustChangePassword: true,
      lastLoginAt: true,
      createdAt: true,
      userRoles: {
        include: {
          role: { select: { name: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ data: users });
});

usersRouter.post('/', requireAuth, requirePermission('users:manage'), async (req, res) => {
  const body = createUserSchema.parse(req.body);
  const auth = req.auth!;

  if (body.roleName === 'SUPER_ADMIN' && !auth.isSuperAdmin) {
    throw new AppError(403, 'FORBIDDEN', 'Only SUPER_ADMIN may create SUPER_ADMIN users');
  }
  if (body.factoryId) {
    assertFactoryAccess(auth, body.factoryId);
  } else if (!auth.isSuperAdmin) {
    throw new AppError(403, 'FACTORY_SCOPE_DENIED', 'Non-super admins must assign a factory scope');
  }

  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) {
    throw new AppError(409, 'EMAIL_EXISTS', 'A user with this email already exists');
  }

  const role = await prisma.role.findUnique({ where: { name: body.roleName } });
  if (!role) {
    throw new AppError(400, 'INVALID_ROLE', 'Requested role does not exist');
  }

  const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id });

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: body.email,
        fullName: body.fullName,
        passwordHash,
        mustChangePassword: true,
      },
    });
    await tx.userRole.create({
      data: {
        userId: user.id,
        roleId: role.id,
        factoryId: body.factoryId ?? null,
        departmentId: body.departmentId ?? null,
      },
    });
    await recordAuditLog(
      {
        factoryId: body.factoryId ?? null,
        actorId: auth.userId,
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: user.id,
        afterJson: { email: user.email, role: body.roleName, factoryId: body.factoryId ?? null },
        ipAddress: req.ip ?? null,
      },
      tx
    );
    return user;
  });

  res.status(201).json({
    data: {
      id: created.id,
      email: created.email,
      fullName: created.fullName,
      status: created.status,
      roleName: body.roleName,
    },
  });
});

usersRouter.patch('/:id', requireAuth, requirePermission('users:manage'), async (req, res) => {
  const id = String(req.params.id);
  const body = updateUserSchema.parse(req.body);
  const auth = req.auth!;

  const target = await prisma.user.findUnique({
    where: { id },
    include: { userRoles: true },
  });
  if (!target) {
    throw new AppError(404, 'NOT_FOUND', 'User not found');
  }

  if (!auth.isSuperAdmin) {
    const sharesFactory = target.userRoles.some(
      (ur) => ur.factoryId && auth.factoryIds.includes(ur.factoryId)
    );
    if (!sharesFactory) {
      throw new AppError(403, 'FACTORY_SCOPE_DENIED', 'Cannot modify users outside your factory');
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.user.update({
      where: { id },
      data: body,
      select: { id: true, email: true, fullName: true, status: true, mfaEnabled: true },
    });
    await recordAuditLog(
      {
        factoryId: target.userRoles[0]?.factoryId ?? null,
        actorId: auth.userId,
        action: 'USER_UPDATED',
        entityType: 'user',
        entityId: id,
        beforeJson: { fullName: target.fullName, status: target.status, mfaEnabled: target.mfaEnabled },
        afterJson: next,
        ipAddress: req.ip ?? null,
      },
      tx
    );
    return next;
  });

  res.json({ data: updated });
});
