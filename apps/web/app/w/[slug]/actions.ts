'use server';

import { env } from '@hub/config';
import { isNetwork } from '@hub/core';
import { revalidatePath } from 'next/cache';
import { db, publishLeadMs, keyring, publishQueue, requireWorkspace } from '@/lib/server';
import { connectMockAccount, disconnectAccount } from '@/lib/services/accounts';
import { approveAndSchedule } from '@/lib/services/schedule';

export async function approveAction(slug: string, contentId: string) {
  const ws = await requireWorkspace(slug, 'content.approve');
  await approveAndSchedule(db(), publishQueue(), { workspaceId: ws.workspaceId, contentId, actor: `user:${ws.userId}`, userId: ws.userId, channel: 'web', leadMs: publishLeadMs() });
  revalidatePath(`/w/${slug}`);
}

export async function connectMockAction(slug: string, network: string) {
  const ws = await requireWorkspace(slug, 'accounts.manage');
  if (!isNetwork(network)) throw new Error('rede inválida');
  await connectMockAccount(db(), keyring(), { workspaceId: ws.workspaceId, network, userId: ws.userId, dryRun: env().DRY_RUN });
  revalidatePath(`/w/${slug}/integracoes`);
}

export async function disconnectAction(slug: string, accountId: string) {
  const ws = await requireWorkspace(slug, 'accounts.manage');
  await disconnectAccount(db(), { workspaceId: ws.workspaceId, accountId, userId: ws.userId });
  revalidatePath(`/w/${slug}/integracoes`);
}
