import { describe, expect, it } from 'vitest';
import { assertKeyInWorkspace, MemoryStorage, objectKey, S3Storage } from '../src/index';

describe('storage', () => {
  it('gera chaves seguras dentro do workspace', () => {
    const k = objectKey('ws1', '../../Vídeo final (1).MP4', new Date('2026-12-02T00:00:00Z'));
    expect(k).toMatch(/^ws1\/2026\/12\/[0-9a-f-]{36}-Video-final-1-.MP4$/);
    expect(() => assertKeyInWorkspace(k, 'ws1')).not.toThrow();
    expect(() => assertKeyInWorkspace(k, 'ws2')).toThrow();
    expect(() => assertKeyInWorkspace('ws1/../ws2/x', 'ws1')).toThrow();
  });

  it('memória: grava, lê e apaga', async () => {
    const s = new MemoryStorage();
    await s.put('a', 'olá', 'text/plain');
    expect(await new Response(await s.open('a')).text()).toBe('olá');
    expect(await s.deleteMany(['a', 'b'])).toBe(1);
  });

  it('assina URLs sem chamar a rede', async () => {
    const s = new S3Storage({ endpoint: 'http://localhost:9000', region: 'us-east-1', bucket: 'b', accessKeyId: 'k', secretAccessKey: 's' });
    const url = await s.presignPut('ws/a.mp4', 'video/mp4', 60);
    expect(url).toContain('http://localhost:9000/b/ws/a.mp4');
    expect(url).toContain('X-Amz-Signature=');
  });
});
