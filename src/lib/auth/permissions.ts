export type Role = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";

const RANK: Record<Role, number> = {
  VIEWER: 0,
  EDITOR: 1,
  ADMIN: 2,
  OWNER: 3,
};

export function hasRole(role: Role, min: Role): boolean {
  return RANK[role] >= RANK[min];
}

export class ForbiddenError extends Error {}

export function assertRole(role: Role, min: Role, action: string): void {
  if (!hasRole(role, min)) {
    throw new ForbiddenError(
      `No autorizado: se requiere rol ${min} o superior para "${action}" (tu rol es ${role}).`
    );
  }
}
