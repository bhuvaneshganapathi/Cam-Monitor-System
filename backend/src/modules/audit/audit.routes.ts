import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { getAuthorizedFactoryFilter, requirePermission } from '../../middleware/rbac.js';

export const auditRouter = Router();

const listAuditSchema = z.object({
  factoryId: z.string().uuid().optional(),
  entityType: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

auditRouter.get('/', requireAuth, requirePermission('audit:read'), async (req, res) => {
  const query = listAuditSchema.parse(req.query);
  const factoryScope = getAuthorizedFactoryFilter(req.auth!, query.factoryId);

  const logs = await prisma.auditLog.findMany({
    where: {
      ...(factoryScope ? { factoryId: factoryScope } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: query.limit,
    include: {
      actor: {
        select: { id: true, email: true, fullName: true },
      },
    },
  });

  res.json({ data: logs });
});
