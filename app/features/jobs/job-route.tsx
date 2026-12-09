import { useLocation, useOutletContext, useParams, type LoaderFunctionArgs, type ShouldRevalidateFunctionArgs } from "react-router";
import type { SessionView } from "../auth/session";
import { WorkspaceLayout } from "../navigation/workspace-layout";
import { canReadJobs, jobsTitle } from "./job-access";
import { JobList } from "./job-list";
import { parseJobId } from "./job-query";

export function loader({ params: { jobId, action } }: LoaderFunctionArgs) {
  if (action !== undefined || (jobId !== undefined && parseJobId(jobId) === undefined)) {
    throw new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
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
  const { pathname, key } = useLocation();
  const { jobId } = useParams();
  if (!session) throw new Response(null, { status: 404 });
  const role = session.user.role;
  if (jobId === undefined && role !== "warehouse") {
    return <WorkspaceLayout session={session} focusKey={key} screen={{
      label: jobsTitle(role)!, description: "Consulta las obras correspondientes a tu perfil.",
    }}>
      <JobList key={JSON.stringify([session.user.id, role, session.expiresAt, key])} role={role} />
    </WorkspaceLayout>;
  }
  const screen = canReadJobs(role)
    ? { label: "Obra", description: "La ficha de obra estará disponible en una próxima versión." }
    : undefined;
  return <WorkspaceLayout session={session} focusKey={pathname} screen={screen} />;
}
