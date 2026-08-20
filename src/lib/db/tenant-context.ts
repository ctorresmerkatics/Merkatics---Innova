import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

type TxClient = Prisma.TransactionClient;

/**
 * Abre una transacción con app.current_user_id fijado como variable de sesión
 * de Postgres (vía set_config, parametrizado — no interpolación de strings).
 * Las políticas RLS de `organizations` y `memberships` (visibilidad propia)
 * dependen únicamente de esta variable.
 */
export async function withUserContext<T>(
  userId: string,
  fn: (tx: TxClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
    return fn(tx);
  });
}

/**
 * Igual que withUserContext, pero además fija app.current_org_id.
 * Requerido por las políticas RLS de `projects`, `audit_logs` y las
 * operaciones de escritura sobre `memberships`.
 *
 * IMPORTANTE: esta función NO valida membresía por sí sola — la llamada
 * debe estar precedida por una verificación explícita en la capa de
 * aplicación (ver src/lib/org/resolve.ts). RLS aquí es una segunda capa
 * de defensa (aislamiento por organization_id), no la autoridad de
 * autorización de roles (eso lo hace src/lib/auth/permissions.ts).
 */
export async function withOrgContext<T>(
  userId: string,
  organizationId: string,
  fn: (tx: TxClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;
    return fn(tx);
  });
}
