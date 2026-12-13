import { useContext, useMemo } from "react";
import { Link, data, useLocation, useOutletContext, useParams, type LoaderFunctionArgs, type ShouldRevalidateFunctionArgs } from "react-router";
import { SessionReadContext } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import { LaborRatesPanel } from "../labor-rates/labor-rates-panel";
import { canReadSheets } from "../sheets/sheet";
import { SheetWorkspace } from "../sheets/sheet-workspace";
import { WorkspaceLayout } from "../navigation/workspace-layout";
import { jobsTitle } from "./job-access";
import { JobBudget } from "./job-budget";
import { JobCreate } from "./job-create";
import { JobEdit } from "./job-edit";
import { registerLinkStyle } from "./job-pagination";
import { JobDetail } from "./job-detail";
import { JobList } from "./job-list";
import { parseJobId } from "./job-query";

export function loader({ params: { jobId, action } }: LoaderFunctionArgs) {
  const notFound = { status: 404, headers: { "Cache-Control": "private, no-store" } };
  if (action !== undefined && (!["edit", "team", "sheets", "budget"].includes(action) || parseJobId(jobId) === undefined)) throw new Response(null, notFound);
  // Preserve the uncached document 404 and session shell on direct requests.
  if (jobId !== undefined && jobId !== "new" && parseJobId(jobId) === undefined) return data(null, notFound);
  return null;
}

export function shouldRevalidate({ currentUrl, nextUrl, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  // Numbered pages and filters are validated client-side. The loader only validates the path.
  if (/^\/jobs\/?$/.test(currentUrl.pathname) && /^\/jobs\/?$/.test(nextUrl.pathname) &&
    currentUrl.search !== nextUrl.search) return false;
  return defaultShouldRevalidate;
}

export default function JobRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const outletVisible = !useContext(SessionReadContext)?.suspended;
  const { key } = useLocation();
  const { jobId, action } = useParams();
  const id = parseJobId(jobId);
  const sheetScope = useMemo(() => ({ jobId: id ?? 0, userId: session?.user.id ?? 0, role: session?.user.role ?? "reader" }), [id, session?.user.id, session?.user.role]);
  if (!session) throw new Response(null, { status: 404 });
  const role = session.user.role;
  const sessionScope = [session.user.id, role, session.expiresAt];
  const readKey = JSON.stringify([...sessionScope, key]);
  if (jobId === "new") return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible}
    screen={role === "management" ? { label: "Nueva obra", description: "Registra la obra y asigna su equipo inicial." } : undefined}>
    {role === "management" && <JobCreate key={JSON.stringify([session.user.id, role, session.expiresAt])} />}
  </WorkspaceLayout>;
  if (jobId !== undefined && id === undefined) throw new Response(null, { status: 404 });
  if (action === "budget") return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible}
    screen={role === "finance" ? { label: "Presupuesto", description: "Revisa las versiones y vincula la aprobación que se usará para calcular el margen de la obra." } : undefined}>
    {role === "finance" && id !== undefined && <JobBudget key={readKey} id={id} />}
  </WorkspaceLayout>;
  if (action === "sheets") return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible}
    screen={canReadSheets(role) ? { label: "Hojas de servicio", description: role === "technician"
      ? "Consulta tus hojas de servicio o crea un borrador si la obra está en proceso."
      : "Consulta las hojas de servicio registradas para esta obra." } : undefined}>
    {canReadSheets(role) && <SheetWorkspace key={readKey} scope={sheetScope} />}
  </WorkspaceLayout>;
  if (action === "edit" || action === "team") return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible}
    screen={role === "management" ? { label: action === "edit" ? "Editar obra" : "Cambiar equipo", description: "Actualiza la obra y revisa los cambios antes de guardar." } : undefined}>
    {role === "management" && <JobEdit key={JSON.stringify([session.user.id, role, session.expiresAt, id, action])} id={id!} mode={action} />}
  </WorkspaceLayout>;
  if (role === "warehouse") return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible} screen={undefined} />;
  if (id === undefined) {
    return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible} screen={{
      label: jobsTitle(role)!, description: "Consulta las obras correspondientes a tu perfil.",
    }}>
      {role === "management" && <>
        <Link className={registerLinkStyle} to="/jobs/new">Nueva obra</Link>
        <LaborRatesPanel key={JSON.stringify(sessionScope)} />
      </>}
      <JobList key={readKey} role={role} />
    </WorkspaceLayout>;
  }
  return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible} screen={{
    label: "Obra", description: "Consulta la ficha de la obra.",
  }}>
    <JobDetail key={readKey} id={id} userId={session.user.id} role={role} outletVisible={outletVisible} />
  </WorkspaceLayout>;
}
