import { objectKey } from '@hub/storage';
import { NextResponse } from 'next/server';
import { checkInternal, parseJson } from '@/lib/internal-auth';
import { db, storage } from '@/lib/server';
import { resolveTargetWorkspace } from '@/lib/services/ingest';
import { uploadRequestSchema } from '@/lib/services/schemas';

/** Serviço de mídia pede URLs assinadas para subir arquivos direto ao R2/MinIO. */
export async function POST(req: Request) {
  const denied = checkInternal(req);
  if (denied) return denied;
  const parsed = await parseJson(req, uploadRequestSchema);
  if ('error' in parsed) return parsed.error;
  const ws = await resolveTargetWorkspace(db(), parsed.data, process.env.DEFAULT_WORKSPACE_SLUG);
  if (!ws) return NextResponse.json({ error: 'workspace_not_found' }, { status: 404 });
  const uploads = await Promise.all(
    parsed.data.files.map(async (f) => {
      const key = objectKey(ws.id, f.filename);
      return { filename: f.filename, key, url: await storage().presignPut(key, f.mime, 3600) };
    }),
  );
  return NextResponse.json({ workspaceId: ws.id, workspaceSlug: ws.slug, uploads });
}
