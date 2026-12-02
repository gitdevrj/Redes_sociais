/**
 * Cota da YouTube Data API v3 (consulta em 02/12/2026, determine_quota_cost):
 * - videos.insert e search.list têm baldes próprios de 100 chamadas/dia (1 unidade cada);
 * - todo o resto divide 10.000 unidades/dia por projeto Google.
 * A cota zera à meia-noite do horário do Pacífico.
 */
export const YOUTUBE_BUCKETS = { uploads: 100, search: 100, default: 10_000 } as const;
export type QuotaBucket = keyof typeof YOUTUBE_BUCKETS;

export const YOUTUBE_COSTS = {
  'videos.insert': { bucket: 'uploads', units: 1 },
  'search.list': { bucket: 'search', units: 1 },
  'videos.list': { bucket: 'default', units: 1 },
  'videos.update': { bucket: 'default', units: 50 },
  'thumbnails.set': { bucket: 'default', units: 50 },
  'captions.insert': { bucket: 'default', units: 400 },
  'playlistItems.insert': { bucket: 'default', units: 50 },
  'playlists.list': { bucket: 'default', units: 1 },
  'channels.list': { bucket: 'default', units: 1 },
  'commentThreads.list': { bucket: 'default', units: 1 },
  'comments.insert': { bucket: 'default', units: 50 },
} as const satisfies Record<string, { bucket: QuotaBucket; units: number }>;
export type YoutubeOperation = keyof typeof YOUTUBE_COSTS;

/** Data (AAAA-MM-DD) no fuso do Pacífico, que define o "dia" da cota do Google. */
export function quotaDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Próximo reset da cota (meia-noite do Pacífico), para reagendar jobs barrados. */
export function nextQuotaReset(now: Date = new Date()): Date {
  // Procura, minuto a minuto em passos de 15 min, o primeiro instante em que o dia do Pacífico muda.
  const today = quotaDay(now);
  let t = new Date(Math.ceil(now.getTime() / 900_000) * 900_000);
  while (quotaDay(t) === today) t = new Date(t.getTime() + 900_000);
  return t;
}

export type QuotaCheck = { ok: true } | { ok: false; reason: string; retryAt: Date };

export function checkQuota(used: number, cost: number, limit: number, now = new Date(), alertRatio = 0.8): QuotaCheck & { alert: boolean } {
  const alert = (used + cost) / limit >= alertRatio;
  if (used + cost > limit) return { ok: false, reason: `cota esgotada (${used}/${limit})`, retryAt: nextQuotaReset(now), alert: true };
  return { ok: true, alert };
}
