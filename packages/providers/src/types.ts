import type { ContentFormat, Network, ValidationIssue } from '@hub/core';

export type ProviderCapabilities = {
  formats: readonly ContentFormat[];
  nativeScheduling: boolean;
  comments: boolean;
  metrics: readonly MetricKey[];
};

export type MetricKey =
  | 'views' | 'impressions' | 'reach' | 'likes' | 'comments' | 'shares' | 'saves'
  | 'watchTimeMinutes' | 'avgViewDurationS' | 'avgViewPercentage' | 'ctr' | 'subscribersGained' | 'subscribersLost';

export type Credential = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  scopes: string[];
};

export type ConnectedAccount = {
  externalId: string;
  handle: string;
  displayName: string;
  credential: Credential;
  meta?: Record<string, unknown>;
};

export type MediaRef = {
  id: string;
  mime: string;
  bytes: number;
  /** Stream do arquivo (worker lê do S3/R2). */
  open(): Promise<ReadableStream<Uint8Array>>;
  /** URL pública temporária (Instagram/Meta baixam por URL). */
  signedUrl(ttlSeconds?: number): Promise<string>;
};

export type VariantInput = {
  format: ContentFormat;
  caption: string;
  title?: string;
  media: MediaRef[];
  /** Campos específicos da rede (validados por Zod no provider). */
  fields: Record<string, unknown>;
  scheduledAt?: Date;
};

export type ProviderContext = {
  account: { id: string; externalId: string; handle: string };
  credential: Credential;
  dryRun: boolean;
  log: (msg: string, data?: Record<string, unknown>) => void;
};

export type Checkpoint = { resumeUri?: string; uploadedBytes?: number; containerId?: string };

export type PublishContext = ProviderContext & {
  idempotencyKey: string;
  checkpoint: Checkpoint;
  saveCheckpoint(c: Checkpoint): Promise<void>;
  reportProgress(p: { uploadedBytes: number; totalBytes: number }): Promise<void>;
  /** Reserva cota antes da chamada; lança QuotaExceededError se não houver saldo. */
  reserveQuota(operation: string): Promise<void>;
};

export type PublishResult = {
  externalId: string;
  url?: string;
  /** published = no ar; scheduled_remote = agendado na própria rede (ex.: YouTube publishAt). */
  state: 'published' | 'scheduled_remote' | 'processing';
  dryRun?: boolean;
};

export type RemoteStatus = { state: 'processing' | 'published' | 'scheduled_remote' | 'failed' | 'not_found'; detail?: string };

export type MetricRow = { externalId: string; day: string; metrics: Partial<Record<MetricKey, number>> };

export type RemoteComment = {
  externalId: string;
  postExternalId: string;
  authorHandle: string;
  text: string;
  createdAt: Date;
  parentExternalId?: string;
};

export type Page<T> = { items: T[]; nextCursor?: string };

/** Contrato comum: adicionar uma rede = implementar esta interface e registrar no registry. */
export interface SocialProvider {
  readonly network: Network;
  readonly capabilities: ProviderCapabilities;

  getAuthUrl(p: { state: string; redirectUri: string; codeChallenge?: string }): string;
  connect(p: { code: string; redirectUri: string; codeVerifier?: string }): Promise<ConnectedAccount[]>;
  refreshToken(c: Credential): Promise<Credential>;
  revoke(c: Credential): Promise<void>;

  validate(v: VariantInput): ValidationIssue[];
  publish(ctx: PublishContext, v: VariantInput): Promise<PublishResult>;
  getPublicationStatus(ctx: ProviderContext, externalId: string): Promise<RemoteStatus>;
  /** Procura um post já criado com esta chave (anti-duplicidade após timeout). */
  findExisting?(ctx: ProviderContext, idempotencyKey: string): Promise<string | null>;

  getMetrics(ctx: ProviderContext, q: { externalIds: string[]; from: Date; to: Date }): Promise<MetricRow[]>;
  listComments(ctx: ProviderContext, q: { since?: Date; cursor?: string }): Promise<Page<RemoteComment>>;
  reply(ctx: ProviderContext, commentExternalId: string, text: string): Promise<{ externalId: string }>;
}
