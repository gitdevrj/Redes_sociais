import { NextResponse } from 'next/server';
import { checkInternal, parseJson } from '@/lib/internal-auth';
import { db, publishLeadMs, publishQueue } from '@/lib/server';
import { approveAndSchedule } from '@/lib/services/schedule';
import { approveSchema } from '@/lib/services/schemas';

/** Aprovação vinda do Telegram (botão "Aprovar"): agenda as redes conectadas. */
export async function POST(req: Request) {
  const denied = checkInternal(req);
  if (denied) return denied;
  const parsed = await parseJson(req, approveSchema);
  if ('error' in parsed) return parsed.error;
  const content = await db().contentItem.findUnique({
    where: { workspaceId_sourceRef: { workspaceId: parsed.data.workspaceId, sourceRef: parsed.data.sourceRef } },
  });
  if (!content) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  try {
    const r = await approveAndSchedule(db(), publishQueue(), {
      workspaceId: parsed.data.workspaceId, contentId: content.id, actor: parsed.data.approvedBy, channel: 'telegram', leadMs: publishLeadMs(),
    });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'erro' }, { status: 409 });
  }
}
