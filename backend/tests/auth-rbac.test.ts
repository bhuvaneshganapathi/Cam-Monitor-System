import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import type { AuthContext } from '../src/middleware/auth.js';
import {
  assertDepartmentAccess,
  assertFactoryAccess,
  assertWorkerReadAccess,
} from '../src/middleware/rbac.js';
import { hashRefreshToken } from '../src/modules/auth/auth.service.js';

function makeToken(claims: Partial<AuthContext>): string {
  return jwt.sign(
    {
      email: claims.email ?? 'test@local.demo',
      fullName: claims.fullName ?? 'Test User',
      roles: claims.roles ?? ['WORKER'],
      permissions: claims.permissions ?? ['self:read'],
      factoryIds: claims.factoryIds ?? ['11111111-1111-4111-8111-111111111111'],
      departmentIds: claims.departmentIds ?? [],
      workerId: claims.workerId ?? null,
      isSuperAdmin: claims.isSuperAdmin ?? false,
    },
    env.JWT_ACCESS_SECRET,
    {
      subject: claims.userId ?? '22222222-2222-4222-8222-222222222222',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: 300,
    }
  );
}

describe('Auth, RBAC and factory isolation', () => {
  const app = createApp();

  it('rejects unauthenticated requests to protected routes', async () => {
    const res = await request(app).get('/api/v1/users');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('denies WORKER role from accessing user management or audit endpoints', async () => {
    const workerToken = makeToken({
      roles: ['WORKER'],
      permissions: ['self:read', 'self:dispute'],
      workerId: '33333333-3333-4333-8333-333333333333',
    });

    const usersRes = await request(app)
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${workerToken}`);
    expect(usersRes.status).toBe(403);
    expect(usersRes.body.error.code).toBe('FORBIDDEN');

    const auditRes = await request(app)
      .get('/api/v1/audit')
      .set('Authorization', `Bearer ${workerToken}`);
    expect(auditRes.status).toBe(403);
  });

  it('enforces factory and department isolation server-side', () => {
    const supervisor: AuthContext = {
      userId: 'u1',
      email: 'sup@local.demo',
      fullName: 'Supervisor',
      roles: ['SUPERVISOR'],
      permissions: ['workers:read'],
      factoryIds: ['fac-1'],
      departmentIds: ['dept-1'],
      workerId: null,
      isSuperAdmin: false,
    };

    expect(() => assertFactoryAccess(supervisor, 'fac-1')).not.toThrow();
    expect(() => assertFactoryAccess(supervisor, 'fac-2')).toThrow(/forbidden/i);
    expect(() => assertDepartmentAccess(supervisor, 'fac-1', 'dept-2')).toThrow(/forbidden/i);
  });

  it('restricts WORKER to reading only their own worker record', () => {
    const workerAuth: AuthContext = {
      userId: 'u2',
      email: 'w1@local.demo',
      fullName: 'Worker 1',
      roles: ['WORKER'],
      permissions: ['self:read'],
      factoryIds: ['fac-1'],
      departmentIds: ['dept-1'],
      workerId: 'w-1',
      isSuperAdmin: false,
    };

    expect(() =>
      assertWorkerReadAccess(workerAuth, { id: 'w-1', factoryId: 'fac-1', departmentId: 'dept-1' })
    ).not.toThrow();

    expect(() =>
      assertWorkerReadAccess(workerAuth, { id: 'w-2', factoryId: 'fac-1', departmentId: 'dept-1' })
    ).toThrow(/own records/i);
  });

  it('hashes refresh tokens deterministically with server pepper and never returns raw token', () => {
    const h1 = hashRefreshToken('sample-refresh-token-value-12345');
    const h2 = hashRefreshToken('sample-refresh-token-value-12345');
    expect(h1).toBe(h2);
    expect(h1).not.toContain('sample-refresh-token');
    expect(h1).toHaveLength(64);
  });
});
