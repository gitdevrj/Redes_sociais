import { describe, expect, it } from 'vitest';
import { CryptoError, decrypt, encrypt, generateKey, keyVersionOf, parseKeyring, rotate, safeEqual } from '../src/index';

const k1 = generateKey();
const k2 = generateKey();

describe('crypto de tokens', () => {
  it('cifra e decifra com AAD', () => {
    const ring = parseKeyring(`1:${k1}`);
    const c = encrypt(ring, 'ya29.token-secreto', 'acc_1');
    expect(c).not.toContain('token-secreto');
    expect(decrypt(ring, c, 'acc_1')).toBe('ya29.token-secreto');
  });

  it('IV aleatório: mesmo texto gera cifras diferentes', () => {
    const ring = parseKeyring(`1:${k1}`);
    expect(encrypt(ring, 'x')).not.toBe(encrypt(ring, 'x'));
  });

  it('recusa AAD diferente (token copiado para outra conta)', () => {
    const ring = parseKeyring(`1:${k1}`);
    const c = encrypt(ring, 'segredo', 'acc_1');
    expect(() => decrypt(ring, c, 'acc_2')).toThrow(CryptoError);
  });

  it('recusa texto adulterado', () => {
    const ring = parseKeyring(`1:${k1}`);
    const c = encrypt(ring, 'segredo');
    const parts = c.split('.');
    parts[3] = Buffer.from('outro').toString('base64url');
    expect(() => decrypt(ring, parts.join('.'))).toThrow(CryptoError);
  });

  it('rotaciona: cifra com a maior versão e ainda lê a antiga', () => {
    const old = encrypt(parseKeyring(`1:${k1}`), 'segredo', 'a');
    const ring = parseKeyring(`1:${k1},2:${k2}`);
    expect(ring.current).toBe(2);
    expect(decrypt(ring, old, 'a')).toBe('segredo');
    const rotated = rotate(ring, old, 'a');
    expect(keyVersionOf(rotated)).toBe(2);
    expect(decrypt(ring, rotated, 'a')).toBe('segredo');
  });

  it('valida o tamanho da chave', () => {
    expect(() => parseKeyring('1:AAAA')).toThrow(/32 bytes/);
    expect(() => parseKeyring('')).toThrow(CryptoError);
  });

  it('compara segredos em tempo constante', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
