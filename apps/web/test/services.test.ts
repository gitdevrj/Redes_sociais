/** Integração dos serviços do web com Postgres real (DATABASE_URL_TEST). */
import { generateKey, parseKeyring } from '@hub/crypto';
import { createPrisma, type Db } from '@hub/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { connectMockAccount } from '../lib/services/accounts';
import { ingestContent, resolveTargetWorkspace } from '../lib/services/ingest';
import { approveAndSchedule } from '../lib/services/schedule';
import { ingestSchema } from '../lib/services/schemas';

const url = process.env.DATABASE_URL_TEST;
const d = url ? describe : describe.skip;
let db: Db;
const ring = parseKeyring(`1:${generateKey()}`);
const sha = (c: string) => c.repeat(64).slice(0, 64);

async function newWorkspace() {
  const user = await db.user.create({ data: { email: `${crypto.randomUUID()}@x.com` } });
  const ws = await db.workspace.create({ data: { name: 'W', slug: `w-${crypto.randomUUID()}`, memberships: { create: { userId: user.id, role: 'owner' } } } });
  return { user, ws };
}

function payload(workspaceId: string, sourceRef = 'telegram:abc') {
  return ingestSchema.parse({
    workspaceId, sourceRef, title: 'Fluxo de caixa: 3 erros', briefing: 'vídeo curto',
    media: [{ storageKey: `${workspaceId}/2026/12/x-video.mp4`, filename: 'video.mp4', mime: 'video/mp4', bytes: 1000, sha256: sha('a'), durationS: 42 }],
    variants: [
      { network: 'instagram', format: 'reel', caption: 'Legenda IG #financas', alternatives: [{ style: 'informativa', text: 'Legenda IG' }], suggestedAt: '2030-01-10T12:00:00Z' },
      { network: 'youtube', format: 'short', title: '3 erros no fluxo de caixa', caption: 'Descrição', suggestedAt: '2030-01-10T15:00:00Z' },
      { network: 'linkedin', format: 'video', caption: 'Texto LinkedIn' },
    ],
  });
}

d('serviços do painel', () => {
  beforeAll(() => void (db = createPrisma(url)));
  afterAll(async () => db?.$disconnect());

  it('ingestão cria conteúdo em aprovação e é idempotente', async () => {
    const { ws } = await newWorkspace();
    const a = await ingestContent(db, payload(ws.id));
    const b = await ingestContent(db, payload(ws.id));
    expect(a.created).toBe(true);
    expect(b).toEqual({ contentId: a.contentId, created: false });
    const c = await db.contentItem.findUniqueOrThrow({ where: { id: a.contentId }, include: { variants: true, media: true } });
    expect(c.status).toBe('in_review');
    expect(c.variants).toHaveLength(3);
    expect(c.media).toHaveLength(1);
    expect(c.plannedAt?.toISOString()).toBe('2030-01-10T12:00:00.000Z');
  });

  it('recusa mídia de outro workspace', async () => {
    const { ws } = await newWorkspace();
    const p = payload(ws.id);
    p.media[0]!.storageKey = 'outro-ws/x.mp4';
    await expect(ingestContent(db, p)).rejects.toThrow(/fora do workspace/);
  });

  it('resolve o workspace pelo chat do Telegram', async () => {
    const { ws } = await newWorkspace();
    await db.telegramChat.create({ data: { chatId: 987654321n, workspaceId: ws.id } });
    expect((await resolveTargetWorkspace(db, { telegramChatId: 987654321 }))?.id).toBe(ws.id);
    expect(await resolveTargetWorkspace(db, { telegramChatId: 1 })).toBeNull();
  });

  it('aprovar agenda só as redes conectadas e enfileira', async () => {
    const { ws, user } = await newWorkspace();
    await connectMockAccount(db, ring, { workspaceId: ws.id, network: 'instagram', userId: user.id, dryRun: true });
    const { contentId } = await ingestContent(db, payload(ws.id));
    // conta conectada depois: variante sem conta é ligada à nova conta
    await connectMockAccount(db, ring, { workspaceId: ws.id, network: 'youtube', userId: user.id, dryRun: true });
    const add = vi.fn();
    const now = new Date('2029-12-01T00:00:00Z');
    const r = await approveAndSchedule(db, { add }, { workspaceId: ws.id, contentId, actor: `user:${user.id}`, userId: user.id, channel: 'web', now });
    expect(r.scheduled.map((s) => s.network).sort()).toEqual(['instagram', 'youtube']);
    expect(r.skipped).toEqual([{ network: 'linkedin', reason: 'nenhuma conta conectada' }]);
    expect(add).toHaveBeenCalledTimes(2);
    // YouTube (agendamento nativo) sobe já; Instagram espera o horário
    const delays: number[] = add.mock.calls.map((c) => c[2].delay as number).sort((x, y) => x - y);
    expect(delays[0]).toBe(0);
    expect(delays[1]).toBe(new Date('2030-01-10T12:00:00Z').getTime() - now.getTime());
    const c = await db.contentItem.findUniqueOrThrow({ where: { id: contentId }, include: { approvals: true } });
    expect(c.status).toBe('scheduled');
    expect(c.approvals).toHaveLength(1);
  });

  it('não aprova conteúdo já publicado', async () => {
    const { ws } = await newWorkspace();
    const { contentId } = await ingestContent(db, payload(ws.id));
    await db.contentItem.update({ where: { id: contentId }, data: { status: 'published' } });
    await expect(approveAndSchedule(db, { add: vi.fn() }, { workspaceId: ws.id, contentId, actor: 'x', channel: 'web' })).rejects.toThrow(/Transição inválida/);
  });

  it('conta de teste só existe em DRY_RUN', async () => {
    const { ws, user } = await newWorkspace();
    await expect(connectMockAccount(db, ring, { workspaceId: ws.id, network: 'facebook', userId: user.id, dryRun: false })).rejects.toThrow(/DRY_RUN/);
  });
});
