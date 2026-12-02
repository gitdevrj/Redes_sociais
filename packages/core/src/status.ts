/** Ciclo de vida de um conteúdo (ideia → rascunho → em aprovação → aprovado → agendado → publicado | erro). */
export const CONTENT_STATUSES = ['idea', 'draft', 'in_review', 'approved', 'scheduled', 'published', 'error'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const STATUS_LABELS: Record<ContentStatus, string> = {
  idea: 'Ideia',
  draft: 'Rascunho',
  in_review: 'Em aprovação',
  approved: 'Aprovado',
  scheduled: 'Agendado',
  published: 'Publicado',
  error: 'Erro',
};

const TRANSITIONS: Record<ContentStatus, readonly ContentStatus[]> = {
  idea: ['draft'],
  draft: ['idea', 'in_review'],
  in_review: ['draft', 'approved'],
  approved: ['draft', 'scheduled'],
  scheduled: ['approved', 'draft', 'published', 'error'],
  published: [],
  error: ['draft', 'scheduled'],
};

export class TransitionError extends Error {
  constructor(
    readonly from: ContentStatus,
    readonly to: ContentStatus,
  ) {
    super(`Transição inválida: ${STATUS_LABELS[from]} → ${STATUS_LABELS[to]}`);
  }
}

export function canTransition(from: ContentStatus, to: ContentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: ContentStatus, to: ContentStatus): void {
  if (!canTransition(from, to)) throw new TransitionError(from, to);
}
