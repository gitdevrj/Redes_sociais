import {
  CreateBucketCommand, DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';

/**
 * Armazenamento S3-compatível: Cloudflare R2 em produção, MinIO no desenvolvimento.
 * Uploads do navegador vão DIRETO ao bucket por URL assinada (o servidor não trafega o vídeo).
 */
export type StorageConfig = { endpoint?: string; region: string; bucket: string; accessKeyId?: string; secretAccessKey?: string };

export interface Storage {
  readonly bucket: string;
  presignPut(key: string, mime: string, ttlSeconds?: number): Promise<string>;
  presignGet(key: string, ttlSeconds?: number): Promise<string>;
  put(key: string, body: Uint8Array | string, mime: string): Promise<void>;
  open(key: string): Promise<ReadableStream<Uint8Array>>;
  deleteMany(keys: string[]): Promise<number>;
}

const SAFE = /[^a-zA-Z0-9._-]+/g;

/** Chave de objeto: <workspace>/<aaaa>/<mm>/<uuid>-<nome-limpo>. Nunca usa o nome cru do usuário. */
export function objectKey(workspaceId: string, filename: string, now = new Date()): string {
  const clean = filename.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(SAFE, '-').replace(/^[-.]+|-+$/g, '').slice(-80) || 'arquivo';
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${workspaceId}/${y}/${m}/${randomUUID()}-${clean}`;
}

export function assertKeyInWorkspace(key: string, workspaceId: string): void {
  if (!key.startsWith(`${workspaceId}/`) || key.includes('..')) throw new Error('chave de mídia fora do workspace');
}

export class S3Storage implements Storage {
  readonly bucket: string;
  private client: S3Client;

  constructor(cfg: StorageConfig) {
    this.bucket = cfg.bucket;
    this.client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: Boolean(cfg.endpoint), // R2/SeaweedFS/MinIO
      // Sem checksum automático: URLs assinadas precisam funcionar com PUT simples (navegador, Python).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: cfg.accessKeyId && cfg.secretAccessKey ? { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } : undefined,
    });
  }

  static fromEnv(env: Record<string, string | undefined> = process.env): S3Storage {
    return new S3Storage({
      endpoint: env.S3_ENDPOINT || undefined,
      region: env.S3_REGION ?? 'auto',
      bucket: env.S3_BUCKET ?? 'social-hub-media',
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
  }

  presignPut(key: string, mime: string, ttlSeconds = 3600) {
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: mime }), { expiresIn: ttlSeconds });
  }

  presignGet(key: string, ttlSeconds = 3600) {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: ttlSeconds });
  }

  async put(key: string, body: Uint8Array | string, mime: string) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: mime }));
  }

  async open(key: string) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!r.Body) throw new Error(`objeto vazio: ${key}`);
    return r.Body.transformToWebStream() as ReadableStream<Uint8Array>;
  }

  async deleteMany(keys: string[]) {
    let n = 0;
    for (let i = 0; i < keys.length; i += 1000) {
      const chunk = keys.slice(i, i + 1000);
      await this.client.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: chunk.map((Key) => ({ Key })) } }));
      n += chunk.length;
    }
    return n;
  }
}

/** Armazenamento em memória para testes. */
export class MemoryStorage implements Storage {
  readonly bucket = 'memory';
  readonly objects = new Map<string, { body: Uint8Array; mime: string }>();
  async presignPut(key: string) { return `memory://put/${key}`; }
  async presignGet(key: string) { return `memory://get/${key}`; }
  async put(key: string, body: Uint8Array | string, mime: string) {
    this.objects.set(key, { body: typeof body === 'string' ? new TextEncoder().encode(body) : body, mime });
  }
  async open(key: string) {
    const o = this.objects.get(key);
    if (!o) throw new Error(`objeto não existe: ${key}`);
    return new Blob([new Uint8Array(o.body)]).stream();
  }
  async deleteMany(keys: string[]) {
    return keys.filter((k) => this.objects.delete(k)).length;
  }
}
