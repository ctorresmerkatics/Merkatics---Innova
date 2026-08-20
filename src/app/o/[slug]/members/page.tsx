import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveMembership } from "@/lib/org/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { addMemberAction, changeMemberRoleAction, removeMemberAction } from "./actions";

const ROLES = ["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const;

export default async function MembersPage({
  params,
  searchParams,
}: {
  params: { slug: string };
  searchParams: { error?: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveMembership(userId, params.slug);
  if (!ctx) notFound();

  const members = await withOrgContext(userId, ctx.organization.id, (tx) =>
    // El filtro explícito por organizationId es obligatorio aquí, no
    // opcional: la política RLS memberships_select_own_rows permite ver la
    // propia fila de membresía sin importar el contexto de organización
    // activo (es necesaria para poder resolver "¿soy miembro de este
    // proyecto?" antes de fijar el contexto). Sin este `where`, un usuario
    // que pertenece a varias organizaciones vería también su propia fila de
    // OTRA organización mezclada en este listado. Ver tests/tenant-isolation.test.ts.
    tx.membership.findMany({
      where: { organizationId: ctx.organization.id },
      orderBy: { createdAt: "asc" },
      include: { user: { select: { id: true, name: true, email: true } } },
    })
  );

  const canManage = hasRole(ctx.membership.role, "ADMIN");
  const boundAdd = addMemberAction.bind(null, params.slug);
  const boundChangeRole = changeMemberRoleAction.bind(null, params.slug);
  const boundRemove = removeMemberAction.bind(null, params.slug);

  return (
    <main>
      <h1>Miembros de {ctx.organization.name}</h1>
      {searchParams.error && <p className="error">{searchParams.error}</p>}

      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ textAlign: "left", fontSize: "0.75rem", color: "#6b7280" }}>
            <th>Nombre</th>
            <th>Correo</th>
            <th>Rol</th>
            {canManage && <th></th>}
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.id} style={{ borderTop: "1px solid #e5e5e5" }}>
              <td>{m.user.name}</td>
              <td>{m.user.email}</td>
              <td>
                {canManage ? (
                  <form action={boundChangeRole} style={{ display: "flex", gap: "0.5rem" }}>
                    <input type="hidden" name="membershipId" value={m.id} />
                    <select className="input" name="role" defaultValue={m.role}>
                      {ROLES.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                    <button className="btn" type="submit" style={{ background: "#374151" }}>
                      Guardar
                    </button>
                  </form>
                ) : (
                  m.role
                )}
              </td>
              {canManage && (
                <td>
                  {m.userId !== userId && (
                    <form action={boundRemove}>
                      <input type="hidden" name="membershipId" value={m.id} />
                      <button className="btn" type="submit" style={{ background: "#b91c1c" }}>
                        Quitar
                      </button>
                    </form>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>

      {canManage && (
        <section className="card" style={{ marginTop: "1.5rem" }}>
          <h2>Agregar miembro</h2>
          <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>
            La persona debe tener ya una cuenta creada en /register (en Fase 0 no hay invitaciones por correo).
          </p>
          <form action={boundAdd}>
            <div className="field">
              <label className="label" htmlFor="email">Correo</label>
              <input className="input" id="email" name="email" type="email" required maxLength={200} />
            </div>
            <div className="field">
              <label className="label" htmlFor="role">Rol</label>
              <select className="input" id="role" name="role" defaultValue="EDITOR">
                <option value="ADMIN">ADMIN</option>
                <option value="EDITOR">EDITOR</option>
                <option value="VIEWER">VIEWER</option>
              </select>
            </div>
            <button className="btn" type="submit">Agregar</button>
          </form>
        </section>
      )}
    </main>
  );
}
