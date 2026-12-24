import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';

function makeToken(roles: string[], permissions: string[]) {
  return jwt.sign(
    {
      email: 'test@local.demo',
      fullName: 'Test User',
      roles,
      permissions,
      factoryIds: ['11111111-1111-4111-8111-111111111111'],
      departmentIds: [],
      workerId: '44444444-4444-4444-8444-444444444444',
      isSuperAdmin: false,
    },
    env.JWT_ACCESS_SECRET,
    {
      subject: '22222222-2222-4222-8222-222222222222',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: 300,
    }
  );
}

describe('AI ingestion, alerts, and reports security & validation', () => {
  const app = createApp();

  it('rejects AI events without valid service-to-service credentials', async () => {
    const res = await request(app).post('/api/v1/ai/events').send({
      eventId: '55555555-5555-4555-8555-555555555555',
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AI_UNAUTHORIZED');
  });

  it('rejects stale AI events exceeding AI_EVENT_MAX_AGE_SECONDS', async () => {
    const oldTime = new Date(Date.now() - 3600 * 1000).toISOString();
    const res = await request(app)
      .post('/api/v1/ai/events')
      .set('x-ai-service-id', env.AI_SERVICE_ID)
      .set('x-ai-service-token', env.AI_SERVICE_TOKEN)
      .send({
        eventId: '55555555-5555-4555-8555-555555555555',
        cameraId: '66666666-6666-4666-8666-666666666666',
        trackingSessionId: '77777777-7777-4777-8777-777777777777',
        trackId: 'track-1',
        workerId: null,
        identityStatus: 'UNVERIFIED',
        activity: 'UNKNOWN',
        confidence: 0.7,
        observedAt: oldTime,
        modelVersion: 'yolo11n',
      });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('STALE_AI_EVENT');
  });

  it('blocks WORKER from accessing factory-wide reports and alerts', async () => {
    const workerToken = makeToken(['WORKER'], ['self:read', 'self:dispute']);
    const reportRes = await request(app)
      .get('/api/v1/reports/daily')
      .set('Authorization', `Bearer ${workerToken}`);
    expect(reportRes.status).toBe(403);

    const alertRes = await request(app)
      .get('/api/v1/alerts')
      .set('Authorization', `Bearer ${workerToken}`);
    expect(alertRes.status).toBe(403);
  });
});
