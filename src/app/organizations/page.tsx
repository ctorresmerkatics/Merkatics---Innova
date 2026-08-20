import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, signOut } from "@/auth";
import { withUserContext } from "@/lib/db/tenant-context";
import { createOrganizationAction } from "./actions";

export default async function OrganizationsPage({
  searchParams,
}: {
  searchParams: { error?: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { error } = searchParams;

  const organizations = await withUserContext(session.user.id, (tx) =>
    tx.organization.findMany({ orderBy: { createdAt: "desc" } })
  );

  return (
    <main>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1>Tus organizaciones</h1>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button className="btn" type="submit" style={{ background: "#6b7280" }}>
            Cerrar sesión
          </button>
        </form>
      </div>

      {organizations.length === 0 ? (
        <p>Todavía no perteneces a ninguna organización. Crea la primera abajo.</p>
      ) : (
        <ul>
          {organizations.map((org) => (
            <li key={org.id} className="card" style={{ marginBottom: "0.75rem", listStyle: "none" }}>
              <Link href={`/o/${org.slug}/projects`}>{org.name}</Link>
            </li>
          ))}
        </ul>
      )}

      <section className="card" style={{ marginTop: "1.5rem" }}>
        <h2>Crear nueva organización</h2>
        {error && <p className="error">{error}</p>}
        <form action={createOrganizationAction}>
          <div className="field">
            <label className="label" htmlFor="name">Nombre de la organización</label>
            <input className="input" id="name" name="name" type="text" required maxLength={120} />
          </div>
          <button className="btn" type="submit">Crear organización</button>
        </form>
      </section>
    </main>
  );
}
