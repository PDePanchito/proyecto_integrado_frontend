import { Navigate, useOutletContext, useParams } from "react-router";
import { AuditHistory } from "../audit/audit-history";
import type { SessionView } from "../auth/session";
import { destinations } from "./role-navigation";
import { WorkspaceLayout } from "./workspace-layout";

export default function ProtectedSection() {
  const session = useOutletContext<SessionView | undefined>();
  const { section } = useParams();
  if (!session) throw new Response(null, { status: 404 });
  const current = destinations(session.user.role).find(item => item.id === section);
  if (current?.target && (current.id === "jobs" || current.id === "assigned" || current.id === "day" || current.id === "agenda")) {
    return <Navigate replace to={current.target} />;
  }
  return <WorkspaceLayout session={session} focusKey={section} screen={current?.id === "register" ? undefined : current}>
    {current?.id === "audit" && <AuditHistory />}
  </WorkspaceLayout>;
}
