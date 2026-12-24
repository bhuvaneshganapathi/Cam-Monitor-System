import type { RoleName } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import type { AuthContext } from './auth.js';
import { AppError } from './errorHandler.js';

export function requirePermission(...required: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (auth.isSuperAdmin) {
      next();
      return;
    }
    const hasAll = required.every((perm) => auth.permissions.includes(perm));
    if (!hasAll) {
      throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
    }
    next();
  };
}

export function requireAnyPermission(...options: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (auth.isSuperAdmin || options.some((perm) => auth.permissions.includes(perm))) {
      next();
      return;
    }
    throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
  };
}

export function requireRoles(...roles: RoleName[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (!roles.some((role) => auth.roles.includes(role))) {
      throw new AppError(403, 'FORBIDDEN', 'Role not permitted for this operation');
    }
    next();
  };
}

export function assertFactoryAccess(auth: AuthContext, factoryId: string): void {
  if (auth.isSuperAdmin) return;
  if (!auth.factoryIds.includes(factoryId)) {
    throw new AppError(403, 'FACTORY_SCOPE_DENIED', 'Access to this factory is forbidden');
  }
}

export function assertDepartmentAccess(
  auth: AuthContext,
  factoryId: string,
  departmentId?: string | null
): void {
  assertFactoryAccess(auth, factoryId);
  if (auth.isSuperAdmin || auth.departmentIds.length === 0 || !departmentId) {
    return;
  }
  if (!auth.departmentIds.includes(departmentId)) {
    throw new AppError(403, 'DEPARTMENT_SCOPE_DENIED', 'Access to this department is forbidden');
  }
}

export function getAuthorizedFactoryFilter(
  auth: AuthContext,
  requestedFactoryId?: string
): string | { in: string[] } | undefined {
  if (requestedFactoryId) {
    assertFactoryAccess(auth, requestedFactoryId);
    return requestedFactoryId;
  }
  if (auth.isSuperAdmin) {
    return undefined;
  }
  return { in: auth.factoryIds.length > 0 ? auth.factoryIds : ['00000000-0000-0000-0000-000000000000'] };
}

export function assertWorkerReadAccess(
  auth: AuthContext,
  worker: { id: string; factoryId: string; departmentId: string }
): void {
  if (auth.isSuperAdmin) return;

  const isOnlyWorker = auth.roles.length === 1 && auth.roles[0] === 'WORKER';
  if (isOnlyWorker || (!auth.permissions.includes('workers:read') && auth.permissions.includes('self:read'))) {
    if (auth.workerId !== worker.id) {
      throw new AppError(403, 'FORBIDDEN', 'Workers may only access their own records');
    }
    return;
  }

  assertDepartmentAccess(auth, worker.factoryId, worker.departmentId);
}
