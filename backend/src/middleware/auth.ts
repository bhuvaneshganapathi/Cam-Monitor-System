import crypto from 'node:crypto';
import type { RoleName } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from './errorHandler.js';

export interface AuthContext {
  userId: string;
  email: string;
  fullName: string;
  roles: RoleName[];
  permissions: string[];
  factoryIds: string[];
  departmentIds: string[];
  workerId: string | null;
  isSuperAdmin: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      aiServiceId?: string;
    }
  }
}

export function verifyAccessToken(token: string): AuthContext {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      algorithms: ['HS256'],
    }) as jwt.JwtPayload & Partial<AuthContext>;

    if (!decoded.sub || !Array.isArray(decoded.roles) || !Array.isArray(decoded.permissions)) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid token claims');
    }

    return {
      userId: decoded.sub,
      email: String(decoded.email ?? ''),
      fullName: String(decoded.fullName ?? ''),
      roles: decoded.roles as RoleName[],
      permissions: decoded.permissions,
      factoryIds: Array.isArray(decoded.factoryIds) ? decoded.factoryIds : [],
      departmentIds: Array.isArray(decoded.departmentIds) ? decoded.departmentIds : [],
      workerId: decoded.workerId ?? null,
      isSuperAdmin: Boolean(decoded.isSuperAdmin),
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired access token');
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing bearer token');
  }
  const token = header.slice('Bearer '.length).trim();
  req.auth = verifyAccessToken(token);
  next();
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function requireAiServiceAuth(req: Request, _res: Response, next: NextFunction): void {
  const serviceId = req.header('x-ai-service-id') ?? '';
  const serviceToken = req.header('x-ai-service-token') ?? '';

  if (
    !serviceId ||
    !serviceToken ||
    !timingSafeEqualString(serviceId, env.AI_SERVICE_ID) ||
    !timingSafeEqualString(serviceToken, env.AI_SERVICE_TOKEN)
  ) {
    throw new AppError(401, 'AI_UNAUTHORIZED', 'Invalid AI service credentials');
  }

  req.aiServiceId = serviceId;
  next();
}
