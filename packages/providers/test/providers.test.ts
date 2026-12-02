import { describe, expect, it } from 'vitest';
import {
  AuthError, classifyError, errorFromHttp, MockProvider, ProviderRegistry, ProviderValidationError,
  QuotaExceededError, RetryableError, type PublishContext, type VariantInput,
} from '../src/index';

function ctx(key = 'pub:1:r1'): PublishContext {
  return {
    account: { id: 'a', externalId: 'x', handle: '@x' }, credential: { accessToken: 't', scopes: [] }, dryRun: true,
    log: () => {}, idempotencyKey: key, checkpoint: {}, saveCheckpoint: async () => {}, reportProgress: async () => {},
    reserveQuota: async () => {},
  };
}
const media = [{ id: 'm', mime: 'video/mp4', bytes: 10, open: async () => new ReadableStream(), signedUrl: async () => 'u' }];
const reel: VariantInput = { format: 'reel', caption: 'Olá #financas', media, fields: {} };

describe('MockProvider', () => {
  it('publica e é idempotente pela chave', async () => {
    const p = new MockProvider('instagram');
    const a = await p.publish(ctx(), reel);
    const b = await p.publish(ctx(), reel);
    expect(a.externalId).toBe(b.externalId);
    expect(p.published.size).toBe(1);
    expect(await p.findExisting(ctx(), 'pub:1:r1')).toBe(a.externalId);
  });

  it('recusa variante inválida sem tentar publicar', async () => {
    const p = new MockProvider('youtube');
    await expect(p.publish(ctx(), { format: 'video', caption: 'x', media, fields: {} })).rejects.toBeInstanceOf(ProviderValidationError);
  });

  it('YouTube com data futura fica agendado na própria rede', async () => {
    const p = new MockProvider('youtube');
    const r = await p.publish(ctx(), { format: 'video', title: 'Fluxo de caixa', caption: 'd', media, fields: {}, scheduledAt: new Date(Date.now() + 86_400_000) });
    expect(r.state).toBe('scheduled_remote');
  });

  it('simula falhas transitórias', async () => {
    const p = new MockProvider('facebook', { failTimes: 1 });
    await expect(p.publish(ctx(), { ...reel, format: 'post' })).rejects.toBeInstanceOf(RetryableError);
    await expect(p.publish(ctx(), { ...reel, format: 'post' })).resolves.toMatchObject({ state: 'published' });
  });
});

describe('erros tipados', () => {
  it('classifica por tipo', () => {
    expect(classifyError(new RetryableError('x'))).toBe('retryable');
    expect(classifyError(new AuthError('x'))).toBe('auth');
    expect(classifyError(new QuotaExceededError('x', new Date()))).toBe('quota');
    expect(classifyError(new Error('x'))).toBe('unknown');
  });
  it('mapeia HTTP', () => {
    expect(errorFromHttp(401, 'x')).toBeInstanceOf(AuthError);
    expect(errorFromHttp(503, 'x')).toBeInstanceOf(RetryableError);
    expect(errorFromHttp(429, 'x')).toBeInstanceOf(RetryableError);
    expect(errorFromHttp(400, 'x')).toBeInstanceOf(ProviderValidationError);
  });
});

describe('registry', () => {
  it('em DRY_RUN sempre devolve mock', () => {
    expect(new ProviderRegistry(true).get('youtube')).toBeInstanceOf(MockProvider);
  });
  it('fora de DRY_RUN exige provider real registrado', () => {
    expect(() => new ProviderRegistry(false).get('tiktok')).toThrow(/não implementada/);
  });
});
