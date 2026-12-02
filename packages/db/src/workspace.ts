import { assertCan, type Permission, type Role } from '@hub/core';
import type { Db } from './client';

export class NotMemberError extends Error {
  constructor() {
    super('Workspace não encontrado ou sem acesso');
  }
}

export type WorkspaceCtx = { workspaceId: string; userId: string; role: Role; timezone: string; slug: string };

/**
 * Resolve o workspace pelo slug e confere se o usuário é membro.
 * TODO acesso a dado de negócio deve passar por aqui (ou receber um WorkspaceCtx).
 */
export async function resolveWorkspace(db: Db, userId: string, slug: string, permission?: Permission): Promise<WorkspaceCtx> {
  const m = await db.membership.findFirst({
    where: { userId, workspace: { slug } },
    include: { workspace: { select: { id: true, timezone: true, slug: true } } },
  });
  if (!m) throw new NotMemberError();
  if (permission) assertCan(m.role, permission);
  return { workspaceId: m.workspace.id, userId, role: m.role, timezone: m.workspace.timezone, slug: m.workspace.slug };
}

export async function listWorkspacesForUser(db: Db, userId: string) {
  return db.membership.findMany({
    where: { userId },
    include: { workspace: { select: { id: true, name: true, slug: true } } },
    orderBy: { workspace: { createdAt: 'asc' } },
  });
}

/**
 * Exclusão de workspace (LGPD): remove o banco em cascata e devolve as chaves de mídia
 * para o chamador apagar do armazenamento (S3/R2).
 */
export async function deleteWorkspace(db: Db, workspaceId: string): Promise<string[]> {
  const keys = (await db.mediaAsset.findMany({ where: { workspaceId }, select: { storageKey: true } })).map((m) => m.storageKey);
  await db.$transaction([
    db.contentMedia.deleteMany({ where: { content: { workspaceId } } }),
    db.workspace.delete({ where: { id: workspaceId } }),
  ]);
  return keys;
}
