import { Navigate, useOutletContext, useParams, useSearchParams } from "react-router";
import { AccountLockNotice } from "../audit/account-lock-notice";
import { AuditHistory } from "../audit/audit-history";
import type { SessionView } from "../auth/session";
import { Reversals } from "../corrections/reversals";
import { MovementForm } from "../movements/movement-form";
import { destinations } from "./role-navigation";
import { WorkspaceLayout } from "./workspace-layout";

export default function ProtectedSection() {
  const session = useOutletContext<SessionView | undefined>();
  const { section } = useParams();
  const [search] = useSearchParams();
  if (!session) throw new Response(null, { status: 404 });
  const current = destinations(session.user.role).find(item => item.id === section);
  if (current?.target && (current.id === "jobs" || current.id === "assigned" || current.id === "day" || current.id === "agenda")) {
    return <Navigate replace to={current.target} />;
  }
  const lockNotices = search.get("bloqueos") === "1";
  return <WorkspaceLayout session={session} focusKey={section} screen={current?.id === "register" ? undefined : current}>
    {current?.id === "summary" && <AccountLockNotice />}
    {current?.id === "audit" && <AuditHistory key={lockNotices ? "locks" : "all"} lockNotices={lockNotices} />}
    {current?.id === "movements" && <MovementForm actorId={session.user.id} />}
    {current?.id === "corrections" && (session.user.role === "warehouse" || session.user.role === "management") &&
      <Reversals role={session.user.role} actorId={session.user.id} />}
  </WorkspaceLayout>;
}
