import { useLocation, useOutletContext, useParams, type LoaderFunctionArgs } from "react-router";
import type { SessionView } from "../auth/session";
import { WorkspaceLayout } from "../navigation/workspace-layout";
import { canReadJobs, jobsTitle } from "./job-access";
import { parseJobId } from "./job-query";

export function loader({ params: { jobId, action } }: LoaderFunctionArgs) {
  if (action !== undefined || (jobId !== undefined && parseJobId(jobId) === undefined)) {
    throw new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  return null;
}

export default function JobRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const { pathname } = useLocation();
  const { jobId } = useParams();
  if (!session) throw new Response(null, { status: 404 });
  const role = session.user.role;
  const detail = jobId !== undefined;
  const label = detail ? (canReadJobs(role) ? "Obra" : undefined) : jobsTitle(role);
  const description = detail ? "La ficha de obra estará disponible en una próxima versión."
    : "El registro de obras estará disponible en una próxima versión.";
  return <WorkspaceLayout session={session} focusKey={pathname} screen={label ? { label, description } : undefined} />;
}
