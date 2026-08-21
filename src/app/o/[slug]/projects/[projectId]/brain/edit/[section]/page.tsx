import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { getBrainSummary } from "@/lib/brain/queries";
import { EMPTY_BRAIN_CONTENT, BRAIN_SECTIONS, SECTION_LABELS, type BrainSectionKey } from "@/lib/brain/schema";
import { SECTION_FIELDS } from "@/lib/brain/fields";
import { updateBrainSectionAction } from "./actions";

function isBrainSection(value: string): value is BrainSectionKey {
  return (BRAIN_SECTIONS as readonly string[]).includes(value);
}

export default async function EditBrainSectionPage({
  params,
  searchParams,
}: {
  params: { slug: string; projectId: string; section: string };
  searchParams: { error?: string; wizard?: string };
}) {
  if (!isBrainSection(params.section)) notFound();
  const section = params.section;

  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveProjectContext(userId, params.slug, params.projectId);
  if (!ctx) notFound();

  if (!hasRole(ctx.membership.role, "EDITOR")) {
    redirect(`/o/${params.slug}/projects/${params.projectId}/brain`);
  }

  const { draft, approved } = await withOrgContext(userId, ctx.organization.id, (tx) =>
    getBrainSummary(tx, params.projectId)
  );

  if (draft && draft.status !== "DRAFT") {
    redirect(
      `/o/${params.slug}/projects/${params.projectId}/brain?error=${encodeURIComponent(
        `No se puede editar: la versión actual está en estado ${draft.status}.`
      )}`
    );
  }

  const content = draft?.content ?? approved?.content ?? EMPTY_BRAIN_CONTENT;
  const sectionData = content[section] as Record<string, string | string[]>;

  const isWizard = searchParams.wizard === "1";
  const sectionIndex = BRAIN_SECTIONS.indexOf(section);
  const isLastStep = sectionIndex === BRAIN_SECTIONS.length - 1;

  const boundAction = updateBrainSectionAction.bind(null, params.slug, params.projectId, section);
  const brainPath = `/o/${params.slug}/projects/${params.projectId}/brain`;

  return (
    <main>
      {isWizard && (
        <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>
          Paso {sectionIndex + 1} de {BRAIN_SECTIONS.length} — configuración guiada
        </p>
      )}
      <h1>{SECTION_LABELS[section]}</h1>
      {searchParams.error && <p className="error">{searchParams.error}</p>}

      <form action={boundAction} className="card">
        {isWizard && <input type="hidden" name="wizard" value="1" />}
        {SECTION_FIELDS[section].map((field) => {
          const value = sectionData[field.name];
          const textValue = Array.isArray(value) ? value.join("\n") : value ?? "";
          return (
            <div className="field" key={field.name}>
              <label className="label" htmlFor={field.name}>{field.label}</label>
              {field.type === "text" ? (
                <input className="input" id={field.name} name={field.name} type="text" defaultValue={textValue} maxLength={300} />
              ) : (
                <textarea
                  className="input"
                  id={field.name}
                  name={field.name}
                  defaultValue={textValue}
                  rows={field.type === "list" ? 4 : 3}
                  maxLength={4000}
                />
              )}
            </div>
          );
        })}

        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "1rem" }}>
          <Link href={brainPath} style={{ fontSize: "0.875rem" }}>← Volver al resumen</Link>
          <button className="btn" type="submit">
            {isWizard && !isLastStep ? "Guardar y continuar" : "Guardar sección"}
          </button>
        </div>
      </form>
    </main>
  );
}
