import { useContext } from "react";
import { useLocation, useOutletContext } from "react-router";
import { SessionReadContext } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import { WorkspaceLayout } from "../navigation/workspace-layout";
import { agendaTitle } from "./job-access";
import { AgendaList } from "./agenda-list";

export default function AgendaRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const visible = !useContext(SessionReadContext)?.suspended;
  const { key } = useLocation();
  if (!session) throw new Response(null, { status: 404 });
  const label = agendaTitle(session.user.role);
  const readKey = JSON.stringify([session.user.id, session.user.role, session.expiresAt, key]);
  return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={visible} screen={label
    ? { label, description: "Consulta las obras asignadas y sus fechas planificadas." } : undefined}>
    {label && <AgendaList key={readKey} role={session.user.role} />}
  </WorkspaceLayout>;
}
