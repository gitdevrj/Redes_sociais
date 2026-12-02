/**
 * Testes de integração com Postgres real (DATABASE_URL_TEST). Pulados se não houver banco.
 * O banco de teste é limpo antes de cada execução.
 */
import { generateKey, parseKeyring } from '@hub/crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrisma, deleteWorkspace, loadCredential, NotMemberError, purgeOldLogs, reserveYoutubeQuota, resolveWorkspace, rotateCredentials, saveCredential, QuotaUnavailableError, audit, type Db } from '../src/index';
import { brandFromYaml, seed } from '../src/seed-lib';

const url = process.env.DATABASE_URL_TEST;
const d = url ? describe : describe.skip;
let db: Db;

d('banco (integração)', () => {
  beforeAll(async () => {
    db = createPrisma(url);
    await db.$executeRawUnsafe(
      'TRUNCATE "User","Workspace","ApiProject","AuditLog" RESTART IDENTITY CASCADE',
    );
  });
  afterAll(async () => db?.$disconnect());

  it('seed é idempotente e importa a marca', async () => {
    const brandYaml = readFileSync(resolve(import.meta.dirname, '../../../services/media/config/brand.yaml'), 'utf8');
    const input = { ownerEmail: 'Dono@Exemplo.com', workspaces: [{ name: 'RJ', slug: 'rj', brandYaml }, { name: 'Empresa', slug: 'empresa' }], telegramChatIds: [111n] };
    await seed(db, input);
    await seed(db, input);
    expect(await db.workspace.count()).toBe(2);
    const brand = await db.brandProfile.findFirstOrThrow({ where: { workspace: { slug: 'rj' } } });
    expect(brand.forbiddenWords).toContain('lucro garantido');
    expect(brand.pillars).toEqual(['Clareza', 'Direção', 'Lucro', 'Segurança']);
    expect((await db.telegramChat.findFirstOrThrow()).chatId).toBe(111n);
  });

  it('isola workspaces por membro e aplica permissões', async () => {
    const owner = await db.user.findUniqueOrThrow({ where: { email: 'dono@exemplo.com' } });
    const stranger = await db.user.create({ data: { email: 'outro@x.com' } });
    await expect(resolveWorkspace(db, owner.id, 'rj', 'workspace.manage')).resolves.toMatchObject({ role: 'owner' });
    await expect(resolveWorkspace(db, stranger.id, 'rj')).rejects.toBeInstanceOf(NotMemberError);
  });

  it('guarda tokens cifrados, lê de volta e rotaciona a chave', async () => {
    const ws = await db.workspace.findUniqueOrThrow({ where: { slug: 'rj' } });
    const acc = await db.socialAccount.create({ data: { workspaceId: ws.id, network: 'youtube', externalId: 'UC1', handle: '@canal' } });
    const k1 = generateKey();
    const ring1 = parseKeyring(`1:${k1}`);
    await saveCredential(db, ring1, acc.id, { accessToken: 'ya29.abc', refreshToken: '1//ref', scopes: ['youtube.upload'] });
    const raw = await db.oAuthCredential.findUniqueOrThrow({ where: { socialAccountId: acc.id } });
    expect(raw.accessTokenEnc).not.toContain('ya29');
    expect((await loadCredential(db, ring1, acc.id))?.refreshToken).toBe('1//ref');

    const ring2 = parseKeyring(`1:${k1},2:${generateKey()}`);
    expect(await rotateCredentials(db, ring2)).toBe(1);
    expect((await db.oAuthCredential.findUniqueOrThrow({ where: { socialAccountId: acc.id } })).keyVersion).toBe(2);
    expect((await loadCredential(db, ring2, acc.id))?.accessToken).toBe('ya29.abc');
  });

  it('reserva cota de forma atômica e barra ao esgotar', async () => {
    const p = await db.apiProject.create({ data: { network: 'youtube', label: 'teste', dailyQuota: 500 } });
    await reserveYoutubeQuota(db, p.id, 'captions.insert'); // 400
    await expect(reserveYoutubeQuota(db, p.id, 'captions.insert')).rejects.toBeInstanceOf(QuotaUnavailableError);
    const r = await reserveYoutubeQuota(db, p.id, 'thumbnails.set'); // 450
    expect(r).toMatchObject({ used: 450, alert: true });
    // uploads têm balde próprio
    await expect(reserveYoutubeQuota(db, p.id, 'videos.insert')).resolves.toMatchObject({ bucket: 'uploads', used: 1 });
  });

  it('reservas concorrentes não estouram o limite', async () => {
    const p = await db.apiProject.create({ data: { network: 'youtube', label: 'concorrencia', dailyQuota: 200 } });
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => reserveYoutubeQuota(db, p.id, 'videos.update')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(4);
  });

  it('retenção apaga logs antigos', async () => {
    await audit(db, { actor: 'worker', action: 'x', entity: 'y' });
    await db.auditLog.updateMany({ data: { at: new Date('2020-01-01') } });
    await audit(db, { actor: 'worker', action: 'novo', entity: 'y' });
    expect((await purgeOldLogs(db, 365)).audit).toBe(1);
    expect(await db.auditLog.count()).toBe(1);
  });

  it('exclusão de workspace (LGPD) remove tudo e devolve as chaves de mídia', async () => {
    const ws = await db.workspace.findUniqueOrThrow({ where: { slug: 'empresa' } });
    await db.mediaAsset.create({ data: { workspaceId: ws.id, storageKey: 'empresa/a.jpg', filename: 'a.jpg', mime: 'image/jpeg', bytes: 10n, sha256: 'x' } });
    expect(await deleteWorkspace(db, ws.id)).toEqual(['empresa/a.jpg']);
    expect(await db.mediaAsset.count({ where: { workspaceId: ws.id } })).toBe(0);
  });
});

describe('brandFromYaml', () => {
  it('monta o tom de voz', () => {
    const b = brandFromYaml('nome: X\ntom_de_voz:\n  descricao: Direto\n  faca: [Gancho]\n  evite: [Jargão]\n');
    expect(b.voice).toBe('Direto\nFaça: Gancho\nEvite: Jargão');
  });
});
