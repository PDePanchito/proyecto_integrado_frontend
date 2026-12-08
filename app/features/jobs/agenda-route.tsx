import { useLocation, useOutletContext } from "react-router";
import type { SessionView } from "../auth/session";
import { WorkspaceLayout } from "../navigation/workspace-layout";
import { agendaTitle } from "./job-access";

export default function AgendaRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const { pathname } = useLocation();
  if (!session) throw new Response(null, { status: 404 });
  const label = agendaTitle(session.user.role);
  return <WorkspaceLayout session={session} focusKey={pathname} screen={label
    ? { label, description: "La agenda estará disponible en una próxima versión." } : undefined} />;
}
