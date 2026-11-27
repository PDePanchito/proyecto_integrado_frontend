import { useEffect, useRef } from "react";
import { Link, useOutletContext, useParams } from "react-router";
import { AuditHistory } from "../audit/audit-history";
import type { SessionView } from "../auth/session";
import { destinations, profiles } from "./role-navigation";
import { WorkspaceNavigation } from "./workspace-navigation";

export default function ProtectedSection() {
  const session = useOutletContext<SessionView | undefined>();
  const { section } = useParams();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [section, session?.user.id]);
  if (!session) throw new Response(null, { status: 404 });
  const role = session.user.role;
  const current = destinations(role).find(item => item.id === section);
  return <div className="grid gap-6 md:grid-cols-[15rem_1fr]">
    <title>{`${current?.label ?? "Acceso restringido"} · Omega FYAG`}</title>
    <aside className="min-w-0 space-y-3">
      <p className="break-words font-semibold">{session.user.displayName}</p>
      <p className="text-sm text-muted">{profiles[role].label}</p>
      <WorkspaceNavigation role={role} basePath="/panel" />
    </aside>
    <section className="min-w-0 rounded-2xl border border-separator bg-surface p-6 md:p-10">
      <h1 className="text-3xl font-semibold tracking-tight" ref={heading} tabIndex={-1}>{current?.label ?? "Acceso restringido"}</h1>
      <p className="mt-3">{current?.description ?? "Tu perfil no tiene permiso para realizar esta acción. Solicita acceso a la persona administradora."}</p>
      {!current && <Link className="mt-3 inline-flex min-h-11 items-center text-accent underline" to="/">Volver al inicio</Link>}
      {current?.id === "audit" && <AuditHistory />}
    </section>
  </div>;
}
