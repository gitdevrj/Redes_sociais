import { assertTransition, idempotencyKey, NETWORK_LIMITS, type ContentStatus } from '@hub/core';
import { audit, type Db } from '@hub/db';
import { enqueuePublish } from '@hub/queue';
import type { Queue } from 'bullmq';

const APPROVABLE: readonly ContentStatus[] = ['in_review', 'approved', 'error'];

export type ApproveResult = { scheduled: { network: string; runAt: Date }[]; skipped: { network: string; reason: string }[] };

/**
 * Aprova o conteúdo e agenda cada variante que tem conta conectada.
 * - Redes com agendamento nativo (YouTube): o job roda já (upload) e a rede publica no horário (publishAt).
 * - Demais redes: o job roda no horário escolhido.
 * Publicações que falharam ganham nova revisão (nova chave de idempotência).
 */
export async function approveAndSchedule(
  db: Db,
  queue: Pick<Queue, 'add'>,
  p: { workspaceId: string; contentId: string; actor: string; userId?: string; channel: 'web' | 'telegram'; now?: Date; leadMs?: number },
): Promise<ApproveResult> {
  const now = p.now ?? new Date();
  const content = await db.contentItem.findFirst({
    where: { id: p.contentId, workspaceId: p.workspaceId },
    include: { variants: { include: { publication: true } } },
  });
  if (!content) throw new Error('Conteúdo não encontrado');
  const from = content.status as ContentStatus;
  // Aprovável: em aprovação, já aprovado (reagendar) ou com erro (tentar de novo).
  if (!APPROVABLE.includes(from)) assertTransition(from, 'approved');

  const result: ApproveResult = { scheduled: [], skipped: [] };
  const jobs: { publicationId: string; revision: number; runAt: Date }[] = [];

  await db.$transaction(async (tx) => {
    for (const v of content.variants) {
      if (!v.socialAccountId) {
        result.skipped.push({ network: v.network, reason: 'nenhuma conta conectada' });
        continue;
      }
      if (v.publication && ['published', 'scheduled_remote', 'uploading', 'processing'].includes(v.publication.state)) {
        result.skipped.push({ network: v.network, reason: `já está em ${v.publication.state}` });
        continue;
      }
      const wanted = v.scheduledAt && v.scheduledAt > now ? v.scheduledAt : new Date(now.getTime() + (p.leadMs ?? 60_000));
      const runAt = NETWORK_LIMITS[v.network].nativeScheduling ? now : wanted;
      const revision = v.publication ? v.publication.revision + 1 : 1;
      const key = idempotencyKey(v.id, revision);
      const pub = v.publication
        ? await tx.publication.update({ where: { id: v.publication.id }, data: { revision, idempotencyKey: key, state: 'queued', runAt, lastError: null } })
        : await tx.publication.create({ data: { variantId: v.id, revision, idempotencyKey: key, runAt } });
      if (!v.scheduledAt || v.scheduledAt <= now) await tx.contentVariant.update({ where: { id: v.id }, data: { scheduledAt: wanted } });
      jobs.push({ publicationId: pub.id, revision, runAt });
      result.scheduled.push({ network: v.network, runAt: wanted });
    }
    await tx.approvalStep.create({ data: { contentId: content.id, stage: 'approve', userId: p.userId, decision: 'approved', channel: p.channel } });
    await tx.contentItem.update({ where: { id: content.id }, data: { status: result.scheduled.length ? 'scheduled' : 'approved' } });
    await audit(tx, { workspaceId: p.workspaceId, userId: p.userId, actor: p.actor, action: 'content.approve', entity: 'ContentItem', entityId: content.id, diff: { channel: p.channel, scheduled: result.scheduled.map((s) => s.network) } });
  });
  // Só enfileira depois do commit; se o Redis falhar aqui, o reconciler pega em até 1 min.
  for (const j of jobs) await enqueuePublish(queue as Queue, j, now).catch(() => undefined);
  return result;
}
