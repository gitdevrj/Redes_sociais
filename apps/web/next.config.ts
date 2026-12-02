import { config } from 'dotenv';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// O .env fica na raiz do monorepo (compartilhado com o worker e o Prisma).
config({ path: resolve(import.meta.dirname, '../../.env'), quiet: true });

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: resolve(import.meta.dirname, '../..'),
  transpilePackages: ['@hub/config', '@hub/core', '@hub/crypto', '@hub/db', '@hub/queue', '@hub/storage', '@hub/providers'],
  serverExternalPackages: ['pg', 'bullmq', 'ioredis', 'pino'],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
