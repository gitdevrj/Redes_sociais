import { checkQuota, quotaDay, YOUTUBE_BUCKETS, YOUTUBE_COSTS, type YoutubeOperation } from '@hub/core';
import type { Db } from './client';

export class QuotaUnavailableError extends Error {
  constructor(message: string, readonly retryAt: Date) {
    super(message);
  }
}

/**
 * Reserva unidades de cota de forma atômica (UPDATE condicional no Postgres).
 * Se não houver saldo, lança QuotaUnavailableError com o horário do próximo reset.
 */
export async function reserveYoutubeQuota(db: Db, apiProjectId: string, op: YoutubeOperation, now = new Date()) {
  const { bucket, units } = YOUTUBE_COSTS[op];
  const project = await db.apiProject.findUniqueOrThrow({ where: { id: apiProjectId } });
  const limit = bucket === 'default' ? project.dailyQuota : YOUTUBE_BUCKETS[bucket];
  const day = quotaDay(now);

  await db.$executeRaw`
    INSERT INTO "QuotaLedger" ("apiProjectId", "day", "bucket", "unitsUsed", "updatedAt")
    VALUES (${apiProjectId}::uuid, ${day}, ${bucket}, 0, now())
    ON CONFLICT DO NOTHING`;
  const updated = await db.$executeRaw`
    UPDATE "QuotaLedger" SET "unitsUsed" = "unitsUsed" + ${units}, "updatedAt" = now()
    WHERE "apiProjectId" = ${apiProjectId}::uuid AND "day" = ${day} AND "bucket" = ${bucket}
      AND "unitsUsed" + ${units} <= ${limit}`;

  const row = await db.quotaLedger.findUniqueOrThrow({ where: { apiProjectId_day_bucket: { apiProjectId, day, bucket } } });
  const check = checkQuota(row.unitsUsed - (updated ? units : 0), units, limit, now);
  if (!updated) {
    throw new QuotaUnavailableError(`Cota do YouTube esgotada no balde "${bucket}" (${row.unitsUsed}/${limit})`, check.ok ? now : check.retryAt);
  }
  return { bucket, used: row.unitsUsed, limit, alert: check.alert };
}
