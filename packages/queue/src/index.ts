import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import { z } from 'zod';

/**
 * Filas do Hub. O banco é a fonte da verdade; o Redis só transporta.
 * Se o Redis perder jobs, o reconciler (a cada minuto) reenfileira o que estiver vencido.
 */
export const QUEUES = {
  publish: 'publish',
  maintenance: 'maintenance',
  /** Consumida pelo serviço Python (services/media). */
  media: 'media',
} as const;

export const publishJobSchema = z.object({ publicationId: z.string().uuid() });
export type PublishJob = z.infer<typeof publishJobSchema>;

export const maintenanceJobSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('reconcile') }),
  z.object({ kind: z.literal('purge-logs'), days: z.number().int().positive() }),
]);
export type MaintenanceJob = z.infer<typeof maintenanceJobSchema>;

export const mediaJobSchema = z.object({
  kind: z.enum(['analyze', 'transcribe', 'reframe']),
  workspaceId: z.string().uuid(),
  assetId: z.string().uuid(),
  options: z.record(z.string(), z.unknown()).default({}),
});
export type MediaJob = z.infer<typeof mediaJobSchema>;

/** Retry padrão: 6 tentativas com backoff exponencial a partir de 30 s (~30 min no total). */
export const PUBLISH_JOB_OPTIONS: JobsOptions = {
  attempts: 6,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: { age: 7 * 86_400, count: 1000 },
  removeOnFail: { age: 30 * 86_400 },
};

export function redisConnection(url = process.env.REDIS_URL ?? 'redis://localhost:6379'): ConnectionOptions {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    tls: u.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

/** jobId determinístico = idempotência na fila: o mesmo job não entra duas vezes. */
export function publishJobId(publicationId: string, revision: number): string {
  return `pub-${publicationId}-r${revision}`;
}

export async function enqueuePublish(
  queue: Queue,
  p: { publicationId: string; revision: number; runAt: Date },
  now = new Date(),
): Promise<void> {
  const data: PublishJob = publishJobSchema.parse({ publicationId: p.publicationId });
  await queue.add('publish', data, {
    ...PUBLISH_JOB_OPTIONS,
    jobId: publishJobId(p.publicationId, p.revision),
    delay: Math.max(0, p.runAt.getTime() - now.getTime()),
  });
}

export function createQueue(name: keyof typeof QUEUES, connection: ConnectionOptions = redisConnection()): Queue {
  return new Queue(QUEUES[name], { connection });
}
