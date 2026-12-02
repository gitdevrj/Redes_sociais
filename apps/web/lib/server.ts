import 'server-only';
import { env } from '@hub/config';
import { parseKeyring, type Keyring } from '@hub/crypto';
import { prisma, resolveWorkspace, type WorkspaceCtx } from '@hub/db';
import type { Permission } from '@hub/core';
import { createQueue } from '@hub/queue';
import { S3Storage } from '@hub/storage';
import type { Queue } from 'bullmq';
import { notFound, redirect } from 'next/navigation';
import { auth } from '@/auth';

const g = globalThis as unknown as { __hubQueue?: Queue; __hubStorage?: S3Storage; __hubKeyring?: Keyring };

export const db = () => prisma();
export const publishQueue = () => (g.__hubQueue ??= createQueue('publish'));
export const storage = () => (g.__hubStorage ??= S3Storage.fromEnv());
export const keyring = () => (g.__hubKeyring ??= parseKeyring(env().TOKEN_ENC_KEYS));

/** Antecedência padrão quando o conteúdo não tem horário: dá tempo de cancelar. */
export const publishLeadMs = () => Number(process.env.PUBLISH_DEFAULT_LEAD_SECONDS ?? 60) * 1000;

export async function requireUser(): Promise<{ id: string; email: string }> {
  const s = await auth();
  if (!s?.user?.id || !s.user.email) redirect('/login');
  return { id: s.user.id, email: s.user.email };
}

export async function requireWorkspace(slug: string, permission?: Permission): Promise<WorkspaceCtx> {
  const user = await requireUser();
  try {
    return await resolveWorkspace(db(), user.id, slug, permission);
  } catch {
    notFound(); // não revela se o workspace existe
  }
}
