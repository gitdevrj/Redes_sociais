import { NETWORK_LIMITS } from '@hub/core';
import type { Keyring } from '@hub/crypto';
import { audit, loadCredential, QuotaUnavailableError, reserveYoutubeQuota, type Db } from '@hub/db';
import {
  AuthError, classifyError, ProviderValidationError, QuotaExceededError, type MediaRef, type ProviderRegistry,
  type PublishContext, type VariantInput,
} from '@hub/providers';
import type { YoutubeOperation } from '@hub/core';
import type { Storage } from '@hub/storage';
import { escapeHtml, type Notifier } from './notify';

export type PublishDeps = {
  db: Db;
  registry: ProviderRegistry;
  storage: Storage;
  keyring: Keyring;
  notifier: Notifier;
  log: (msg: string, data?: Record<string, unknown>) => void;
  now?: () => Date;
};

export type PublishOutcome =
  | { kind: 'done'; state: 'published' | 'scheduled_remote' | 'processing'; externalId: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'requeue'; at: Date; reason: string }
  | { kind: 'retry'; error: string }
  | { kind: 'failed'; error: string };

const FINAL = new Set(['published', 'scheduled_remote', 'cancelled']);

/**
 * Executa UMA tentativa de publicação. Puro em relação à fila: quem chama decide o que fazer com
 * o resultado (retry/requeue). Toda tentativa é registrada em PublishAttempt.
 */
export async function processPublication(deps: PublishDeps, publicationId: string, attempt: number, isLastAttempt: boolean): Promise<PublishOutcome> {
  const { db, registry, log } = deps;
  const now = deps.now?.() ?? new Date();
  const pub = await db.publication.findUnique({
    where: { id: publicationId },
    include: {
      variant: {
        include: {
          account: { include: { workspace: { select: { id: true, name: true } } } },
          content: { include: { media: { include: { asset: true }, orderBy: { position: 'asc' } } } },
        },
      },
    },
  });
  if (!pub) return { kind: 'skipped', reason: 'publicação não existe' };
  if (FINAL.has(pub.state)) return { kind: 'skipped', reason: `já está em ${pub.state}` };
  if (pub.runAt.getTime() > now.getTime() + 60_000) return { kind: 'requeue', at: pub.runAt, reason: 'ainda não chegou a hora' };

  const variant = pub.variant;
  const account = variant.account;
  if (!account) {
    await fail(deps, pub.id, attempt, 'validation', 'Variante sem conta conectada', variant.contentId);
    return { kind: 'failed', error: 'Variante sem conta conectada' };
  }
  if (account.status !== 'active') {
    const msg = `Conta ${account.handle} precisa ser reconectada`;
    await fail(deps, pub.id, attempt, 'auth', msg, variant.contentId);
    return { kind: 'failed', error: msg };
  }

  const provider = registry.get(variant.network);
  const dryRun = registry.isDryRun();
  const credential = (await loadCredential(db, deps.keyring, account.id)) ?? (dryRun ? { accessToken: 'dry-run', scopes: [] } : null);
  if (!credential) {
    await fail(deps, pub.id, attempt, 'auth', 'Conta sem credencial', variant.contentId);
    return { kind: 'failed', error: 'Conta sem credencial' };
  }

  const media: MediaRef[] = variant.content.media.map(({ asset }) => ({
    id: asset.id,
    mime: asset.mime,
    bytes: Number(asset.bytes),
    open: () => deps.storage.open(asset.storageKey),
    signedUrl: (ttl?: number) => deps.storage.presignGet(asset.storageKey, ttl ?? 3600),
  }));
  const input: VariantInput = {
    format: variant.format,
    caption: variant.caption,
    title: variant.title || undefined,
    media,
    fields: (variant.networkFields ?? {}) as Record<string, unknown>,
    scheduledAt: variant.scheduledAt ?? undefined,
  };

  const started = Date.now();
  await db.publication.update({ where: { id: pub.id }, data: { state: 'uploading', dryRun } });

  const ctx: PublishContext = {
    account: { id: account.id, externalId: account.externalId, handle: account.handle },
    credential,
    dryRun,
    log: (m, d) => log(m, { publicationId: pub.id, ...d }),
    idempotencyKey: pub.idempotencyKey,
    checkpoint: { resumeUri: pub.resumeUri ?? undefined, uploadedBytes: Number(pub.uploadedBytes), containerId: pub.containerId ?? undefined },
    saveCheckpoint: async (c) => {
      await db.publication.update({
        where: { id: pub.id },
        data: { resumeUri: c.resumeUri, uploadedBytes: c.uploadedBytes !== undefined ? BigInt(c.uploadedBytes) : undefined, containerId: c.containerId },
      });
    },
    reportProgress: async ({ uploadedBytes }) => {
      await db.publication.update({ where: { id: pub.id }, data: { uploadedBytes: BigInt(uploadedBytes) } });
    },
    reserveQuota: async (op) => {
      if (variant.network !== 'youtube' || !account.apiProjectId) return;
      try {
        const r = await reserveYoutubeQuota(db, account.apiProjectId, op as YoutubeOperation, now);
        if (r.alert) log('cota do YouTube acima de 80%', { bucket: r.bucket, used: r.used, limit: r.limit });
      } catch (e) {
        if (e instanceof QuotaUnavailableError) throw new QuotaExceededError(e.message, e.retryAt);
        throw e;
      }
    },
  };

  try {
    const existing = provider.findExisting ? await provider.findExisting(ctx, pub.idempotencyKey) : null;
    const result = existing ? { externalId: existing, state: 'published' as const, url: undefined } : await provider.publish(ctx, input);
    await db.$transaction(async (tx) => {
      await tx.publishAttempt.create({ data: { publicationId: pub.id, attempt, ok: true, durationMs: Date.now() - started } });
      await tx.publication.update({
        where: { id: pub.id },
        data: {
          state: result.state, externalId: result.externalId, url: result.url ?? null, lastError: null,
          publishedAt: result.state === 'published' ? now : null,
        },
      });
      const pending = await tx.contentVariant.count({
        where: { contentId: variant.contentId, publication: { state: { notIn: ['published', 'scheduled_remote'] } } },
      });
      if (pending === 0) {
        await tx.contentItem.update({ where: { id: variant.contentId }, data: { status: result.state === 'published' ? 'published' : 'scheduled' } });
      }
      await audit(tx, {
        workspaceId: account.workspaceId, actor: 'worker', action: 'publication.success', entity: 'Publication', entityId: pub.id,
        diff: { network: variant.network, externalId: result.externalId, dryRun },
      });
    });
    log('publicado', { publicationId: pub.id, network: variant.network, externalId: result.externalId, dryRun });
    return { kind: 'done', state: result.state, externalId: result.externalId };
  } catch (e) {
    const kind = classifyError(e);
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof QuotaExceededError) {
      await db.$transaction([
        db.publishAttempt.create({ data: { publicationId: pub.id, attempt, ok: false, errorKind: kind, error: message, durationMs: Date.now() - started } }),
        db.publication.update({ where: { id: pub.id }, data: { state: 'queued', runAt: e.retryAt, lastError: message } }),
      ]);
      await deps.notifier.send(`⏳ Cota esgotada em ${NETWORK_LIMITS[variant.network].label}. Publicação reagendada para depois do reset.`);
      return { kind: 'requeue', at: e.retryAt, reason: message };
    }
    if (e instanceof AuthError) {
      await db.socialAccount.update({ where: { id: account.id }, data: { status: 'needs_reauth', lastError: message, lastErrorAt: now } });
      await fail(deps, pub.id, attempt, kind, message, variant.contentId, Date.now() - started);
      return { kind: 'failed', error: message };
    }
    if (e instanceof ProviderValidationError || isLastAttempt) {
      await fail(deps, pub.id, attempt, kind, message, variant.contentId, Date.now() - started);
      return { kind: 'failed', error: message };
    }
    await db.$transaction([
      db.publishAttempt.create({ data: { publicationId: pub.id, attempt, ok: false, errorKind: kind, error: message, durationMs: Date.now() - started } }),
      db.publication.update({ where: { id: pub.id }, data: { state: 'queued', lastError: message } }),
    ]);
    log('falha temporária; vai tentar de novo', { publicationId: pub.id, attempt, error: message });
    return { kind: 'retry', error: message };
  }
}

async function fail(deps: PublishDeps, publicationId: string, attempt: number, kind: string, message: string, contentId: string, durationMs?: number) {
  const { db } = deps;
  const pub = await db.$transaction(async (tx) => {
    await tx.publishAttempt.create({ data: { publicationId, attempt, ok: false, errorKind: kind, error: message, durationMs } });
    const p = await tx.publication.update({
      where: { id: publicationId },
      data: { state: 'failed', lastError: message },
      include: { variant: { include: { content: { select: { title: true, workspaceId: true } } } } },
    });
    await tx.contentItem.update({ where: { id: contentId }, data: { status: 'error' } });
    await audit(tx, { workspaceId: p.variant.content.workspaceId, actor: 'worker', action: 'publication.failed', entity: 'Publication', entityId: publicationId, diff: { kind, message } });
    return p;
  });
  await deps.notifier
    .send(`❌ Falha ao publicar <b>${escapeHtml(pub.variant.content.title)}</b> em ${NETWORK_LIMITS[pub.variant.network].label}:\n${escapeHtml(message.slice(0, 500))}`)
    .catch((e) => deps.log('falha ao notificar', { error: String(e) }));
}
