import { Link, Navigate, useOutletContext, useParams, useSearchParams } from "react-router";
import { AccountLockNotice } from "../audit/account-lock-notice";
import { AuditHistory } from "../audit/audit-history";
import { ManagementSummary } from "../costing/management-summary";
import type { SessionView } from "../auth/session";
import { Counts } from "../corrections/counts";
import { Reversals } from "../corrections/reversals";
import { MovementForm } from "../movements/movement-form";
import { destinations } from "./role-navigation";
import { WorkspaceLayout } from "./workspace-layout";

const correctionLinkStyle = "inline-flex min-h-11 items-center rounded-lg px-3 text-accent underline aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground";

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
  const countsView = current?.id === "corrections" && search.get("view") === "counts";
  return <WorkspaceLayout session={session} focusKey={countsView ? "corrections:counts" : section}
    screen={current?.id === "register" ? undefined : current}>
    {current?.id === "summary" && <>
      <AccountLockNotice />
      <ManagementSummary role={session.user.role} />
    </>}
    {current?.id === "audit" && <AuditHistory key={lockNotices ? "locks" : "all"} lockNotices={lockNotices} />}
    {current?.id === "movements" && <MovementForm actorId={session.user.id} />}
    {current?.id === "corrections" && (session.user.role === "warehouse" || session.user.role === "management") && <>
      <nav aria-label="Vistas de correcciones" className="mt-4 flex flex-wrap gap-2">
        <Link to="/panel/corrections" aria-current={!countsView ? "page" : undefined} className={correctionLinkStyle}>
          Reversas
        </Link>
        <Link to="/panel/corrections?view=counts" aria-current={countsView ? "page" : undefined} className={correctionLinkStyle}>
          Conteos físicos
        </Link>
      </nav>
      {countsView ? <Counts role={session.user.role} actorId={session.user.id} />
        : <Reversals role={session.user.role} actorId={session.user.id} />}
    </>}
  </WorkspaceLayout>;
}
