import type { Network } from '@hub/core';
import type { Keyring } from '@hub/crypto';
import { audit, saveCredential, type Db } from '@hub/db';

/**
 * Conecta uma conta de TESTE (MockProvider). Só existe com DRY_RUN=true: permite exercitar o
 * fluxo inteiro (ingestão → aprovação → fila → "publicação") sem tocar em conta real.
 */
export async function connectMockAccount(db: Db, ring: Keyring, p: { workspaceId: string; network: Network; userId: string; dryRun: boolean }) {
  if (!p.dryRun) throw new Error('Contas de teste só com DRY_RUN=true');
  const acc = await db.socialAccount.upsert({
    where: { workspaceId_network_externalId: { workspaceId: p.workspaceId, network: p.network, externalId: `mock-${p.network}` } },
    create: { workspaceId: p.workspaceId, network: p.network, externalId: `mock-${p.network}`, handle: `@teste_${p.network}`, displayName: 'Conta de teste (simulada)', meta: { mock: true } },
    update: { status: 'active', lastError: null },
  });
  await saveCredential(db, ring, acc.id, { accessToken: 'mock', refreshToken: 'mock', expiresAt: new Date(Date.now() + 3600_000), scopes: ['mock'] });
  // Variantes já existentes sem conta passam a usar esta.
  await db.contentVariant.updateMany({ where: { network: p.network, socialAccountId: null, content: { workspaceId: p.workspaceId } }, data: { socialAccountId: acc.id } });
  await audit(db, { workspaceId: p.workspaceId, userId: p.userId, actor: `user:${p.userId}`, action: 'account.connect_mock', entity: 'SocialAccount', entityId: acc.id, diff: { network: p.network } });
  return acc;
}

export async function disconnectAccount(db: Db, p: { workspaceId: string; accountId: string; userId: string }) {
  const acc = await db.socialAccount.findFirst({ where: { id: p.accountId, workspaceId: p.workspaceId } });
  if (!acc) throw new Error('Conta não encontrada');
  await db.$transaction([
    db.oAuthCredential.deleteMany({ where: { socialAccountId: acc.id } }),
    db.socialAccount.update({ where: { id: acc.id }, data: { status: 'revoked' } }),
  ]);
  await audit(db, { workspaceId: p.workspaceId, userId: p.userId, actor: `user:${p.userId}`, action: 'account.disconnect', entity: 'SocialAccount', entityId: acc.id });
}
