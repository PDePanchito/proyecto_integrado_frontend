import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import type { SessionView } from "../auth/session";
import { profiles } from "./role-navigation";
import { WorkspaceNavigation } from "./workspace-navigation";

type Screen = { label: string; description: string };

export function WorkspaceLayout({ session, focusKey, screen, children }: {
  session: SessionView; focusKey: string | undefined; screen: Screen | undefined; children?: ReactNode;
}) {
  const { id, displayName, role } = session.user;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [focusKey, id]);
  const title = screen?.label ?? "Acceso restringido";
  return <div className="grid gap-6 md:grid-cols-[15rem_1fr]">
    <title>{`${title} · Omega FYAG`}</title>
    <aside className="min-w-0 space-y-3">
      <p className="break-words font-semibold">{displayName}</p>
      <p className="text-sm text-muted">{profiles[role].label}</p>
      <WorkspaceNavigation role={role} basePath="/panel" />
    </aside>
    <section className="min-w-0 wrap-anywhere rounded-2xl border border-separator bg-surface p-6 md:p-10">
      <h1 className="wrap-anywhere text-3xl font-semibold tracking-tight" ref={heading} tabIndex={-1}>{title}</h1>
      <p className="mt-3">{screen?.description ?? "Tu perfil no tiene permiso para realizar esta acción. Solicita acceso a la persona administradora."}</p>
      {!screen && <Link className="mt-3 inline-flex min-h-11 items-center text-accent underline" to="/">Volver al inicio</Link>}
      {children}
    </section>
  </div>;
}
