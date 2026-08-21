import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { hasRole } from "@/lib/auth/permissions";
import { createAssistantAction } from "../actions";

export default async function NewAssistantPage({
  params,
  searchParams,
}: {
  params: { slug: string; projectId: string };
  searchParams: { error?: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const ctx = await resolveProjectContext(session.user.id, params.slug, params.projectId);
  if (!ctx) notFound();
  if (!hasRole(ctx.membership.role, "ADMIN")) {
    redirect(`/o/${params.slug}/projects/${params.projectId}/chat`);
  }

  const boundCreate = createAssistantAction.bind(null, params.slug, params.projectId);
  const chatPath = `/o/${params.slug}/projects/${params.projectId}/chat`;

  return (
    <main>
      <Link href={chatPath} style={{ fontSize: "0.875rem" }}>← Volver al chat</Link>
      <h1>Crear asistente personalizado</h1>
      {searchParams.error && <p className="error">{searchParams.error}</p>}

      <form action={boundCreate} className="card">
        <div className="field">
          <label className="label" htmlFor="name">Nombre</label>
          <input className="input" id="name" name="name" type="text" required maxLength={120} />
        </div>
        <div className="field">
          <label className="label" htmlFor="icon">Icono (emoji)</label>
          <input className="input" id="icon" name="icon" type="text" defaultValue="🤖" maxLength={8} />
        </div>
        <div className="field">
          <label className="label" htmlFor="description">Descripción</label>
          <textarea className="input" id="description" name="description" required rows={2} maxLength={500} />
        </div>
        <div className="field">
          <label className="label" htmlFor="specialty">Especialidad</label>
          <input className="input" id="specialty" name="specialty" type="text" required maxLength={200} />
        </div>
        <div className="field">
          <label className="label" htmlFor="objective">Objetivo</label>
          <textarea className="input" id="objective" name="objective" required rows={2} maxLength={500} />
        </div>
        <div className="field">
          <label className="label" htmlFor="baseInstructions">Instrucciones base</label>
          <textarea className="input" id="baseInstructions" name="baseInstructions" required rows={5} maxLength={4000} />
        </div>
        <div className="field">
          <label className="label" htmlFor="capabilities">Capacidades (una por línea)</label>
          <textarea className="input" id="capabilities" name="capabilities" rows={3} maxLength={2000} />
        </div>
        <div className="field">
          <label className="label" htmlFor="restrictions">Restricciones (una por línea)</label>
          <textarea className="input" id="restrictions" name="restrictions" rows={3} maxLength={2000} />
        </div>
        <button className="btn" type="submit">Crear asistente</button>
      </form>
    </main>
  );
}
