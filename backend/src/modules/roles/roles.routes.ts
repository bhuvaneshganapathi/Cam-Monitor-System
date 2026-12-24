import { Router } from 'express';
import { prisma } from '../../db/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireAnyPermission } from '../../middleware/rbac.js';

export const rolesRouter = Router();

rolesRouter.get('/', requireAuth, requireAnyPermission('users:manage', 'roles:manage'), async (_req, res) => {
  const roles = await prisma.role.findMany({
    include: {
      rolePermissions: {
        include: { permission: true },
      },
    },
    orderBy: { name: 'asc' },
  });

  res.json({
    data: roles.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      permissions: r.rolePermissions.map((rp) => rp.permission.key),
    })),
  });
});
