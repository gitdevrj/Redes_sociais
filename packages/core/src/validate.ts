import { NETWORK_LIMITS, type ContentFormat, type Network } from './networks';

export type ValidationIssue = { field: string; code: string; message: string; severity: 'error' | 'warning' };

export type VariantDraft = {
  network: Network;
  format: ContentFormat;
  caption: string;
  title?: string;
  mediaCount: number;
};

const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/gu;
const MENTION = /(^|\s)@[\w.]+/gu;

export function byteLength(s: string): number {
  return Buffer.byteLength(s, 'utf8');
}

function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** Encontra palavras/expressões proibidas da marca (sem acento, sem caixa, palavra inteira). */
export function findForbidden(text: string, forbidden: readonly string[]): string[] {
  const t = normalize(text);
  return forbidden.filter((w) => {
    const n = normalize(w.trim());
    if (!n) return false;
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(t);
  });
}

/** Valida uma variante contra os limites da rede e as regras da marca. Pura: sem I/O. */
export function validateVariant(v: VariantDraft, forbiddenWords: readonly string[] = []): ValidationIssue[] {
  const lim = NETWORK_LIMITS[v.network];
  const issues: ValidationIssue[] = [];
  const err = (field: string, code: string, message: string) => issues.push({ field, code, message, severity: 'error' });

  if (!lim.formats.includes(v.format)) err('format', 'format_unsupported', `${lim.label} não aceita o formato "${v.format}"`);

  const size = lim.captionUnit === 'bytes' ? byteLength(v.caption) : [...v.caption].length;
  if (size > lim.captionMax) {
    err('caption', 'caption_too_long', `Texto com ${size} ${lim.captionUnit === 'bytes' ? 'bytes' : 'caracteres'}; máximo ${lim.captionMax}`);
  }
  if (lim.titleMax !== undefined) {
    const title = v.title ?? '';
    if (!title.trim()) err('title', 'title_required', `${lim.label} exige título`);
    else if ([...title].length > lim.titleMax) err('title', 'title_too_long', `Título com ${[...title].length} caracteres; máximo ${lim.titleMax}`);
  }
  for (const ch of lim.forbiddenChars ?? []) {
    if (v.caption.includes(ch) || (v.title ?? '').includes(ch)) err('caption', 'forbidden_char', `${lim.label} não aceita o caractere "${ch}"`);
  }
  if (lim.maxHashtags !== undefined) {
    const n = v.caption.match(HASHTAG)?.length ?? 0;
    if (n > lim.maxHashtags) err('caption', 'too_many_hashtags', `${n} hashtags; máximo ${lim.maxHashtags}`);
  }
  if (lim.maxMentions !== undefined) {
    const n = v.caption.match(MENTION)?.length ?? 0;
    if (n > lim.maxMentions) err('caption', 'too_many_mentions', `${n} menções; máximo ${lim.maxMentions}`);
  }
  if (v.format === 'carousel') {
    if (v.mediaCount < 2) err('media', 'carousel_min', 'Carrossel precisa de pelo menos 2 itens');
    if (lim.maxCarouselItems !== undefined && v.mediaCount > lim.maxCarouselItems) {
      err('media', 'carousel_max', `Carrossel com ${v.mediaCount} itens; máximo ${lim.maxCarouselItems}`);
    }
  }
  if (v.mediaCount === 0 && v.network !== 'linkedin' && v.network !== 'threads' && v.network !== 'facebook') {
    err('media', 'media_required', `${lim.label} exige mídia`);
  }
  const bad = findForbidden(`${v.title ?? ''} ${v.caption}`, forbiddenWords);
  if (bad.length) err('caption', 'forbidden_words', `Expressões proibidas pela marca: ${bad.join(', ')}`);
  return issues;
}
