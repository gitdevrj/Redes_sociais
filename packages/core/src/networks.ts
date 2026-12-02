/** Redes suportadas e limites confirmados na documentação (ver docs/APIS.md e docs/FASE0_SOCIAL_HUB.md). */
export const NETWORKS = ['youtube', 'instagram', 'facebook', 'linkedin', 'tiktok', 'threads'] as const;
export type Network = (typeof NETWORKS)[number];

export const CONTENT_FORMATS = ['post', 'carousel', 'reel', 'story', 'short', 'video', 'document'] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number];

export type NetworkLimits = {
  label: string;
  formats: readonly ContentFormat[];
  /** Limite de texto principal (legenda/descrição). */
  captionMax: number;
  /** Unidade do limite: YouTube conta BYTES na descrição. */
  captionUnit: 'chars' | 'bytes';
  titleMax?: number;
  maxHashtags?: number;
  maxMentions?: number;
  maxCarouselItems?: number;
  /** Agendamento nativo na rede (senão a fila do Hub publica no horário). */
  nativeScheduling: boolean;
  forbiddenChars?: readonly string[];
};

export const NETWORK_LIMITS: Record<Network, NetworkLimits> = {
  youtube: {
    label: 'YouTube',
    formats: ['video', 'short'],
    captionMax: 5000,
    captionUnit: 'bytes',
    titleMax: 100,
    nativeScheduling: true,
    forbiddenChars: ['<', '>'],
  },
  instagram: {
    label: 'Instagram',
    formats: ['post', 'carousel', 'reel', 'story'],
    captionMax: 2200,
    captionUnit: 'chars',
    maxHashtags: 30,
    maxMentions: 20,
    maxCarouselItems: 20,
    nativeScheduling: false,
  },
  facebook: {
    label: 'Facebook',
    formats: ['post', 'carousel', 'reel', 'video'],
    captionMax: 63206,
    captionUnit: 'chars',
    nativeScheduling: false, // existe (10 min–30 dias), mas usamos a fila do Hub: ver ADR na Fase 0
  },
  linkedin: {
    label: 'LinkedIn',
    formats: ['post', 'carousel', 'video', 'document'],
    captionMax: 3000,
    captionUnit: 'chars',
    nativeScheduling: false,
  },
  tiktok: {
    label: 'TikTok',
    formats: ['video', 'carousel'],
    captionMax: 2200,
    captionUnit: 'chars',
    nativeScheduling: false,
  },
  threads: {
    label: 'Threads',
    formats: ['post', 'carousel', 'video'],
    captionMax: 500,
    captionUnit: 'chars',
    nativeScheduling: false,
  },
};

export function isNetwork(v: string): v is Network {
  return (NETWORKS as readonly string[]).includes(v);
}
