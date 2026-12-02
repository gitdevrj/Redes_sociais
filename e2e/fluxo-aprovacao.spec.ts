import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Fluxo do MVP em modo simulação:
 * conteúdo chega pela API interna (como o Telegram faz) → login → conecta conta de teste →
 * aprova → worker publica (MockProvider) → painel mostra "publicado".
 */
const token = process.env.INTERNAL_API_TOKEN!;
const email = (process.env.AUTH_ALLOWED_EMAILS ?? 'dev@example.com').split(/[,;]/)[0]!.trim();
const auth = { authorization: `Bearer ${token}` };

test('Telegram → aprovação → publicação simulada', async ({ page, request }) => {
  const title = `E2E fluxo de caixa ${Date.now()}`;
  const jpg = readFileSync(resolve(import.meta.dirname, '../services/media/examples/dashboard_margem.jpg'));

  // 1) o serviço de mídia pede URL assinada e sobe a imagem
  const up = await request.post('/api/internal/uploads', { headers: auth, data: { workspaceSlug: 'roberto-junior', files: [{ filename: 'margem.jpg', mime: 'image/jpeg', bytes: jpg.length }] } });
  expect(up.status()).toBe(200);
  const { workspaceId, uploads } = await up.json();
  const put = await fetch(uploads[0].url, { method: 'PUT', body: jpg, headers: { 'content-type': 'image/jpeg' } });
  expect(put.status).toBe(200);

  // 2) entrega o conteúdo pronto
  const sha = (await import('node:crypto')).createHash('sha256').update(jpg).update(String(Date.now())).digest('hex');
  const ing = await request.post('/api/internal/ingest', {
    headers: auth,
    data: {
      workspaceId, sourceRef: `e2e:${Date.now()}`, title, briefing: 'teste e2e',
      media: [{ storageKey: uploads[0].key, filename: 'margem.jpg', mime: 'image/jpeg', bytes: jpg.length, sha256: sha }],
      variants: [{ network: 'instagram', format: 'post', caption: 'Sua margem está mentindo? #financas' }],
    },
  });
  expect(ing.status()).toBe(201);

  // 3) login de desenvolvimento
  await page.goto('/login');
  await page.getByLabel('E-mail (login de desenvolvimento)').fill(email);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Conteúdos' })).toBeVisible();
  await page.goto('/w/roberto-junior');
  await expect(page.getByText('Modo simulação (DRY_RUN)')).toBeVisible();

  // 4) conecta a conta de teste do Instagram
  await page.getByRole('link', { name: 'Integrações' }).click();
  await page.getByRole('button', { name: '+ Instagram (teste)' }).click();
  await expect(page.getByText('Instagram · @teste_instagram')).toBeVisible();

  // 5) aprova o conteúdo
  await page.getByRole('link', { name: 'Conteúdos' }).click();
  const card = page.locator('li', { hasText: title });
  await expect(card.getByText('Em aprovação')).toBeVisible();
  await card.getByRole('button', { name: 'Aprovar e agendar' }).click();

  // 6) o worker publica (simulado) e o painel reflete
  await expect(async () => {
    await page.reload();
    await expect(page.locator('li', { hasText: title }).getByText('Publicado', { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 45_000 });
});

test('API interna recusa token errado', async ({ request }) => {
  const r = await request.post('/api/internal/ingest', { headers: { authorization: 'Bearer errado' }, data: {} });
  expect(r.status()).toBe(401);
});

test('páginas exigem login', async ({ page }) => {
  await page.goto('/w/roberto-junior');
  await expect(page).toHaveURL(/\/login/);
});
