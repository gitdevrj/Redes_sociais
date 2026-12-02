import { describe, expect, it } from 'vitest';
import { EnvError, parseEnv } from '../src/index';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  TOKEN_ENC_KEYS: '1:AAAA',
  INTERNAL_API_TOKEN: 'x'.repeat(32),
};

describe('parseEnv', () => {
  it('aplica padrões seguros', () => {
    const e = parseEnv(base);
    expect(e.DRY_RUN).toBe(true);
    expect(e.AUTH_DEV_LOGIN).toBe(false);
    expect(e.DEFAULT_TIMEZONE).toBe('America/Sao_Paulo');
    expect(e.AUTH_ALLOWED_EMAILS).toEqual([]);
  });

  it('normaliza a lista de e-mails', () => {
    const e = parseEnv({ ...base, AUTH_ALLOWED_EMAILS: ' Eu@Exemplo.com; outro@x.com ' });
    expect(e.AUTH_ALLOWED_EMAILS).toEqual(['eu@exemplo.com', 'outro@x.com']);
  });

  it('recusa login de desenvolvimento em produção', () => {
    expect(() => parseEnv({ ...base, NODE_ENV: 'production', AUTH_DEV_LOGIN: 'true' })).toThrow(EnvError);
  });

  it('recusa token interno curto', () => {
    expect(() => parseEnv({ ...base, INTERNAL_API_TOKEN: 'curto' })).toThrow(/INTERNAL_API_TOKEN/);
  });
});
