import { Router } from 'express';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { getAuthorizedFactoryFilter, requireAnyPermission } from '../../middleware/rbac.js';

export const systemRouter = Router();

systemRouter.get(
  '/metrics',
  requireAuth,
  requireAnyPermission('system:health', 'cameras:manage', 'reports:read'),
  async (req, res) => {
    const filter = getAuthorizedFactoryFilter(req.auth!);
    let dbHealthy: boolean;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbHealthy = true;
    } catch {
      dbHealthy = false;
    }

    const [cameras, openSessions, openAlerts] = dbHealthy
      ? await Promise.all([
          prisma.camera.findMany({
            where: filter ? { factoryId: filter } : {},
            select: { id: true, code: true, name: true, status: true, lastSeenAt: true },
          }),
          prisma.workSession.count({
            where: {
              ...(filter ? { factoryId: filter } : {}),
              endedAt: null,
            },
          }),
          prisma.alert.count({
            where: {
              ...(filter ? { factoryId: filter } : {}),
              status: { in: ['OPEN', 'ACKNOWLEDGED'] },
            },
          }),
        ])
      : [[], 0, 0];

    res.json({
      data: {
        dbHealthy,
        uptimeSeconds: Math.round(process.uptime()),
        memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
        cameras,
        openWorkSessions: openSessions,
        activeAlerts: openAlerts,
        timestamp: new Date().toISOString(),
      },
    });
  }
);
