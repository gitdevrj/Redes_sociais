/** Papéis por workspace e o que cada um pode fazer. */
export const ROLES = ['owner', 'admin', 'author', 'reviewer', 'approver', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'workspace.manage', // configurações, membros, exclusão (LGPD)
  'accounts.manage', // conectar/desconectar redes
  'content.create',
  'content.review',
  'content.approve',
  'content.schedule',
  'comments.reply',
  'reports.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  admin: PERMISSIONS.filter((p) => p !== 'workspace.manage'),
  approver: ['content.create', 'content.review', 'content.approve', 'content.schedule', 'comments.reply', 'reports.view'],
  reviewer: ['content.create', 'content.review', 'reports.view'],
  author: ['content.create', 'reports.view'],
  viewer: ['reports.view'],
};

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].includes(permission);
}

export class ForbiddenError extends Error {
  constructor(readonly permission: Permission) {
    super(`Sem permissão: ${permission}`);
  }
}

export function assertCan(role: Role, permission: Permission): void {
  if (!can(role, permission)) throw new ForbiddenError(permission);
}
