/**
 * Seed: cria o usuário dono, os workspaces iniciais e importa a marca do AutoPost
 * (services/media/config/brand.yaml e mentions.yaml).
 *   SEED_OWNER_EMAIL=voce@exemplo.com pnpm db:seed
 */
import { config } from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPrisma } from '../src/client';
import { seed } from '../src/seed-lib';

config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });

const root = resolve(import.meta.dirname, '../../..');
const read = (p: string) => (existsSync(resolve(root, p)) ? readFileSync(resolve(root, p), 'utf8') : undefined);

const ownerEmail = process.env.SEED_OWNER_EMAIL ?? process.env.AUTH_ALLOWED_EMAILS?.split(/[,;]/)[0]?.trim();
if (!ownerEmail) {
  console.error('Defina SEED_OWNER_EMAIL (ou AUTH_ALLOWED_EMAILS) antes de rodar o seed.');
  process.exit(1);
}
const companyName = process.env.SEED_COMPANY_NAME ?? 'Empresa';
const chatIds = (process.env.TELEGRAM_ALLOWED_USER_IDS ?? '').split(/[,;]/).map((s) => s.trim()).filter(Boolean).map(BigInt);

const db = createPrisma();
const result = await seed(db, {
  ownerEmail,
  telegramChatIds: chatIds,
  workspaces: [
    { name: 'Roberto Junior', slug: 'roberto-junior', brandYaml: read('services/media/config/brand.yaml'), mentionsYaml: read('services/media/config/mentions.yaml') },
    { name: companyName, slug: 'empresa' },
  ],
});
console.log('Seed concluído:', result);
await db.$disconnect();
