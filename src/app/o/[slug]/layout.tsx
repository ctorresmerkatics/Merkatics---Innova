import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveMembership } from "@/lib/org/resolve";

export default async function OrgLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { slug: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const ctx = await resolveMembership(session.user.id, params.slug);
  if (!ctx) notFound();

  return (
    <div>
      <nav style={{ display: "flex", gap: "1rem", marginBottom: "1.5rem", fontSize: "0.875rem" }}>
        <Link href="/organizations">← Organizaciones</Link>
        <strong>{ctx.organization.name}</strong>
        <Link href={`/o/${params.slug}/projects`}>Proyectos</Link>
        <Link href={`/o/${params.slug}/members`}>Miembros</Link>
        <span style={{ marginLeft: "auto", color: "#6b7280" }}>Tu rol: {ctx.membership.role}</span>
      </nav>
      {children}
    </div>
  );
}
