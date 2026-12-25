import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { requireAiServiceAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { emitScopedEvent } from '../../sockets/realtime.js';
import { startWorkerSession, transitionWorkerTimer } from '../timers/timer.service.js';
import { canAutoPauseForActivity } from '../timers/timer.state-machine.js';

export const aiRouter = Router();

const aiEventSchema = z.object({
  eventId: z.string().uuid(),
  cameraId: z.string().uuid(),
  trackingSessionId: z.string().uuid(),
  trackId: z.string().min(1).max(80),
  workerId: z.string().uuid().nullable().optional(),
  identityStatus: z.enum(['VERIFIED', 'UNVERIFIED', 'AMBIGUOUS']),
  activity: z.enum([
    'ASSEMBLY',
    'MACHINE_OPERATION',
    'QUALITY_INSPECTION',
    'MATERIAL_HANDLING',
    'WALKING',
    'STATIONARY_WORK',
    'POSSIBLE_INACTIVITY',
    'UNKNOWN',
    'REVIEW_REQUIRED',
  ]),
  confidence: z.number().min(0).max(1),
  observedAt: z.iso.datetime(),
  modelVersion: z.string().min(1).max(80),
  evidence: z.record(z.string(), z.unknown()).optional(),
});

const aiHeartbeatSchema = z.object({
  status: z.enum(['ONLINE', 'DEGRADED', 'OFFLINE']),
  cameraId: z.string().uuid().optional(),
  message: z.string().max(240).optional(),
});

const ACTIVE_WORK_EVENTS = new Set([
  'ASSEMBLY',
  'MACHINE_OPERATION',
  'QUALITY_INSPECTION',
  'MATERIAL_HANDLING',
  'WALKING',
  'STATIONARY_WORK',
]);

aiRouter.post('/heartbeat', requireAiServiceAuth, async (req, res) => {
  const body = aiHeartbeatSchema.parse(req.body);
  if (body.status === 'OFFLINE' && body.cameraId) {
    const cam = await prisma.camera.findUnique({ where: { id: body.cameraId } });
    if (cam) {
      const alert = await prisma.alert.create({
        data: {
          factoryId: cam.factoryId,
          cameraId: cam.id,
          alertType: 'AI_SERVICE_OFFLINE',
          severity: 'CRITICAL',
          status: 'OPEN',
          title: `AI service offline (${req.aiServiceId})`,
          message:
            body.message ??
            'AI inference disconnected. Worker timers are preserved without automatic pauses.',
        },
      });
      emitScopedEvent('alert:created', alert, { factoryId: cam.factoryId });
    }
  }
  res.json({ data: { serviceId: req.aiServiceId, status: body.status } });
});

aiRouter.post('/events', requireAiServiceAuth, async (req, res) => {
  const payload = aiEventSchema.parse(req.body);

  const observedAt = new Date(payload.observedAt);
  const ageSeconds = Math.abs(Date.now() - observedAt.getTime()) / 1000;
  if (ageSeconds > env.AI_EVENT_MAX_AGE_SECONDS) {
    throw new AppError(
      422,
      'STALE_AI_EVENT',
      `Event timestamp age (${Math.round(ageSeconds)}s) exceeds limit`
    );
  }

  const duplicate = await prisma.activityEvent.findUnique({
    where: { eventId: payload.eventId },
  });
  if (duplicate) {
    res.status(200).json({ data: { idempotentReplay: true, activityEventId: duplicate.id } });
    return;
  }

  const camera = await prisma.camera.findUnique({ where: { id: payload.cameraId } });
  if (!camera) {
    throw new AppError(404, 'CAMERA_NOT_FOUND', 'Camera not registered');
  }

  // Ensure tracking session exists
  await prisma.trackingSession.upsert({
    where: { id: payload.trackingSessionId },
    update: { status: 'ACTIVE' },
    create: {
      id: payload.trackingSessionId,
      cameraId: camera.id,
      modelVersion: payload.modelVersion,
      status: 'ACTIVE',
    },
  });

  // Never trust workerId from AI service; verify against active DB assignment
  const verifiedAssignment = await prisma.workerCameraAssignment.findFirst({
    where: {
      cameraId: camera.id,
      trackingSessionId: payload.trackingSessionId,
      trackId: payload.trackId,
      identityStatus: 'VERIFIED',
      validTo: null,
    },
    include: {
      worker: {
        include: {
          shift: { include: { policy: true } },
        },
      },
    },
  });

  const resolvedWorker = verifiedAssignment?.worker ?? null;
  const effectiveIdentityStatus = resolvedWorker
    ? payload.identityStatus === 'AMBIGUOUS'
      ? 'AMBIGUOUS'
      : 'VERIFIED'
    : payload.identityStatus === 'AMBIGUOUS'
      ? 'AMBIGUOUS'
      : 'UNVERIFIED';

  const savedEvent = await prisma.$transaction(async (tx) => {
    await tx.camera.update({
      where: { id: camera.id },
      data: { status: 'ONLINE', lastSeenAt: new Date() },
    });

    return tx.activityEvent.create({
      data: {
        factoryId: camera.factoryId,
        workerId: resolvedWorker?.id ?? null,
        cameraId: camera.id,
        trackingSessionId: payload.trackingSessionId,
        trackId: payload.trackId,
        eventId: payload.eventId,
        eventType: payload.activity,
        identityStatus: effectiveIdentityStatus,
        confidence: payload.confidence,
        observedAt,
        modelVersion: payload.modelVersion,
        evidenceJson: (payload.evidence ?? {}) as object,
      },
    });
  });

  if (effectiveIdentityStatus === 'AMBIGUOUS') {
    const existingIdentityAlert = await prisma.alert.findFirst({
      where: {
        factoryId: camera.factoryId,
        cameraId: camera.id,
        alertType: 'IDENTITY_UNCERTAIN',
        status: 'OPEN',
      },
    });
    if (!existingIdentityAlert) {
      const alert = await prisma.alert.create({
        data: {
          factoryId: camera.factoryId,
          cameraId: camera.id,
          workerId: resolvedWorker?.id ?? null,
          alertType: 'IDENTITY_UNCERTAIN',
          severity: 'WARNING',
          status: 'OPEN',
          title: `Identity verification needed (${payload.trackId})`,
          message:
            'Track identity became ambiguous or unverified. Timer was NOT automatically paused.',
        },
      });
      emitScopedEvent('alert:created', alert, {
        factoryId: camera.factoryId,
        departmentId: resolvedWorker?.departmentId ?? null,
        workerId: resolvedWorker?.id ?? null,
      });
    }
    res.status(201).json({ data: { idempotentReplay: false, activityEvent: savedEvent } });
    return;
  }

  // Only verified workers with an open WorkSession undergo activity-to-timer evaluation
  if (resolvedWorker && effectiveIdentityStatus === 'VERIFIED') {
    emitScopedEvent(
      'worker:activity_detected',
      {
        workerId: resolvedWorker.id,
        cameraId: camera.id,
        trackId: payload.trackId,
        activity: payload.activity,
        confidence: payload.confidence,
        observedAt: observedAt.toISOString(),
      },
      {
        factoryId: camera.factoryId,
        departmentId: resolvedWorker.departmentId,
        workerId: resolvedWorker.id,
      }
    );

    const openSession = await prisma.workSession.findFirst({
      where: { workerId: resolvedWorker.id, endedAt: null },
    });

    const isObservingStage = payload.evidence?.stage === 'observing';

    if (!openSession && ACTIVE_WORK_EVENTS.has(payload.activity) && !isObservingStage) {
      let checkedIn = await prisma.attendanceRecord.findFirst({
        where: { workerId: resolvedWorker.id, status: 'CHECKED_IN', checkOutAt: null },
      });
      if (!checkedIn) {
        const shiftId =
          resolvedWorker.shiftId ??
          (await prisma.shift.findFirst({ where: { factoryId: camera.factoryId } }))?.id;
        if (shiftId) {
          checkedIn = await prisma.attendanceRecord.create({
            data: {
              workerId: resolvedWorker.id,
              shiftId,
              checkInAt: observedAt,
              status: 'CHECKED_IN',
            },
          });
        }
      }
      if (checkedIn) {
        await startWorkerSession({
          workerId: resolvedWorker.id,
          actorId: verifiedAssignment!.verifiedById,
          reason: `Auto-started on active work (${payload.activity})`,
          idempotencyKey: `ai-autostart:${payload.eventId}`,
        });
      }
    } else if (openSession) {
      const policy = resolvedWorker.shift?.policy;

      if (payload.activity === 'UNKNOWN') {
        // Explicit safeguard: UNKNOWN never pauses a timer
      } else if (payload.activity === 'POSSIBLE_INACTIVITY') {
        const isValidatedAutoPause =
          Boolean(payload.evidence?.sustainedValidated) &&
          canAutoPauseForActivity({
            activityType: payload.activity,
            identityStatus: 'VERIFIED',
            cameraOnline: true,
            aiOnline: true,
            autoPausePolicyEnabled: Boolean(policy?.autoPauseOnValidatedIdle),
          });

        if (
          (openSession.status === 'ACTIVE' || openSession.status === 'IDLE_PENDING') &&
          isValidatedAutoPause
        ) {
          await transitionWorkerTimer({
            workerId: resolvedWorker.id,
            toState: 'PAUSED_INACTIVE',
            eventType: 'INACTIVITY_PAUSED',
            reason:
              payload.evidence?.reason === 'worker_left_camera_frame'
                ? 'Auto-paused: worker left camera view'
                : 'Auto-paused: worker stopped working (sustained inactivity)',
            idempotencyKey: `ai-pause:${payload.eventId}`,
            sourceEventId: savedEvent.id,
            occurredAt: observedAt,
          });

          const updatedIdle = await prisma.inactivityEvent.updateMany({
            where: {
              workerId: resolvedWorker.id,
              workSessionId: openSession.id,
              status: { in: ['CANDIDATE', 'WARNING'] },
            },
            data: { status: 'VALIDATED_PAUSE', validatedAt: observedAt },
          });

          if (updatedIdle.count === 0) {
            await prisma.inactivityEvent.create({
              data: {
                factoryId: camera.factoryId,
                workerId: resolvedWorker.id,
                workSessionId: openSession.id,
                startAt: observedAt,
                validatedAt: observedAt,
                status: 'VALIDATED_PAUSE',
                evidenceSummary: {
                  activityEventId: savedEvent.id,
                  confidence: payload.confidence,
                  ...(payload.evidence ?? {}),
                },
              },
            });
          }

          const pauseAlert = await prisma.alert.create({
            data: {
              factoryId: camera.factoryId,
              departmentId: resolvedWorker.departmentId,
              workerId: resolvedWorker.id,
              cameraId: camera.id,
              alertType: 'TIMER_PAUSED',
              severity: 'WARNING',
              status: 'OPEN',
              title: `Work timer auto-paused: ${resolvedWorker.name}`,
              message:
                payload.evidence?.reason === 'worker_left_camera_frame'
                  ? 'Worker left the camera frame; work timer paused automatically until they resume work.'
                  : 'Worker stopped active work; timer paused automatically and will resume when work restarts.',
            },
          });
          emitScopedEvent('alert:created', pauseAlert, {
            factoryId: camera.factoryId,
            departmentId: resolvedWorker.departmentId,
            workerId: resolvedWorker.id,
          });
        } else if (openSession.status === 'ACTIVE') {
          await transitionWorkerTimer({
            workerId: resolvedWorker.id,
            toState: 'IDLE_PENDING',
            eventType: 'IDLE_WARNING_RAISED',
            reason: 'Possible inactivity candidate observed; awaiting validation/review',
            idempotencyKey: `ai-idle:${payload.eventId}`,
            sourceEventId: savedEvent.id,
            occurredAt: observedAt,
          });

          await prisma.inactivityEvent.create({
            data: {
              factoryId: camera.factoryId,
              workerId: resolvedWorker.id,
              workSessionId: openSession.id,
              startAt: observedAt,
              status: 'WARNING',
              evidenceSummary: {
                activityEventId: savedEvent.id,
                confidence: payload.confidence,
                ...(payload.evidence ?? {}),
              },
            },
          });

          const alert = await prisma.alert.create({
            data: {
              factoryId: camera.factoryId,
              departmentId: resolvedWorker.departmentId,
              workerId: resolvedWorker.id,
              cameraId: camera.id,
              alertType: 'POSSIBLE_INACTIVITY',
              severity: 'WARNING',
              status: 'OPEN',
              title: `Possible inactivity: ${resolvedWorker.name}`,
              message:
                'Worker appears idle; timer will auto-pause if inactivity continues.',
            },
          });
          emitScopedEvent('alert:created', alert, {
            factoryId: camera.factoryId,
            departmentId: resolvedWorker.departmentId,
            workerId: resolvedWorker.id,
          });
        }
      } else if (ACTIVE_WORK_EVENTS.has(payload.activity) && !isObservingStage) {
        if (openSession.status === 'IDLE_PENDING' || openSession.status === 'PAUSED_INACTIVE') {
          const wasPaused = openSession.status === 'PAUSED_INACTIVE';
          await transitionWorkerTimer({
            workerId: resolvedWorker.id,
            toState: 'ACTIVE',
            eventType: 'WORK_RESUMED',
            reason: `Resumed via ${payload.activity}`,
            idempotencyKey: `ai-resume:${payload.eventId}`,
            sourceEventId: savedEvent.id,
            occurredAt: observedAt,
          });

          await prisma.inactivityEvent.updateMany({
            where: {
              workerId: resolvedWorker.id,
              workSessionId: openSession.id,
              resolvedAt: null,
            },
            data: { status: 'DISMISSED', resolvedAt: observedAt },
          });

          if (wasPaused) {
            const resumeAlert = await prisma.alert.create({
              data: {
                factoryId: camera.factoryId,
                departmentId: resolvedWorker.departmentId,
                workerId: resolvedWorker.id,
                cameraId: camera.id,
                alertType: 'TIMER_RESUMED',
                severity: 'INFO',
                status: 'RESOLVED',
                title: `Timer resumed: ${resolvedWorker.name}`,
                message: `Validated resume (${payload.activity}).`,
                resolvedAt: observedAt,
              },
            });
            emitScopedEvent('alert:created', resumeAlert, {
              factoryId: camera.factoryId,
              departmentId: resolvedWorker.departmentId,
              workerId: resolvedWorker.id,
            });
          }
        }
      }
    }
  }

  res.status(201).json({ data: { idempotentReplay: false, activityEvent: savedEvent } });
});
