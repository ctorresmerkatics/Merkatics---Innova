import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/prisma";

/**
 * Crea una organización y su primera membresía OWNER de forma atómica.
 *
 * El INSERT de `organizations` se hace en crudo, SIN `RETURNING`, a propósito:
 * en el instante de crear la fila todavía no existe ninguna membresía, así
 * que esa fila no satisface aún su propia política RLS de SELECT
 * (organizations_member_visible depende de que exista una membresía). Si se
 * usara `tx.organization.create()` (que internamente hace
 * `INSERT ... RETURNING`), Postgres lanza "new row violates row-level
 * security policy" en ese punto, aunque el WITH CHECK del INSERT haya
 * pasado — porque además exige que la fila sea visible bajo alguna política
 * de SELECT para poder devolverla. Por eso el id se genera en la aplicación
 * y el INSERT se hace sin pedir la fila de vuelta.
 *
 * Una vez insertada la membresía (que sí satisface su propia política de
 * SELECT porque solo depende de `user_id`, sin depender de la organización),
 * el resto de operaciones dentro de la misma transacción funcionan con el
 * flujo normal de Prisma.
 */
export async function createOrganizationWithOwner(params: {
  ownerId: string;
  name: string;
  slug: string;
}) {
  const organizationId = randomUUID();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${params.ownerId}, true)`;

    await tx.$executeRaw`
      INSERT INTO organizations (id, name, slug, created_at)
      VALUES (${organizationId}, ${params.name}, ${params.slug}, now())
    `;

    await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;

    const membership = await tx.membership.create({
      data: { userId: params.ownerId, organizationId, role: "OWNER" },
    });

    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId: params.ownerId,
        action: "organization.created",
        targetType: "organization",
        targetId: organizationId,
      },
    });

    return {
      organization: { id: organizationId, name: params.name, slug: params.slug },
      membership,
    };
  });
}
