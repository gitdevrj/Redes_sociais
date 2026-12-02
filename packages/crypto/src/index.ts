import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Criptografia de tokens OAuth em repouso: AES-256-GCM com versão de chave.
 *
 * Formato do texto cifrado (string): `v<versão>.<iv b64url>.<tag b64url>.<dados b64url>`.
 * As chaves vêm de TOKEN_ENC_KEYS = "1:<base64 32 bytes>,2:<base64 32 bytes>".
 * A MAIOR versão é usada para cifrar; todas as listadas servem para decifrar (rotação).
 */
export type Keyring = { current: number; keys: Map<number, Buffer> };

export class CryptoError extends Error {}

export function parseKeyring(spec: string): Keyring {
  const keys = new Map<number, Buffer>();
  for (const part of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const idx = part.indexOf(':');
    if (idx < 1) throw new CryptoError('TOKEN_ENC_KEYS mal formatado (use "1:<base64>")');
    const version = Number(part.slice(0, idx));
    const key = Buffer.from(part.slice(idx + 1), 'base64');
    if (!Number.isInteger(version) || version < 1) throw new CryptoError('versão de chave inválida');
    if (key.length !== 32) throw new CryptoError(`chave v${version} precisa ter 32 bytes (tem ${key.length})`);
    keys.set(version, key);
  }
  if (keys.size === 0) throw new CryptoError('nenhuma chave em TOKEN_ENC_KEYS');
  return { current: Math.max(...keys.keys()), keys };
}

export function generateKey(): string {
  return randomBytes(32).toString('base64');
}

export function encrypt(ring: Keyring, plaintext: string, aad = ''): string {
  const key = ring.keys.get(ring.current)!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v' + ring.current, iv.toString('base64url'), tag.toString('base64url'), data.toString('base64url')].join('.');
}

/**
 * `aad` (dados associados) amarra o texto cifrado ao registro dono dele (ex.: id da conta social),
 * impedindo que um token cifrado seja copiado para outra linha do banco e usado lá.
 */
export function decrypt(ring: Keyring, payload: string, aad = ''): string {
  const parts = payload.split('.');
  if (parts.length !== 4 || !parts[0]!.startsWith('v')) throw new CryptoError('texto cifrado mal formatado');
  const version = Number(parts[0]!.slice(1));
  const key = ring.keys.get(version);
  if (!key) throw new CryptoError(`chave v${version} não disponível`);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1]!, 'base64url'));
    if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(Buffer.from(parts[2]!, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3]!, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    throw new CryptoError('falha ao decifrar (chave, dados ou AAD não conferem)');
  }
}

export function keyVersionOf(payload: string): number {
  return Number(payload.split('.')[0]?.slice(1));
}

/** Recifra com a chave atual se o texto foi cifrado por uma versão antiga. */
export function rotate(ring: Keyring, payload: string, aad = ''): string {
  return keyVersionOf(payload) === ring.current ? payload : encrypt(ring, decrypt(ring, payload, aad), aad);
}

/** Comparação de segredos em tempo constante (tokens de serviço). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
