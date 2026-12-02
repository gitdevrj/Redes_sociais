import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => ['1', 'true', 'yes', 'sim', 'on'].includes((v ?? '').trim().toLowerCase()));

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(/[,;]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

/** Variáveis comuns a web e worker. Segredos SÓ via ambiente, nunca no banco. */
export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  /** Chaves AES-256-GCM em base64 (32 bytes). Formato: "1:base64,2:base64". A maior versão cifra. */
  TOKEN_ENC_KEYS: z.string().min(1),
  /** Token compartilhado com o serviço de mídia (Python) para a API interna. */
  INTERNAL_API_TOKEN: z.string().min(32),
  DRY_RUN: bool.default(true),
  DEFAULT_TIMEZONE: z.string().default('America/Sao_Paulo'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().default('social-hub-media'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default('claude-sonnet-5-5'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  AUTH_ALLOWED_EMAILS: csv,
  AUTH_DEV_LOGIN: bool.default(false),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class EnvError extends Error {}

export function parseEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const r = serverEnvSchema.safeParse(source);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new EnvError(`Variáveis de ambiente inválidas: ${issues}`);
  }
  if (r.data.NODE_ENV === 'production' && r.data.AUTH_DEV_LOGIN) {
    throw new EnvError('AUTH_DEV_LOGIN não pode ficar ligado em produção');
  }
  return r.data;
}

let cached: ServerEnv | undefined;
export function env(): ServerEnv {
  cached ??= parseEnv();
  return cached;
}
