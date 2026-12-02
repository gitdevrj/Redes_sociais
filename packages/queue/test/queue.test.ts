import { describe, expect, it, vi } from 'vitest';
import { enqueuePublish, maintenanceJobSchema, publishJobId, redisConnection } from '../src/index';

describe('fila', () => {
  it('jobId determinístico por revisão', () => {
    expect(publishJobId('a', 1)).toBe('pub-a-r1');
    expect(publishJobId('a', 2)).not.toBe(publishJobId('a', 1));
  });

  it('calcula o delay até o horário agendado', async () => {
    const add = vi.fn();
    const now = new Date('2026-12-10T12:00:00Z');
    await enqueuePublish({ add } as never, { publicationId: '7d4f6c1e-0b8a-4a77-9a32-2c1e1f1a0b11', revision: 1, runAt: new Date('2026-12-10T12:05:00Z') }, now);
    expect(add.mock.calls[0]![2]).toMatchObject({ delay: 300_000, jobId: 'pub-7d4f6c1e-0b8a-4a77-9a32-2c1e1f1a0b11-r1', attempts: 6 });
  });

  it('horário no passado publica já', async () => {
    const add = vi.fn();
    await enqueuePublish({ add } as never, { publicationId: '7d4f6c1e-0b8a-4a77-9a32-2c1e1f1a0b11', revision: 1, runAt: new Date(0) });
    expect(add.mock.calls[0]![2].delay).toBe(0);
  });

  it('recusa payload inválido', async () => {
    await expect(enqueuePublish({ add: vi.fn() } as never, { publicationId: 'nao-uuid', revision: 1, runAt: new Date() })).rejects.toThrow();
    expect(maintenanceJobSchema.safeParse({ kind: 'purge-logs', days: 0 }).success).toBe(false);
  });

  it('lê a URL do Redis', () => {
    expect(redisConnection('rediss://:s%40nha@cache:6380/2')).toMatchObject({ host: 'cache', port: 6380, password: 's@nha', db: 2, tls: {} });
  });
});
