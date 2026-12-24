import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { requireAiServiceAuth, requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  assertFactoryAccess,
  getAuthorizedFactoryFilter,
  requirePermission,
} from '../../middleware/rbac.js';
import { emitScopedEvent } from '../../sockets/realtime.js';
import { recordAuditLog } from '../audit/audit.service.js';

export const camerasRouter = Router();

const createCameraSchema = z.object({
  factoryId: z.string().uuid(),
  code: z.string().min(2).max(50),
  name: z.string().min(2).max(120),
  sourceType: z.enum(['WEBCAM', 'RTSP']),
  deviceIndex: z.number().int().min(0).max(16).optional().nullable(),
  secretRef: z.string().max(160).optional().nullable(),
});

const updateCameraSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  deviceIndex: z.number().int().min(0).max(16).nullable().optional(),
  secretRef: z.string().max(160).nullable().optional(),
  status: z.enum(['ONLINE', 'OFFLINE', 'DEGRADED', 'DISABLED']).optional(),
});

const createZoneSchema = z.object({
  workstationId: z.string().uuid().optional().nullable(),
  name: z.string().min(2).max(100),
  polygonConfig: z.record(z.string(), z.unknown()),
  expectedTaskType: z
    .enum([
      'ASSEMBLY',
      'MACHINE_OPERATION',
      'QUALITY_INSPECTION',
      'MATERIAL_HANDLING',
      'WALKING',
      'STATIONARY_WORK',
    ])
    .optional()
    .nullable(),
});

const verifyTrackSchema = z.object({
  workerId: z.string().uuid(),
  trackingSessionId: z.string().uuid(),
  trackId: z.string().min(1).max(80),
});

const expireTrackSchema = z.object({
  trackingSessionId: z.string().uuid(),
  trackId: z.string().min(1).max(80),
  identityStatus: z.enum(['UNVERIFIED', 'AMBIGUOUS']).default('AMBIGUOUS'),
  reason: z.string().max(240).optional(),
});

const heartbeatSchema = z.object({
  status: z.enum(['ONLINE', 'OFFLINE', 'DEGRADED']),
  trackingSessionId: z.string().uuid().optional(),
  modelVersion: z.string().max(80).optional(),
  reason: z.string().max(240).optional(),
});

camerasRouter.get('/', requireAuth, async (req, res) => {
  const filter = getAuthorizedFactoryFilter(req.auth!);
  const cameras = await prisma.camera.findMany({
    where: filter ? { factoryId: filter } : {},
    include: {
      zones: true,
      trackingSessions: {
        where: { status: 'ACTIVE' },
        orderBy: { startedAt: 'desc' },
        take: 1,
      },
      workerAssignments: {
        where: { validTo: null },
        include: {
          worker: { select: { id: true, employeeCode: true, name: true, departmentId: true } },
        },
      },
    },
    orderBy: { code: 'asc' },
  });

  res.json({ data: cameras });
});

camerasRouter.post('/', requireAuth, requirePermission('cameras:manage'), async (req, res) => {
  const body = createCameraSchema.parse(req.body);
  assertFactoryAccess(req.auth!, body.factoryId);

  const camera = await prisma.camera.create({
    data: {
      factoryId: body.factoryId,
      code: body.code,
      name: body.name,
      sourceType: body.sourceType,
      deviceIndex: body.deviceIndex ?? null,
      secretRef: body.secretRef ?? null,
      status: 'OFFLINE',
    },
  });

  await recordAuditLog({
    factoryId: body.factoryId,
    actorId: req.auth!.userId,
    action: 'CAMERA_CREATED',
    entityType: 'camera',
    entityId: camera.id,
    afterJson: { code: camera.code, sourceType: camera.sourceType },
    ipAddress: req.ip ?? null,
  });

  res.status(201).json({ data: camera });
});

camerasRouter.patch('/:id', requireAuth, requirePermission('cameras:manage'), async (req, res) => {
  const id = String(req.params.id);
  const body = updateCameraSchema.parse(req.body);
  const existing = await prisma.camera.findUnique({ where: { id } });
  if (!existing) throw new AppError(404, 'CAMERA_NOT_FOUND', 'Camera not found');
  assertFactoryAccess(req.auth!, existing.factoryId);

  const updated = await prisma.camera.update({ where: { id }, data: body });
  res.json({ data: updated });
});

camerasRouter.post(
  '/:id/zones',
  requireAuth,
  requirePermission('cameras:manage'),
  async (req, res) => {
    const id = String(req.params.id);
    const body = createZoneSchema.parse(req.body);
    const camera = await prisma.camera.findUnique({ where: { id } });
    if (!camera) throw new AppError(404, 'CAMERA_NOT_FOUND', 'Camera not found');
    assertFactoryAccess(req.auth!, camera.factoryId);

    const zone = await prisma.cameraZone.create({
      data: {
        cameraId: id,
        workstationId: body.workstationId ?? null,
        name: body.name,
        polygonConfig: body.polygonConfig as object,
        expectedTaskType: body.expectedTaskType ?? null,
      },
    });
    res.status(201).json({ data: zone });
  }
);

camerasRouter.get('/:id/assignments', requireAuth, async (req, res) => {
  const cameraId = String(req.params.id);
  const camera = await prisma.camera.findUnique({ where: { id: cameraId } });
  if (!camera) throw new AppError(404, 'CAMERA_NOT_FOUND', 'Camera not found');
  assertFactoryAccess(req.auth!, camera.factoryId);

  const assignments = await prisma.workerCameraAssignment.findMany({
    where: { cameraId, validTo: null },
    include: {
      worker: { select: { id: true, employeeCode: true, name: true, departmentId: true } },
    },
    orderBy: { validFrom: 'desc' },
  });
  res.json({ data: assignments });
});

camerasRouter.post(
  '/:id/verify-track',
  requireAuth,
  requirePermission('tracks:verify'),
  async (req, res) => {
    const cameraId = String(req.params.id);
    const body = verifyTrackSchema.parse(req.body);

    const camera = await prisma.camera.findUnique({ where: { id: cameraId } });
    if (!camera) throw new AppError(404, 'CAMERA_NOT_FOUND', 'Camera not found');
    assertFactoryAccess(req.auth!, camera.factoryId);

    const worker = await prisma.worker.findUnique({ where: { id: body.workerId } });
    if (!worker || worker.factoryId !== camera.factoryId) {
      throw new AppError(400, 'INVALID_WORKER', 'Worker does not belong to this camera factory');
    }

    const now = new Date();
    const assignment = await prisma.$transaction(async (tx) => {
      await tx.trackingSession.upsert({
        where: { id: body.trackingSessionId },
        update: { status: 'ACTIVE' },
        create: {
          id: body.trackingSessionId,
          cameraId,
          modelVersion: 'yolo-bytetrack-cpu',
          status: 'ACTIVE',
        },
      });

      // Expire any previous open assignment for this trackId or this worker in the active session
      await tx.workerCameraAssignment.updateMany({
        where: {
          cameraId,
          trackingSessionId: body.trackingSessionId,
          validTo: null,
          OR: [{ trackId: body.trackId }, { workerId: worker.id }],
        },
        data: { validTo: now },
      });

      const created = await tx.workerCameraAssignment.create({
        data: {
          workerId: worker.id,
          cameraId,
          trackingSessionId: body.trackingSessionId,
          trackId: body.trackId,
          identityStatus: 'VERIFIED',
          validFrom: now,
          verifiedById: req.auth!.userId,
        },
        include: {
          worker: { select: { id: true, employeeCode: true, name: true, departmentId: true } },
        },
      });

      await recordAuditLog(
        {
          factoryId: camera.factoryId,
          actorId: req.auth!.userId,
          action: 'TRACK_VERIFIED',
          entityType: 'worker_camera_assignment',
          entityId: created.id,
          afterJson: {
            cameraId,
            trackingSessionId: body.trackingSessionId,
            trackId: body.trackId,
            workerId: worker.id,
          },
          ipAddress: req.ip ?? null,
        },
        tx
      );

      return created;
    });

    emitScopedEvent(
      'worker:status_updated',
      {
        workerId: worker.id,
        cameraId,
        trackId: body.trackId,
        identityStatus: 'VERIFIED',
      },
      { factoryId: camera.factoryId, departmentId: worker.departmentId, workerId: worker.id }
    );

    res.status(201).json({ data: assignment });
  }
);

camerasRouter.post(
  '/:id/expire-track',
  requireAuth,
  requirePermission('tracks:verify'),
  async (req, res) => {
    const cameraId = String(req.params.id);
    const body = expireTrackSchema.parse(req.body);
    const camera = await prisma.camera.findUnique({ where: { id: cameraId } });
    if (!camera) throw new AppError(404, 'CAMERA_NOT_FOUND', 'Camera not found');
    assertFactoryAccess(req.auth!, camera.factoryId);

    const now = new Date();
    const updated = await prisma.workerCameraAssignment.updateMany({
      where: {
        cameraId,
        trackingSessionId: body.trackingSessionId,
        trackId: body.trackId,
        validTo: null,
      },
      data: {
        identityStatus: body.identityStatus,
        validTo: now,
      },
    });

    res.json({ data: { expiredCount: updated.count } });
  }
);

camerasRouter.post('/:id/heartbeat', requireAiServiceAuth, async (req, res) => {
  const cameraId = String(req.params.id);
  const body = heartbeatSchema.parse(req.body);

  const camera = await prisma.camera.findUnique({ where: { id: cameraId } });
  if (!camera) throw new AppError(404, 'CAMERA_NOT_FOUND', 'Camera not found');

  const now = new Date();
  const previousStatus = camera.status;

  await prisma.$transaction(async (tx) => {
    await tx.camera.update({
      where: { id: cameraId },
      data: {
        status: body.status,
        lastSeenAt: body.status === 'ONLINE' ? now : camera.lastSeenAt,
      },
    });

    if (body.trackingSessionId && body.status === 'ONLINE') {
      await tx.trackingSession.upsert({
        where: { id: body.trackingSessionId },
        update: { status: 'ACTIVE' },
        create: {
          id: body.trackingSessionId,
          cameraId,
          modelVersion: body.modelVersion ?? 'yolo-bytetrack-cpu',
          status: 'ACTIVE',
        },
      });
    }

    if (body.status === 'OFFLINE' && previousStatus !== 'OFFLINE') {
      await tx.alert.create({
        data: {
          factoryId: camera.factoryId,
          cameraId: camera.id,
          alertType: 'CAMERA_OFFLINE',
          severity: 'CRITICAL',
          status: 'OPEN',
          title: `Camera offline: ${camera.name} (${camera.code})`,
          message:
            body.reason ??
            'Camera feed became unavailable. Worker timers remain preserved (no auto-pause).',
        },
      });
    }
  });

  if (body.status === 'ONLINE') {
    emitScopedEvent(
      'camera:online',
      { cameraId: camera.id, code: camera.code, timestamp: now.toISOString() },
      { factoryId: camera.factoryId }
    );
  } else if (body.status === 'OFFLINE') {
    emitScopedEvent(
      'camera:offline',
      {
        cameraId: camera.id,
        code: camera.code,
        reason: body.reason ?? 'Camera disconnected',
        timestamp: now.toISOString(),
      },
      { factoryId: camera.factoryId }
    );
  }

  res.json({ data: { cameraId: camera.id, status: body.status } });
});
