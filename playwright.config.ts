import { defineConfig } from '@playwright/test';

/**
 * E2E: sobe o painel (next dev) e o worker com DRY_RUN=true e login de desenvolvimento.
 * Requer Postgres, Redis e S3 (SeaweedFS/MinIO) rodando — veja docker-compose.yml.
 * Nunca publica em conta real: o worker usa o MockProvider.
 */
const env = { DRY_RUN: 'true', AUTH_DEV_LOGIN: 'true', PUBLISH_DEFAULT_LEAD_SECONDS: '1' };

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://localhost:3100', trace: 'off' },
  webServer: [
    {
      command: 'pnpm --filter @hub/web exec next dev --port 3100',
      url: 'http://localhost:3100/api/health',
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
      env,
    },
    {
      command: 'pnpm --filter @hub/worker start',
      wait: { stdout: /worker no ar/ },
      timeout: 60_000,
      reuseExistingServer: false,
      env,
    },
  ],
});
