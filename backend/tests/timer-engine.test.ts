import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  assertValidTransition,
  canAutoPauseForActivity,
  computeIntervalTotals,
} from '../src/modules/timers/timer.state-machine.js';

function makeSupervisorToken(): string {
  return jwt.sign(
    {
      email: 'supervisor@local.demo',
      fullName: 'Supervisor',
      roles: ['SUPERVISOR'],
      permissions: ['timers:manage', 'timers:correct', 'workers:read', 'attendance:manage'],
      factoryIds: ['11111111-1111-4111-8111-111111111111'],
      departmentIds: ['22222222-2222-4222-8222-222222222222'],
      workerId: null,
      isSuperAdmin: false,
    },
    env.JWT_ACCESS_SECRET,
    {
      subject: '33333333-3333-4333-8333-333333333333',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: 300,
    }
  );
}

describe('Timer state machine and safeguards', () => {
  it('allows valid state transitions and rejects invalid transitions', () => {
    expect(() => assertValidTransition('NOT_STARTED', 'ACTIVE')).not.toThrow();
    expect(() => assertValidTransition('ACTIVE', 'IDLE_PENDING')).not.toThrow();
    expect(() => assertValidTransition('IDLE_PENDING', 'PAUSED_INACTIVE')).not.toThrow();
    expect(() => assertValidTransition('PAUSED_INACTIVE', 'ACTIVE')).not.toThrow();
    expect(() => assertValidTransition('ACTIVE', 'ON_BREAK')).not.toThrow();
    expect(() => assertValidTransition('ON_BREAK', 'ACTIVE')).not.toThrow();
    expect(() => assertValidTransition('ACTIVE', 'COMPLETED')).not.toThrow();

    expect(() => assertValidTransition('COMPLETED', 'ACTIVE')).toThrow(/Cannot transition/);
    expect(() => assertValidTransition('NOT_STARTED', 'PAUSED_INACTIVE')).toThrow(
      /Cannot transition/
    );
  });

  it('never auto-pauses for UNKNOWN, stationary work, unverified identity, or camera/AI outage', () => {
    expect(
      canAutoPauseForActivity({
        activityType: 'UNKNOWN',
        identityStatus: 'VERIFIED',
        cameraOnline: true,
        aiOnline: true,
        autoPausePolicyEnabled: true,
      })
    ).toBe(false);

    expect(
      canAutoPauseForActivity({
        activityType: 'STATIONARY_WORK',
        identityStatus: 'VERIFIED',
        cameraOnline: true,
        aiOnline: true,
        autoPausePolicyEnabled: true,
      })
    ).toBe(false);

    expect(
      canAutoPauseForActivity({
        activityType: 'QUALITY_INSPECTION',
        identityStatus: 'VERIFIED',
        cameraOnline: true,
        aiOnline: true,
        autoPausePolicyEnabled: true,
      })
    ).toBe(false);

    expect(
      canAutoPauseForActivity({
        activityType: 'POSSIBLE_INACTIVITY',
        identityStatus: 'AMBIGUOUS',
        cameraOnline: true,
        aiOnline: true,
        autoPausePolicyEnabled: true,
      })
    ).toBe(false);

    expect(
      canAutoPauseForActivity({
        activityType: 'POSSIBLE_INACTIVITY',
        identityStatus: 'VERIFIED',
        cameraOnline: false,
        aiOnline: true,
        autoPausePolicyEnabled: true,
      })
    ).toBe(false);

    expect(
      canAutoPauseForActivity({
        activityType: 'POSSIBLE_INACTIVITY',
        identityStatus: 'VERIFIED',
        cameraOnline: true,
        aiOnline: false,
        autoPausePolicyEnabled: true,
      })
    ).toBe(false);

    expect(
      canAutoPauseForActivity({
        activityType: 'POSSIBLE_INACTIVITY',
        identityStatus: 'VERIFIED',
        cameraOnline: true,
        aiOnline: true,
        autoPausePolicyEnabled: true,
      })
    ).toBe(true);
  });

  it('computes active, break, and paused totals accurately from persisted intervals', () => {
    const base = new Date('2026-12-24T08:00:00Z');
    const t = (mins: number) => new Date(base.getTime() + mins * 60_000);

    const summary = computeIntervalTotals(
      [
        { startedAt: t(0), endedAt: t(60), intervalType: 'ACTIVE' },
        { startedAt: t(60), endedAt: t(75), intervalType: 'BREAK' },
        { startedAt: t(75), endedAt: t(150), intervalType: 'ACTIVE' },
        { startedAt: t(150), endedAt: t(165), intervalType: 'PAUSED_INACTIVE' },
        { startedAt: t(165), endedAt: null, intervalType: 'ACTIVE' },
      ],
      t(210)
    );

    // 60 + 75 + 45 = 180 active minutes = 10800 seconds
    expect(summary.activeSeconds).toBe(10800);
    expect(summary.breakSeconds).toBe(900);
    expect(summary.pausedInactiveSeconds).toBe(900);
    expect(summary.openIntervalType).toBe('ACTIVE');
    expect(summary.openIntervalStartedAt).toBe(t(165).toISOString());
  });

  it('validates timer pause reason and rejects invalid input', async () => {
    const app = createApp();
    const token = makeSupervisorToken();

    const res = await request(app)
      .post('/api/v1/timers/pause')
      .set('Authorization', `Bearer ${token}`)
      .send({ workerId: 'not-a-uuid' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
