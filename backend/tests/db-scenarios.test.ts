import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { recoverActiveTimersOnBoot } from '../src/modules/timers/timer.service.js';

let dbReady: boolean;
try {
  await prisma.$queryRaw`SELECT 1`;
  const fac = await prisma.factory.findFirst();
  dbReady = Boolean(fac);
} catch {
  dbReady = false;
}

describe.runIf(dbReady)('Live PostgreSQL end-to-end scenarios', () => {
  const app = createApp();
  let supervisorToken = '';
  let workerToken = '';
  let worker1Id = '';
  let worker2Id = '';
  let cameraId = '';
  let factoryId = '';
  const trackingSessionId = crypto.randomUUID();

  beforeAll(async () => {
    const factory = await prisma.factory.findFirstOrThrow();
    factoryId = factory.id;
    const cam = await prisma.camera.findFirstOrThrow({ where: { factoryId } });
    cameraId = cam.id;
    const workers = await prisma.worker.findMany({ where: { factoryId }, take: 2 });
    worker1Id = workers[0].id;
    worker2Id = workers[1]?.id ?? workers[0].id;

    const supUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'supervisor@local.demo' },
    });
    const w1User = await prisma.user.findUniqueOrThrow({
      where: { email: 'worker1@local.demo' },
    });

    supervisorToken = jwt.sign(
      {
        email: supUser.email,
        fullName: supUser.fullName,
        roles: ['SUPERVISOR'],
        permissions: [
          'workers:read',
          'attendance:manage',
          'timers:manage',
          'timers:correct',
          'tracks:verify',
          'alerts:read',
          'alerts:review',
          'reports:read',
        ],
        factoryIds: [factoryId],
        departmentIds: [],
        workerId: null,
        isSuperAdmin: false,
      },
      env.JWT_ACCESS_SECRET,
      { subject: supUser.id, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, expiresIn: 300 }
    );

    workerToken = jwt.sign(
      {
        email: w1User.email,
        fullName: w1User.fullName,
        roles: ['WORKER'],
        permissions: ['self:read', 'self:dispute'],
        factoryIds: [factoryId],
        departmentIds: [],
        workerId: worker1Id,
        isSuperAdmin: false,
      },
      env.JWT_ACCESS_SECRET,
      { subject: w1User.id, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, expiresIn: 300 }
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('runs check-in, track verification, independent timer, idempotency, safeguards, and recovery', async () => {
    // Clean any leftover open attendance/session for worker1 from prior test runs
    await prisma.workSession.updateMany({
      where: { workerId: worker1Id, endedAt: null },
      data: { status: 'COMPLETED', endedAt: new Date() },
    });
    await prisma.attendanceRecord.updateMany({
      where: { workerId: worker1Id, checkOutAt: null },
      data: { status: 'CHECKED_OUT', checkOutAt: new Date() },
    });

    const checkIn = await request(app)
      .post('/api/v1/attendance/check-in')
      .set('Authorization', `Bearer ${supervisorToken}`)
      .send({ workerId: worker1Id });
    expect(checkIn.status).toBe(201);

    const startRes = await request(app)
      .post('/api/v1/timers/start')
      .set('Authorization', `Bearer ${supervisorToken}`)
      .send({ workerId: worker1Id, idempotencyKey: `test-start-${trackingSessionId}` });
    expect(startRes.status).toBe(201);

    // Verify track-to-worker
    const verifyRes = await request(app)
      .post(`/api/v1/cameras/${cameraId}/verify-track`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .send({ workerId: worker1Id, trackingSessionId, trackId: 'track-1' });
    expect(verifyRes.status).toBe(201);

    // Idempotent AI event
    const eventId = crypto.randomUUID();
    const aiPayload = {
      eventId,
      cameraId,
      trackingSessionId,
      trackId: 'track-1',
      workerId: worker2Id, // intentionally mismatched to confirm backend ignores untrusted workerId
      identityStatus: 'VERIFIED',
      activity: 'POSSIBLE_INACTIVITY',
      confidence: 0.88,
      observedAt: new Date().toISOString(),
      modelVersion: 'yolo11n-bytetrack-cpu',
    };

    const ev1 = await request(app)
      .post('/api/v1/ai/events')
      .set('x-ai-service-id', env.AI_SERVICE_ID)
      .set('x-ai-service-token', env.AI_SERVICE_TOKEN)
      .send(aiPayload);
    expect(ev1.status).toBe(201);
    expect(ev1.body.data.activityEvent.workerId).toBe(worker1Id);

    const ev2 = await request(app)
      .post('/api/v1/ai/events')
      .set('x-ai-service-id', env.AI_SERVICE_ID)
      .set('x-ai-service-token', env.AI_SERVICE_TOKEN)
      .send(aiPayload);
    expect(ev2.status).toBe(200);
    expect(ev2.body.data.idempotentReplay).toBe(true);

    // Camera offline must NOT pause timer
    const offlineRes = await request(app)
      .post(`/api/v1/cameras/${cameraId}/heartbeat`)
      .set('x-ai-service-id', env.AI_SERVICE_ID)
      .set('x-ai-service-token', env.AI_SERVICE_TOKEN)
      .send({ status: 'OFFLINE', reason: 'Simulated disconnect' });
    expect(offlineRes.status).toBe(200);

    // Worker self-access succeeds for own timer, fails for worker2
    const selfTimer = await request(app)
      .get(`/api/v1/workers/${worker1Id}/timer`)
      .set('Authorization', `Bearer ${workerToken}`);
    expect(selfTimer.status).toBe(200);
    expect(selfTimer.body.data.status).toBe('IDLE_PENDING');

    if (worker2Id !== worker1Id) {
      const otherTimer = await request(app)
        .get(`/api/v1/workers/${worker2Id}/timer`)
        .set('Authorization', `Bearer ${workerToken}`);
      expect(otherTimer.status).toBe(403);
    }

    // Restart recovery
    const recovered = await recoverActiveTimersOnBoot();
    expect(recovered.some((s) => s.workerId === worker1Id)).toBe(true);

    // Individual worker report (JSON + downloadable CSV) & self-access guard
    const indivJson = await request(app)
      .get(`/api/v1/reports/workers/${worker1Id}?period=daily`)
      .set('Authorization', `Bearer ${supervisorToken}`);
    expect(indivJson.status).toBe(200);
    expect(indivJson.body.data.worker.id).toBe(worker1Id);
    expect(indivJson.body.data.intervals.length).toBeGreaterThan(0);

    const indivCsv = await request(app)
      .get(`/api/v1/reports/workers/${worker1Id}?period=daily&format=csv`)
      .set('Authorization', `Bearer ${workerToken}`);
    expect(indivCsv.status).toBe(200);
    expect(indivCsv.headers['content-type']).toContain('text/csv');
    expect(indivCsv.headers['content-disposition']).toContain('attachment;');
    expect(indivCsv.text).toContain('WORK_INTERVAL');

    if (worker2Id !== worker1Id) {
      const otherReport = await request(app)
        .get(`/api/v1/reports/workers/${worker2Id}?period=daily`)
        .set('Authorization', `Bearer ${workerToken}`);
      expect(otherReport.status).toBe(403);
    }
  });
});
