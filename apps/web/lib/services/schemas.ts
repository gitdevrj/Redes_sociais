import { CONTENT_FORMATS, NETWORKS } from '@hub/core';
import { z } from 'zod';

/** Contratos da API interna (serviço de mídia Python → Hub). Mudou aqui, mude em services/media/src/hub_client.py. */
export const uploadRequestSchema = z.object({
  workspaceSlug: z.string().min(1).optional(),
  telegramChatId: z.number().int().optional(),
  files: z.array(z.object({ filename: z.string().min(1).max(255), mime: z.string().regex(/^(image|video|application|text)\/[\w.+-]+$/), bytes: z.number().int().positive() })).min(1).max(20),
});

const mediaSchema = z.object({
  storageKey: z.string().min(1),
  filename: z.string().min(1).max(255),
  mime: z.string().min(3),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationS: z.number().nonnegative().optional(),
});

export const ingestSchema = z.object({
  workspaceId: z.string().uuid(),
  sourceRef: z.string().min(3).max(200),
  title: z.string().min(1).max(200),
  briefing: z.string().max(5000).default(''),
  source: z.enum(['telegram', 'inbox', 'web']).default('telegram'),
  analysis: z.record(z.string(), z.unknown()).optional(),
  media: z.array(mediaSchema).min(1).max(20),
  variants: z
    .array(
      z.object({
        network: z.enum(NETWORKS),
        format: z.enum(CONTENT_FORMATS),
        title: z.string().max(200).default(''),
        caption: z.string().max(70_000),
        alternatives: z.array(z.object({ style: z.string(), text: z.string() })).max(10).default([]),
        suggestedAt: z.string().datetime({ offset: true }).optional(),
        fields: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .max(6),
});
export type IngestInput = z.infer<typeof ingestSchema>;

export const approveSchema = z.object({
  sourceRef: z.string().min(3),
  workspaceId: z.string().uuid(),
  /** Quem aprovou (ex.: "telegram:123456"). */
  approvedBy: z.string().min(1).max(100),
});
