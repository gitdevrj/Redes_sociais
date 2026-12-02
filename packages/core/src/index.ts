export * from './networks';
export * from './status';
export * from './roles';
export * from './validate';
export * from './quota';
export * from './timezone';

/** Chave de idempotência de uma publicação: estável entre retries do mesmo job. */
export function idempotencyKey(publicationId: string, revision: number): string {
  return `pub:${publicationId}:r${revision}`;
}
