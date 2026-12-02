import { audit, type Db } from '@hub/db';
import { assertKeyInWorkspace } from '@hub/storage';
import type { IngestInput } from './schemas';

export class IngestError extends Error {}

/** Descobre o workspace de destino: slug explícito > chat do Telegram > DEFAULT_WORKSPACE_SLUG. */
export async function resolveTargetWorkspace(db: Db, p: { workspaceSlug?: string; telegramChatId?: number }, fallbackSlug?: string) {
  if (p.workspaceSlug) return db.workspace.findUnique({ where: { slug: p.workspaceSlug } });
  if (p.telegramChatId !== undefined) {
    const chat = await db.telegramChat.findUnique({ where: { chatId: BigInt(p.telegramChatId) }, include: { workspace: true } });
    if (chat) return chat.workspace;
  }
  return fallbackSlug ? db.workspace.findUnique({ where: { slug: fallbackSlug } }) : null;
}

/**
 * Recebe um conteúdo pronto do serviço de mídia (Telegram/inbox) e cria o ContentItem
 * "em aprovação" com uma variante por rede. Idempotente por (workspaceId, sourceRef).
 */
export async function ingestContent(db: Db, input: IngestInput): Promise<{ contentId: string; created: boolean }> {
  for (const m of input.media) assertKeyInWorkspace(m.storageKey, input.workspaceId);
  const existing = await db.contentItem.findUnique({ where: { workspaceId_sourceRef: { workspaceId: input.workspaceId, sourceRef: input.sourceRef } } });
  if (existing) return { contentId: existing.id, created: false };

  const accounts = await db.socialAccount.findMany({ where: { workspaceId: input.workspaceId, status: 'active' }, orderBy: { connectedAt: 'asc' } });
  const accountFor = (network: string) => accounts.find((a) => a.network === network)?.id ?? null;

  const contentId = await db.$transaction(async (tx) => {
    const assetIds: string[] = [];
    for (const m of input.media) {
      const asset = await tx.mediaAsset.upsert({
        where: { workspaceId_sha256: { workspaceId: input.workspaceId, sha256: m.sha256 } },
        create: {
          workspaceId: input.workspaceId, storageKey: m.storageKey, filename: m.filename, mime: m.mime, bytes: BigInt(m.bytes),
          sha256: m.sha256, width: m.width, height: m.height, durationS: m.durationS, source: input.source,
          analysis: assetIds.length === 0 && input.analysis ? (input.analysis as object) : undefined,
        },
        update: {},
      });
      if (!assetIds.includes(asset.id)) assetIds.push(asset.id);
    }
    const content = await tx.contentItem.create({
      data: {
        workspaceId: input.workspaceId, title: input.title, briefing: input.briefing, status: 'in_review', sourceRef: input.sourceRef,
        baseText: input.variants[0]?.caption ?? '',
        plannedAt: input.variants.map((v) => v.suggestedAt).filter(Boolean).sort()[0] ? new Date(input.variants.map((v) => v.suggestedAt).filter(Boolean).sort()[0]!) : null,
        media: { create: assetIds.map((assetId, position) => ({ assetId, position })) },
        variants: {
          create: input.variants.map((v) => ({
            network: v.network, format: v.format, title: v.title, caption: v.caption, socialAccountId: accountFor(v.network),
            alternatives: v.alternatives, networkFields: v.fields as object, scheduledAt: v.suggestedAt ? new Date(v.suggestedAt) : null,
          })),
        },
      },
    });
    await audit(tx, { workspaceId: input.workspaceId, actor: 'service:media', action: 'content.ingest', entity: 'ContentItem', entityId: content.id, diff: { sourceRef: input.sourceRef, networks: input.variants.map((v) => v.network) } });
    return content.id;
  });
  return { contentId, created: true };
}
