import type { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';

export interface AuditInput {
  factoryId?: string | null;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson?: unknown;
  afterJson?: unknown;
  ipAddress?: string | null;
  reason?: string | null;
}

export async function recordAuditLog(
  input: AuditInput,
  tx: Prisma.TransactionClient | typeof prisma = prisma
): Promise<void> {
  await tx.auditLog.create({
    data: {
      factoryId: input.factoryId ?? null,
      actorId: input.actorId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      beforeJson: input.beforeJson === undefined ? undefined : (input.beforeJson as Prisma.InputJsonValue),
      afterJson: input.afterJson === undefined ? undefined : (input.afterJson as Prisma.InputJsonValue),
      ipAddress: input.ipAddress ?? null,
      reason: input.reason ?? null,
    },
  });
}
