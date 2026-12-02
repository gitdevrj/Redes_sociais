import { env } from '@hub/config';
import { parseKeyring } from '@hub/crypto';
import { prisma, purgeOldLogs } from '@hub/db';
import { ProviderRegistry } from '@hub/providers';
import { createQueue, maintenanceJobSchema, publishJobSchema, QUEUES, redisConnection } from '@hub/queue';
import { S3Storage } from '@hub/storage';
import { DelayedError, UnrecoverableError, Worker } from 'bullmq';
import pino from 'pino';
import { notifierFromEnv } from './notify';
import { processPublication } from './publish';
import { reconcile } from './reconcile';

const e = env();
const logger = pino({ level: e.LOG_LEVEL, base: { svc: 'worker' } });
const log = (msg: string, data?: Record<string, unknown>) => logger.info(data ?? {}, msg);
const connection = redisConnection(e.REDIS_URL);
const db = prisma();
const registry = new ProviderRegistry(e.DRY_RUN); // providers reais são registrados a partir da Fase 2
const storage = S3Storage.fromEnv();
const keyring = parseKeyring(e.TOKEN_ENC_KEYS);
const notifier = notifierFromEnv(process.env, (m) => logger.warn(m));
const publishQueue = createQueue('publish', connection);
const maintenanceQueue = createQueue('maintenance', connection);

if (e.DRY_RUN) logger.warn('DRY_RUN ligado: nenhuma rede real será chamada');
await storage.ensureBucket().catch((err: unknown) => logger.error({ err: String(err) }, 'bucket S3 indisponível'));

const publishWorker = new Worker(
  QUEUES.publish,
  async (job, token) => {
    const { publicationId } = publishJobSchema.parse(job.data);
    const attempts = job.opts.attempts ?? 1;
    const out = await processPublication({ db, registry, storage, keyring, notifier, log }, publicationId, job.attemptsMade + 1, job.attemptsMade + 1 >= attempts);
    switch (out.kind) {
      case 'requeue':
        await job.moveToDelayed(out.at.getTime(), token);
        throw new DelayedError();
      case 'retry':
        throw new Error(out.error); // BullMQ aplica o backoff exponencial
      case 'failed':
        throw new UnrecoverableError(out.error);
      default:
        return out;
    }
  },
  { connection, concurrency: 4 },
);

const maintenanceWorker = new Worker(
  QUEUES.maintenance,
  async (job) => {
    const data = maintenanceJobSchema.parse(job.data);
    if (data.kind === 'reconcile') return { enqueued: await reconcile(db, publishQueue) };
    return purgeOldLogs(db, data.days);
  },
  { connection },
);

await maintenanceQueue.upsertJobScheduler('reconcile', { every: 60_000 }, { name: 'reconcile', data: { kind: 'reconcile' } });
await maintenanceQueue.upsertJobScheduler(
  'purge-logs',
  { pattern: '17 3 * * *', tz: e.DEFAULT_TIMEZONE },
  { name: 'purge-logs', data: { kind: 'purge-logs', days: Number(process.env.LOG_RETENTION_DAYS ?? 365) } },
);

for (const w of [publishWorker, maintenanceWorker]) {
  w.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'job falhou'));
}
logger.info('worker no ar');

async function shutdown(signal: string) {
  logger.info({ signal }, 'encerrando');
  await Promise.all([publishWorker.close(), maintenanceWorker.close(), publishQueue.close(), maintenanceQueue.close()]);
  await db.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
