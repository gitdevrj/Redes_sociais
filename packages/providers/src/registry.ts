import type { Network } from '@hub/core';
import { MockProvider } from './mock';
import type { SocialProvider } from './types';

/**
 * Registro de providers. Em DRY_RUN (padrão) toda rede usa o MockProvider:
 * nada é publicado em conta real até você desligar DRY_RUN explicitamente.
 */
export class ProviderRegistry {
  private real = new Map<Network, SocialProvider>();
  private mocks = new Map<Network, SocialProvider>();

  constructor(private dryRun: boolean) {}

  register(p: SocialProvider): this {
    this.real.set(p.network, p);
    return this;
  }

  get(network: Network): SocialProvider {
    if (this.dryRun) {
      let m = this.mocks.get(network);
      if (!m) this.mocks.set(network, (m = new MockProvider(network)));
      return m;
    }
    const p = this.real.get(network);
    if (!p) throw new Error(`Rede "${network}" ainda não implementada`);
    return p;
  }

  isDryRun(): boolean {
    return this.dryRun;
  }
}
