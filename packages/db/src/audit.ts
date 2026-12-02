import type { Db } from './client';
import type { Prisma } from './generated/prisma/client';

export type AuditInput = {
  workspaceId?: string | null;
  userId?: string | null;
  actor: string;
  action: string;
  entity: string;
  entityId?: string | null;
  diff?: Prisma.InputJsonValue;
  ip?: string | null;
};

/** Registra quem fez o quê e quando. Nunca grave tokens/segredos em `diff`. */
export async function audit(db: Db | Prisma.TransactionClient, a: AuditInput): Promise<void> {
  await db.auditLog.create({
    data: {
      workspaceId: a.workspaceId ?? null,
      userId: a.userId ?? null,
      actor: a.actor,
      action: a.action,
      entity: a.entity,
      entityId: a.entityId ?? null,
      diff: a.diff,
      ip: a.ip ?? null,
    },
  });
}

/** Apaga registros de auditoria/tentativas mais antigos que `days` (política de retenção LGPD). */
export async function purgeOldLogs(db: Db, days: number, now = new Date()): Promise<{ audit: number; attempts: number }> {
  const before = new Date(now.getTime() - days * 86_400_000);
  const [a, p] = await db.$transaction([
    db.auditLog.deleteMany({ where: { at: { lt: before } } }),
    db.publishAttempt.deleteMany({ where: { startedAt: { lt: before } } }),
  ]);
  return { audit: a.count, attempts: p.count };
}
