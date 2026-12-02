/**
 * Erros tipados: o worker decide o que fazer pelo TIPO do erro, nunca por texto.
 * - RetryableError     → retry com backoff (5xx, rate limit, timeout)
 * - AuthError          → conta vira needs_reauth; sem retry
 * - QuotaExceededError → reagenda para depois do reset da cota
 * - ProviderValidationError → sem retry; notifica o usuário
 */
export class ProviderError extends Error {
  constructor(message: string, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = new.target.name;
  }
}
export class RetryableError extends ProviderError {
  constructor(message: string, readonly retryAfterMs?: number, details?: Record<string, unknown>) {
    super(message, details);
  }
}
export class AuthError extends ProviderError {}
export class QuotaExceededError extends ProviderError {
  constructor(message: string, readonly retryAt: Date, details?: Record<string, unknown>) {
    super(message, details);
  }
}
export class ProviderValidationError extends ProviderError {}

export type ErrorKind = 'retryable' | 'auth' | 'quota' | 'validation' | 'unknown';

export function classifyError(e: unknown): ErrorKind {
  if (e instanceof RetryableError) return 'retryable';
  if (e instanceof AuthError) return 'auth';
  if (e instanceof QuotaExceededError) return 'quota';
  if (e instanceof ProviderValidationError) return 'validation';
  return 'unknown';
}

/** Mapeia status HTTP genérico para o tipo de erro (cada provider pode refinar). */
export function errorFromHttp(status: number, message: string, retryAfterMs?: number): ProviderError {
  if (status === 401) return new AuthError(message);
  if (status === 429 || status >= 500) return new RetryableError(message, retryAfterMs);
  if (status === 400 || status === 422) return new ProviderValidationError(message);
  if (status === 403) return new AuthError(message);
  return new ProviderError(message);
}
