/** Integração: Postgres real (DATABASE_URL_TEST) + MockProvider + MemoryStorage. Nada sai para a internet. */
import { generateKey, parseKeyring } from '@hub/crypto';
import { createPrisma, saveCredential, type Db } from '@hub/db';
import { MockProvider, ProviderRegistry, AuthError } from '@hub/providers';
import { MemoryStorage } from '@hub/storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processPublication, type PublishDeps } from '../src/publish';
import { reconcile } from '../src/reconcile';

const url = process.env.DATABASE_URL_TEST;
const d = url ? describe : describe.skip;
let db: Db;
const keyring = parseKeyring(`1:${generateKey()}`);
const sent: string[] = [];

function deps(registry = new ProviderRegistry(true)): PublishDeps {
  return { db, registry, storage: new MemoryStorage(), keyring, notifier: { send: async (t) => void sent.push(t) }, log: () => {} };
}

async function fixture(opts: { network?: 'instagram' | 'youtube' | 'facebook'; title?: string; runAt?: Date; apiProjectId?: string; status?: 'active' | 'needs_reauth' } = {}) {
  const network = opts.network ?? 'instagram';
  const ws = await db.workspace.create({ data: { name: 'T', slug: `t-${crypto.randomUUID()}` } });
  const acc = await db.socialAccount.create({
    data: { workspaceId: ws.id, network, externalId: crypto.randomUUID(), handle: '@teste', status: opts.status ?? 'active', apiProjectId: opts.apiProjectId },
  });
  await saveCredential(db, keyring, acc.id, { accessToken: 'tok', scopes: [] });
  const asset = await db.mediaAsset.create({ data: { workspaceId: ws.id, storageKey: `${ws.id}/v.mp4`, filename: 'v.mp4', mime: 'video/mp4', bytes: 10n, sha256: crypto.randomUUID() } });
  const content = await db.contentItem.create({
    data: { workspaceId: ws.id, title: 'Fluxo de caixa', status: 'scheduled', media: { create: { assetId: asset.id, position: 0 } } },
  });
  const variant = await db.contentVariant.create({
    data: { contentId: content.id, network, socialAccountId: acc.id, format: network === 'instagram' ? 'reel' : network === 'facebook' ? 'post' : 'video', caption: 'Legenda #financas', title: opts.title ?? '' },
  });
  const pub = await db.publication.create({
    data: { variantId: variant.id, idempotencyKey: `pub:${variant.id}:r1`, runAt: opts.runAt ?? new Date(Date.now() - 1000) },
  });
  return { ws, acc, content, variant, pub };
}

d('worker de publicação', () => {
  beforeAll(async () => {
    db = createPrisma(url);
  });
  beforeEach(() => void sent.splice(0));
  afterAll(async () => db?.$disconnect());

  it('publica (dry-run), registra tentativa e marca o conteúdo como publicado', async () => {
    const f = await fixture();
    const out = await processPublication(deps(), f.pub.id, 1, false);
    expect(out).toMatchObject({ kind: 'done', state: 'published' });
    const pub = await db.publication.findUniqueOrThrow({ where: { id: f.pub.id }, include: { attempts: true } });
    expect(pub).toMatchObject({ state: 'published', dryRun: true });
    expect(pub.attempts).toHaveLength(1);
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: f.content.id } })).status).toBe('published');
    expect(await db.auditLog.count({ where: { entityId: f.pub.id, action: 'publication.success' } })).toBe(1);
  });

  it('é idempotente: segunda execução não publica de novo', async () => {
    const f = await fixture();
    await processPublication(deps(), f.pub.id, 1, false);
    expect(await processPublication(deps(), f.pub.id, 2, false)).toMatchObject({ kind: 'skipped' });
  });

  it('antes da hora devolve para a fila', async () => {
    const at = new Date(Date.now() + 3_600_000);
    const f = await fixture({ runAt: at });
    expect(await processPublication(deps(), f.pub.id, 1, false)).toEqual({ kind: 'requeue', at, reason: 'ainda não chegou a hora' });
  });

  it('erro de validação falha sem retry e notifica', async () => {
    const f = await fixture({ network: 'youtube' }); // YouTube sem título
    const out = await processPublication(deps(), f.pub.id, 1, false);
    expect(out.kind).toBe('failed');
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: f.content.id } })).status).toBe('error');
    expect(sent[0]).toContain('Falha ao publicar');
  });

  it('conta desconectada não publica', async () => {
    const f = await fixture({ status: 'needs_reauth' });
    expect(await processPublication(deps(), f.pub.id, 1, false)).toMatchObject({ kind: 'failed' });
  });

  it('falha temporária pede retry e depois publica', async () => {
    const f = await fixture({ network: 'facebook' });
    const registry = new ProviderRegistry(false).register(new MockProvider('facebook', { failTimes: 1 }));
    expect(await processPublication(deps(registry), f.pub.id, 1, false)).toMatchObject({ kind: 'retry' });
    expect((await db.publication.findUniqueOrThrow({ where: { id: f.pub.id } })).state).toBe('queued');
    expect(await processPublication(deps(registry), f.pub.id, 2, false)).toMatchObject({ kind: 'done' });
    expect(await db.publishAttempt.count({ where: { publicationId: f.pub.id } })).toBe(2);
  });

  it('na última tentativa a falha temporária vira falha definitiva', async () => {
    const f = await fixture({ network: 'facebook' });
    const registry = new ProviderRegistry(false).register(new MockProvider('facebook', { failTimes: 5 }));
    expect(await processPublication(deps(registry), f.pub.id, 6, true)).toMatchObject({ kind: 'failed' });
  });

  it('token revogado marca a conta para reconectar', async () => {
    const f = await fixture({ network: 'facebook' });
    const registry = new ProviderRegistry(false).register(new MockProvider('facebook', { failTimes: 1, error: () => new AuthError('token expirado') }));
    await processPublication(deps(registry), f.pub.id, 1, false);
    expect((await db.socialAccount.findUniqueOrThrow({ where: { id: f.acc.id } })).status).toBe('needs_reauth');
  });

  it('cota esgotada reagenda para depois do reset', async () => {
    const project = await db.apiProject.create({ data: { network: 'youtube', label: `p-${crypto.randomUUID()}`, dailyQuota: 10 } });
    const f = await fixture({ network: 'youtube', title: 'Título', apiProjectId: project.id });
    class QuotaHungry extends MockProvider {
      override async publish(ctx: Parameters<MockProvider['publish']>[0], v: Parameters<MockProvider['publish']>[1]) {
        await ctx.reserveQuota('thumbnails.set'); // 50 > 10
        return super.publish(ctx, v);
      }
    }
    const registry = new ProviderRegistry(false).register(new QuotaHungry('youtube'));
    const out = await processPublication(deps(registry), f.pub.id, 1, false);
    expect(out.kind).toBe('requeue');
    const pub = await db.publication.findUniqueOrThrow({ where: { id: f.pub.id } });
    expect(pub.state).toBe('queued');
    expect(pub.runAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('reconciler reenfileira vencidos e destrava uploads parados', async () => {
    const f = await fixture();
    const g = await fixture();
    await db.publication.update({ where: { id: g.pub.id }, data: { state: 'uploading' } });
    await db.$executeRaw`UPDATE "Publication" SET "updatedAt" = now() - interval '1 hour' WHERE id = ${g.pub.id}::uuid`;
    const added: string[] = [];
    await reconcile(db, { add: async (_n: string, data: { publicationId: string }) => void added.push(data.publicationId) } as never);
    expect(added).toContain(f.pub.id);
    expect((await db.publication.findUniqueOrThrow({ where: { id: g.pub.id } })).state).toBe('queued');
  });
});
