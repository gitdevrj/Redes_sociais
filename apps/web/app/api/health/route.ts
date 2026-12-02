import { NextResponse } from 'next/server';
import { db, publishQueue } from '@/lib/server';

export const dynamic = 'force-dynamic';

/** Saúde do serviço: banco e Redis. Não expõe detalhes internos. */
export async function GET() {
  const checks: Record<string, boolean> = {};
  try {
    await db().$queryRaw`SELECT 1`;
    checks.db = true;
  } catch {
    checks.db = false;
  }
  try {
    await Promise.race([
      publishQueue().getJobCounts('waiting'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
    ]);
    checks.redis = true;
  } catch {
    checks.redis = false;
  }
  const ok = Object.values(checks).every(Boolean);
  return NextResponse.json({ ok, checks }, { status: ok ? 200 : 503 });
}
