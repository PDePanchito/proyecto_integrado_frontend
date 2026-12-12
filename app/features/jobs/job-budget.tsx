import { lazy, Suspense, useCallback } from "react";
import { Link, useLocation } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { createJobsApi } from "./job-api";
import { jobError } from "./job-errors";
import { registerLinkStyle } from "./job-pagination";
import { useJobRead } from "./use-job-read";

const jobs = createJobsApi();
const BudgetWorkspace = lazy(async () => ({ default: (await import("../quotes/budget-workspace")).BudgetWorkspace }));
const describeError = (error: unknown) => ({ feedback: jobError(error, "read") });

export function JobBudget({ id }: { id: number }) {
  const { state } = useLocation();
  const request = useCallback((signal: AbortSignal) => jobs.getJob(id, "finance", signal), [id]);
  const { read, retry } = useJobRead(request, describeError);
  const job = read.state === "ready" ? read.result : undefined;
  const retainWorkspace = read.state !== "error" || read.feedback.recovery === "retry";
  return <div className="mt-4 grid min-w-0 gap-4">
    <Link className={`${registerLinkStyle} w-fit`} state={state} to={`/jobs/${id}`}>Volver a la obra</Link>
    {read.state === "error" && <CollectionFeedback state="error" message={read.feedback.message}
      onRetry={retainWorkspace ? retry : undefined} />}
    {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando la obra…" />}
    {job && <div className="break-words">
      <h2 className="text-lg font-semibold">{job.jobCode} · {job.name}</h2>
      <p className="text-muted">{job.client.name}</p>
    </div>}
    {retainWorkspace && <Suspense fallback={job ? <CollectionFeedback state="loading" message="Cargando el presupuesto…" /> : null}>
      <BudgetWorkspace key={id} job={job} />
    </Suspense>}
  </div>;
}
