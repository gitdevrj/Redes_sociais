import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

export type Db = PrismaClient;

const globalForPrisma = globalThis as unknown as { __hubPrisma?: PrismaClient };

export function createPrisma(connectionString = process.env.DATABASE_URL): PrismaClient {
  if (!connectionString) throw new Error('DATABASE_URL não definida');
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/** Instância única por processo (evita esgotar conexões no hot reload do Next). */
export function prisma(): PrismaClient {
  globalForPrisma.__hubPrisma ??= createPrisma();
  return globalForPrisma.__hubPrisma;
}
