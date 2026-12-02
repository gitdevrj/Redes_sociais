import { env } from '@hub/config';
import { safeEqual } from '@hub/crypto';
import { NextResponse } from 'next/server';
import { RateLimiter } from './rate-limit';

const limiter = new RateLimiter(120, 60_000);

/** API interna (serviço de mídia → Hub): Bearer INTERNAL_API_TOKEN + rate limit. */
export function checkInternal(req: Request): NextResponse | null {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  const rl = limiter.check(`internal:${ip}`);
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'retry-after': String(rl.retryAfterS) } });
  const header = req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token || !safeEqual(token, env().INTERNAL_API_TOKEN)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return null;
}

export async function parseJson<T>(req: Request, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: unknown[] } } }) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return { error: NextResponse.json({ error: 'invalid_json' }, { status: 400 }) } as const;
  }
  const r = schema.safeParse(body);
  if (!r.success) return { error: NextResponse.json({ error: 'validation', issues: r.error.issues }, { status: 422 }) } as const;
  return { data: r.data } as const;
}
