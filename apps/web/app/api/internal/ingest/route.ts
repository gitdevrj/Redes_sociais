import { NextResponse } from 'next/server';
import { checkInternal, parseJson } from '@/lib/internal-auth';
import { db } from '@/lib/server';
import { ingestContent } from '@/lib/services/ingest';
import { ingestSchema } from '@/lib/services/schemas';

/** Serviço de mídia entrega um conteúdo analisado + textos por rede. Vai para "Em aprovação". */
export async function POST(req: Request) {
  const denied = checkInternal(req);
  if (denied) return denied;
  const parsed = await parseJson(req, ingestSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const r = await ingestContent(db(), parsed.data);
    return NextResponse.json(r, { status: r.created ? 201 : 200 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'erro' }, { status: 422 });
  }
}
