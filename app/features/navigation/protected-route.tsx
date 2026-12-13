import { lazy, Suspense } from "react";
import { Link, Navigate, useLocation, useOutletContext, useParams, useSearchParams } from "react-router";
import { AccountLockNotice } from "../audit/account-lock-notice";
import { AuditHistory } from "../audit/audit-history";
import { ManagementSummary } from "../costing/management-summary";
import type { SessionView } from "../auth/session";
import { Counts } from "../corrections/counts";
import { Reversals } from "../corrections/reversals";
import { JobList } from "../jobs/job-list";
import { MovementForm } from "../movements/movement-form";
import { AccountDirectory } from "../accounts/account-directory";
import { destinations } from "./role-navigation";
import { WorkspaceLayout } from "./workspace-layout";

const CollectionsWorkspace = lazy(async () => ({ default: (await import("../receivables/collections-workspace")).CollectionsWorkspace }));
const PurchaseOrdersWorkspace = lazy(async () => ({ default: (await import("../purchase-orders/purchase-orders-workspace")).PurchaseOrdersWorkspace }));
const isPurchaseOrderRole = (role: string) => role === "finance" || role === "management" || role === "warehouse";

const correctionLinkStyle = "inline-flex min-h-11 items-center rounded-lg px-3 text-accent underline aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground";

export default function ProtectedSection() {
  const session = useOutletContext<SessionView | undefined>();
  const { section } = useParams();
  const { key } = useLocation();
  const [search] = useSearchParams();
  if (!session) throw new Response(null, { status: 404 });
  const current = destinations(session.user.role).find(item => item.id === section);
  if (current?.target && current.id !== "register") {
    return <Navigate replace to={current.target} />;
  }
  const { id, role } = session.user;
  const sheetJobs = (current?.id === "sheets" && (role === "technician" || role === "supervisor")) ||
    (current?.id === "service" && role === "technician");
  const lockNotices = search.get("bloqueos") === "1";
  const countsView = current?.id === "corrections" && search.get("view") === "counts";
  return <WorkspaceLayout session={session} focusKey={countsView ? "corrections:counts" : section}
    screen={current?.id === "register" ? undefined : current}>
    {sheetJobs && <JobList key={JSON.stringify([id, role, session.expiresAt, key])} role={role} sheets />}
    {current?.id === "summary" && <>
      <AccountLockNotice />
      <ManagementSummary role={session.user.role} />
    </>}
    {current?.id === "audit" && <AuditHistory key={lockNotices ? "locks" : "all"} lockNotices={lockNotices} />}
    {current?.id === "users" && role === "management" &&
      <AccountDirectory key={JSON.stringify([id, session.expiresAt])} actorId={id} />}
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
    {current?.id === "office" && session.user.role === "finance" &&
      <div className="mt-6 grid gap-4 @min-[32rem]:grid-cols-2">
        <Link to="/jobs?status=en_proceso" className="rounded-xl border border-separator p-4 hover:bg-default focus-visible:outline-focus">
          <span className="font-semibold text-accent underline">Presupuestos por obra</span>
          <p className="mt-2 text-sm">Abre una obra para preparar el presupuesto y registrar la decisión del cliente.</p>
        </Link>
        <Link to="/panel/collections" className="rounded-xl border border-separator p-4 hover:bg-default focus-visible:outline-focus">
          <span className="font-semibold text-accent underline">Cuentas por cobrar</span>
          <p className="mt-2 text-sm">Registra documentos y abonos, consulta saldos y revisa vencimientos.</p>
        </Link>
        <Link to="/panel/purchases" className="rounded-xl border border-separator p-4 hover:bg-default focus-visible:outline-focus">
          <span className="font-semibold text-accent underline">Órdenes de compra</span>
          <p className="mt-2 text-sm">Registra pedidos a proveedores con sus artículos, cantidades y precios netos.</p>
        </Link>
        <Link to="/panel/payables" className="rounded-xl border border-separator p-4 hover:bg-default focus-visible:outline-focus">
          <span className="font-semibold text-accent underline">Cuentas por pagar</span>
          <p className="mt-2 text-sm">Registra facturas de proveedores y consulta saldos, vencimientos y pagos.</p>
        </Link>
      </div>}
    {(current?.id === "payables" || current?.id === "collections") && session.user.role === "finance" &&
      <Suspense fallback={<p role="status">{current.id === "payables" ? "Cargando las cuentas por pagar…" : "Cargando los cobros…"}</p>}>
        <CollectionsWorkspace payable={current.id === "payables"}
          key={JSON.stringify([current.id, session.user.id, session.expiresAt])} />
      </Suspense>}
    {current?.id === "purchases" && isPurchaseOrderRole(session.user.role) &&
      <Suspense fallback={<p role="status">Cargando las órdenes de compra…</p>}>
        <PurchaseOrdersWorkspace key={JSON.stringify([session.user.id, session.expiresAt])} role={session.user.role} />
      </Suspense>}
  </WorkspaceLayout>;
}
