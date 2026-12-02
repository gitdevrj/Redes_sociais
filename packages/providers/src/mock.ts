import { NETWORK_LIMITS, validateVariant, type Network } from '@hub/core';
import { ProviderValidationError, RetryableError } from './errors';
import type { Credential, PublishContext, PublishResult, SocialProvider, VariantInput } from './types';

type MockBehaviour = { failTimes?: number; error?: () => Error };

/**
 * Provider falso para testes, E2E e DRY_RUN. NUNCA chama rede externa.
 * Guarda os posts "publicados" em memória e respeita idempotência.
 */
export class MockProvider implements SocialProvider {
  readonly capabilities;
  readonly published = new Map<string, { key: string; variant: VariantInput }>();
  private calls = 0;

  constructor(readonly network: Network, private behaviour: MockBehaviour = {}) {
    const lim = NETWORK_LIMITS[network];
    this.capabilities = { formats: lim.formats, nativeScheduling: lim.nativeScheduling, comments: true, metrics: ['views', 'likes', 'comments'] as const };
  }

  getAuthUrl(p: { state: string; redirectUri: string }): string {
    return `https://mock.invalid/${this.network}/oauth?state=${encodeURIComponent(p.state)}&redirect_uri=${encodeURIComponent(p.redirectUri)}`;
  }

  async connect() {
    return [{
      externalId: `mock-${this.network}-1`, handle: `@mock_${this.network}`, displayName: `Conta de teste (${this.network})`,
      credential: { accessToken: 'mock-access', refreshToken: 'mock-refresh', expiresAt: new Date(Date.now() + 3600_000), scopes: ['mock'] },
    }];
  }

  async refreshToken(c: Credential): Promise<Credential> {
    return { ...c, accessToken: `mock-access-${Date.now()}`, expiresAt: new Date(Date.now() + 3600_000) };
  }

  async revoke(): Promise<void> {}

  validate(v: VariantInput) {
    return validateVariant({ network: this.network, format: v.format, caption: v.caption, title: v.title, mediaCount: v.media.length });
  }

  async publish(ctx: PublishContext, v: VariantInput): Promise<PublishResult> {
    const errors = this.validate(v).filter((i) => i.severity === 'error');
    if (errors.length) throw new ProviderValidationError(errors.map((e) => e.message).join('; '));
    const existing = [...this.published.entries()].find(([, p]) => p.key === ctx.idempotencyKey);
    if (existing) return { externalId: existing[0], state: 'published', dryRun: true };

    this.calls += 1;
    if (this.behaviour.failTimes && this.calls <= this.behaviour.failTimes) {
      throw this.behaviour.error?.() ?? new RetryableError('falha simulada');
    }
    const externalId = `mock-${this.network}-${this.published.size + 1}`;
    this.published.set(externalId, { key: ctx.idempotencyKey, variant: v });
    const remote = this.capabilities.nativeScheduling && v.scheduledAt && v.scheduledAt > new Date();
    return { externalId, url: `https://mock.invalid/${this.network}/${externalId}`, state: remote ? 'scheduled_remote' : 'published', dryRun: true };
  }

  async getPublicationStatus(_ctx: unknown, externalId: string) {
    return { state: this.published.has(externalId) ? ('published' as const) : ('not_found' as const) };
  }

  async findExisting(ctx: { }, idempotencyKey: string) {
    void ctx;
    return [...this.published.entries()].find(([, p]) => p.key === idempotencyKey)?.[0] ?? null;
  }

  async getMetrics(_ctx: unknown, q: { externalIds: string[]; from: Date }) {
    const day = q.from.toISOString().slice(0, 10);
    return q.externalIds.map((externalId) => ({ externalId, day, metrics: { views: 100, likes: 10, comments: 2 } }));
  }

  async listComments() {
    return { items: [] };
  }

  async reply(_ctx: unknown, commentExternalId: string) {
    return { externalId: `reply-${commentExternalId}` };
  }
}
