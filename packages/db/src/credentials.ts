import { decrypt, encrypt, type Keyring } from '@hub/crypto';
import type { Db } from './client';

export type PlainCredential = { accessToken: string; refreshToken?: string; expiresAt?: Date; scopes: string[] };

/** Grava tokens OAuth cifrados (AAD = id da conta). */
export async function saveCredential(db: Db, ring: Keyring, socialAccountId: string, c: PlainCredential): Promise<void> {
  const data = {
    accessTokenEnc: encrypt(ring, c.accessToken, socialAccountId),
    refreshTokenEnc: c.refreshToken ? encrypt(ring, c.refreshToken, socialAccountId) : null,
    keyVersion: ring.current,
    expiresAt: c.expiresAt ?? null,
    scopes: c.scopes,
  };
  await db.oAuthCredential.upsert({ where: { socialAccountId }, create: { socialAccountId, ...data }, update: data });
}

export async function loadCredential(db: Db, ring: Keyring, socialAccountId: string): Promise<PlainCredential | null> {
  const row = await db.oAuthCredential.findUnique({ where: { socialAccountId } });
  if (!row) return null;
  return {
    accessToken: decrypt(ring, row.accessTokenEnc, socialAccountId),
    refreshToken: row.refreshTokenEnc ? decrypt(ring, row.refreshTokenEnc, socialAccountId) : undefined,
    expiresAt: row.expiresAt ?? undefined,
    scopes: row.scopes,
  };
}

/** Recifra com a chave atual todas as credenciais de versões antigas. Retorna quantas mudaram. */
export async function rotateCredentials(db: Db, ring: Keyring): Promise<number> {
  const rows = await db.oAuthCredential.findMany({ where: { keyVersion: { lt: ring.current } } });
  for (const r of rows) {
    const plain = await loadCredential(db, ring, r.socialAccountId);
    if (plain) await saveCredential(db, ring, r.socialAccountId, plain);
  }
  return rows.length;
}
