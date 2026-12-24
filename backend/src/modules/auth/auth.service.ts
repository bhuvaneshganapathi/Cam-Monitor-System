import crypto from 'node:crypto';
import type { RoleName } from '@prisma/client';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import type { AuthContext } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { recordAuditLog } from '../audit/audit.service.js';

export function hashRefreshToken(rawToken: string): string {
  return crypto
    .createHmac('sha256', env.JWT_REFRESH_PEPPER)
    .update(rawToken)
    .digest('hex');
}

function signAccessToken(context: AuthContext): string {
  return jwt.sign(
    {
      email: context.email,
      fullName: context.fullName,
      roles: context.roles,
      permissions: context.permissions,
      factoryIds: context.factoryIds,
      departmentIds: context.departmentIds,
      workerId: context.workerId,
      isSuperAdmin: context.isSuperAdmin,
    },
    env.JWT_ACCESS_SECRET,
    {
      subject: context.userId,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: env.JWT_ACCESS_TTL_SECONDS,
      algorithm: 'HS256',
    }
  );
}

export async function buildAuthContext(userId: string): Promise<{
  context: AuthContext;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
}> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      workerProfile: { select: { id: true } },
      userRoles: {
        include: {
          role: {
            include: {
              rolePermissions: {
                include: { permission: true },
              },
            },
          },
        },
      },
    },
  });

  if (!user || user.status !== 'ACTIVE') {
    throw new AppError(401, 'UNAUTHORIZED', 'User account is inactive or missing');
  }

  const roles = Array.from(new Set(user.userRoles.map((ur) => ur.role.name))) as RoleName[];
  const permissions = Array.from(
    new Set(
      user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.key))
    )
  );
  const factoryIds = Array.from(
    new Set(user.userRoles.map((ur) => ur.factoryId).filter((id): id is string => Boolean(id)))
  );
  const departmentIds = Array.from(
    new Set(user.userRoles.map((ur) => ur.departmentId).filter((id): id is string => Boolean(id)))
  );
  const isSuperAdmin = roles.includes('SUPER_ADMIN');

  return {
    context: {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      roles,
      permissions,
      factoryIds,
      departmentIds,
      workerId: user.workerProfile?.id ?? null,
      isSuperAdmin,
    },
    mustChangePassword: user.mustChangePassword,
    mfaEnabled: user.mfaEnabled,
  };
}

export async function loginWithPassword(
  email: string,
  password: string,
  mfaCode: string | undefined,
  ipAddress: string | null
) {
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
  });

  if (!user || user.status !== 'ACTIVE') {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const valid = await argon2.verify(user.passwordHash, password);
  if (!valid) {
    await recordAuditLog({
      actorId: user.id,
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'user',
      entityId: user.id,
      ipAddress,
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  if (user.mfaEnabled && !mfaCode) {
    throw new AppError(403, 'MFA_REQUIRED', 'MFA verification code is required');
  }

  const { context, mustChangePassword } = await buildAuthContext(user.id);
  const accessToken = signAccessToken(context);
  const rawRefresh = crypto.randomBytes(48).toString('base64url');
  const familyId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_SECONDS * 1000);

  await prisma.$transaction(async (tx) => {
    await tx.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashRefreshToken(rawRefresh),
        familyId,
        expiresAt,
      },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    await recordAuditLog(
      {
        factoryId: context.factoryIds[0] ?? null,
        actorId: user.id,
        action: 'AUTH_LOGIN_SUCCESS',
        entityType: 'user',
        entityId: user.id,
        ipAddress,
      },
      tx
    );
  });

  return {
    accessToken,
    refreshToken: rawRefresh,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    user: {
      ...context,
      mustChangePassword,
    },
  };
}

export async function rotateRefreshToken(rawToken: string, ipAddress: string | null) {
  const tokenHash = hashRefreshToken(rawToken);
  const existing = await prisma.refreshToken.findUnique({ where: { tokenHash } });

  if (!existing) {
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token not recognized');
  }

  if (existing.revokedAt) {
    // Reuse detection: revoke entire token family immediately
    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAuditLog(
        {
          actorId: existing.userId,
          action: 'REFRESH_TOKEN_REUSE_DETECTED',
          entityType: 'refresh_token',
          entityId: existing.id,
          ipAddress,
        },
        tx
      );
    });
    throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'Refresh token has been revoked');
  }

  if (existing.expiresAt <= new Date()) {
    throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token has expired');
  }

  const { context, mustChangePassword } = await buildAuthContext(existing.userId);
  const newRawRefresh = crypto.randomBytes(48).toString('base64url');
  const newId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_SECONDS * 1000);

  await prisma.$transaction(async (tx) => {
    await tx.refreshToken.create({
      data: {
        id: newId,
        userId: existing.userId,
        tokenHash: hashRefreshToken(newRawRefresh),
        familyId: existing.familyId,
        expiresAt,
      },
    });
    await tx.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date(), replacedById: newId },
    });
  });

  return {
    accessToken: signAccessToken(context),
    refreshToken: newRawRefresh,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    user: {
      ...context,
      mustChangePassword,
    },
  };
}

export async function logoutSession(
  userId: string | undefined,
  rawRefreshToken: string | undefined,
  ipAddress: string | null
) {
  if (rawRefreshToken) {
    const tokenHash = hashRefreshToken(rawRefreshToken);
    await prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  } else if (userId) {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  if (userId) {
    await recordAuditLog({
      actorId: userId,
      action: 'AUTH_LOGOUT',
      entityType: 'user',
      entityId: userId,
      ipAddress,
    });
  }
}

export async function changeUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  ipAddress: string | null
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new AppError(404, 'NOT_FOUND', 'User not found');
  }

  const valid = await argon2.verify(user.passwordHash, currentPassword);
  if (!valid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
  }

  const newHash = await argon2.hash(newPassword, { type: argon2.argon2id });
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash: newHash, mustChangePassword: false },
    });
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAuditLog(
      {
        actorId: userId,
        action: 'AUTH_PASSWORD_CHANGED',
        entityType: 'user',
        entityId: userId,
        ipAddress,
      },
      tx
    );
  });
}
