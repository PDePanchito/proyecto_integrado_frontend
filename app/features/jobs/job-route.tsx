import { useContext } from "react";
import { data, useLocation, useOutletContext, useParams, type LoaderFunctionArgs, type ShouldRevalidateFunctionArgs } from "react-router";
import { SessionReadContext } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import { WorkspaceLayout } from "../navigation/workspace-layout";
import { jobsTitle } from "./job-access";
import { JobDetail } from "./job-detail";
import { JobList } from "./job-list";
import { parseJobId } from "./job-query";

export function loader({ params: { jobId, action } }: LoaderFunctionArgs) {
  const notFound = { status: 404, headers: { "Cache-Control": "private, no-store" } };
  if (action !== undefined || jobId === "new") throw new Response(null, notFound);
  // Preserve the HTTP 404 without bypassing the session or the detail's unavailable state.
  if (jobId !== undefined && parseJobId(jobId) === undefined) return data(null, notFound);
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
  const { jobId } = useParams();
  if (!session) throw new Response(null, { status: 404 });
  const role = session.user.role;
  const readKey = JSON.stringify([session.user.id, role, session.expiresAt, key]);
  if (role === "warehouse") return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible} screen={undefined} />;
  if (jobId === undefined) {
    return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible} screen={{
      label: jobsTitle(role)!, description: "Consulta las obras correspondientes a tu perfil.",
    }}>
      <JobList key={readKey} role={role} />
    </WorkspaceLayout>;
  }
  const id = parseJobId(jobId);
  // Malformed IDs focus the unavailable state instead of the page heading.
  return <WorkspaceLayout session={session} focusKey={readKey} focusHeading={outletVisible && id !== undefined} screen={{
    label: "Obra", description: "Consulta la ficha de la obra.",
  }}>
    <JobDetail key={readKey} id={id} role={role} outletVisible={outletVisible} />
  </WorkspaceLayout>;
}
