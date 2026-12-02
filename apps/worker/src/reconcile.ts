import type { Db } from '@hub/db';
import { enqueuePublish } from '@hub/queue';
import type { Queue } from 'bullmq';

/**
 * Rede de segurança: garante que toda publicação "queued" vencida (ou que vence nos próximos 2 min)
 * tenha job na fila. O jobId determinístico evita duplicar jobs que já existem.
 */
export async function reconcile(db: Db, queue: Queue, now = new Date()): Promise<number> {
  const due = await db.publication.findMany({
    where: { state: 'queued', runAt: { lte: new Date(now.getTime() + 120_000) } },
    select: { id: true, revision: true, runAt: true },
    take: 500,
  });
  for (const p of due) await enqueuePublish(queue, { publicationId: p.id, revision: p.revision, runAt: p.runAt }, now);
  // Uploads interrompidos (worker caiu no meio) voltam para a fila e retomam do checkpoint.
  const stuck = await db.publication.updateMany({
    where: { state: 'uploading', updatedAt: { lt: new Date(now.getTime() - 15 * 60_000) } },
    data: { state: 'queued' },
  });
  return due.length + stuck.count;
}
