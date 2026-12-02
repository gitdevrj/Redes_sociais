/**
 * Rate limit em memória (janela deslizante simples). Suficiente para 1 instância na VPS.
 * Se o web escalar para várias instâncias, trocar por implementação em Redis com a mesma interface.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: number, private windowMs: number) {}

  check(key: string, now = Date.now()): { ok: boolean; retryAfterS: number } {
    const arr = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (arr.length >= this.limit) {
      this.hits.set(key, arr);
      return { ok: false, retryAfterS: Math.ceil((arr[0]! + this.windowMs - now) / 1000) };
    }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 10_000) this.hits.clear(); // evita crescer sem limite
    return { ok: true, retryAfterS: 0 };
  }
}
