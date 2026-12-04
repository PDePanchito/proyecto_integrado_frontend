export type JobId = number;
export type ClientId = number;
export type AccountId = number;
export type JobStatus = "en_proceso" | "finalizada";
export type AssignmentRole = "supervisor" | "technician";
export type JobReadRole = "management" | "finance" | "reader" | AssignmentRole;

export type JobClient = { id: ClientId; name: string };
export type AccountIdentity = { id: AccountId; displayName: string };
export type AssignableAccount<R extends AssignmentRole = AssignmentRole> = AccountIdentity & { role: R };
export type JobAssignment<R extends AssignmentRole = AssignmentRole> = AssignableAccount<R> & { isActive: boolean };

type JobDates = { startDate: string; endDate: string };
type JobMetadata = JobDates & { clientId: ClientId; name: string; location: string; description?: string | null };
export type CreateJobInput = JobMetadata & { jobCode: string; supervisorId: AccountId; technicianIds?: readonly AccountId[] };
export type UpdateJobInput = Partial<JobMetadata> & { version: number };
export type ReplaceJobAssignmentsInput = { version: number; supervisorId: AccountId; technicianIds: readonly AccountId[] };

export type AgendaItem = JobDates & {
  id: JobId; jobCode: string; name: string; client: JobClient; location: string; status: JobStatus;
};
type JobRecord = AgendaItem & { budget: null; version: number };
export type BasicJobSummary = JobRecord & { supervisor?: never };
export type SupervisedJobSummary = JobRecord & { supervisor: AccountIdentity };
export type JobSummary<R extends JobReadRole = JobReadRole> =
  R extends "management" | "supervisor" ? SupervisedJobSummary : BasicJobSummary;

type JobDetailFields = JobRecord & { description: string | null; closedAt: string | null; createdAt: string; updatedAt: string };
// Pass the current detail to verify the version for edits to non-date fields.
type JobUpdateSnapshot = JobDates & Partial<Pick<JobDetailFields, "name" | "description" | "location" | "client">>;
export type BasicJobDetail = JobDetailFields & { supervisor?: never; technicians?: never };
export type OperationalJobDetail = JobDetailFields & { supervisor: JobAssignment<"supervisor">; technicians: JobAssignment<"technician">[] };
export type JobDetail<R extends JobReadRole = JobReadRole> = R extends "finance" | "reader" ? BasicJobDetail : OperationalJobDetail;

export type Pagination = { limit: number; offset: number };
export type JobPage<T> = Pagination & { items: T[]; total: number };
export type DateFilters = { from?: string; to?: string };
type StatusFilters = DateFilters & Partial<Pagination> & { status: JobStatus };
export type JobFilters = StatusFilters & { q?: string; clientId?: ClientId; supervisorId?: AccountId; technicianId?: AccountId };
export type AgendaFilters = StatusFilters & { accountId?: AccountId };
export type AssignableAccountFilters<R extends AssignmentRole = AssignmentRole> = Partial<Pagination> & { role: R; q?: string };

export interface JobsApi {
  listJobs<R extends JobReadRole>(filters: JobFilters, role: R, signal: AbortSignal): Promise<JobPage<JobSummary<R>>>;
  getJob<R extends JobReadRole>(id: JobId, role: R, signal: AbortSignal): Promise<JobDetail<R>>;
  createJob(input: CreateJobInput, idempotencyKey: string, signal: AbortSignal): Promise<OperationalJobDetail>;
  updateJob(id: JobId, input: UpdateJobInput, signal: AbortSignal, current?: JobUpdateSnapshot): Promise<OperationalJobDetail>;
  replaceAssignments(id: JobId, input: ReplaceJobAssignmentsInput, signal: AbortSignal): Promise<OperationalJobDetail>;
  listAssignableAccounts<R extends AssignmentRole>(filters: AssignableAccountFilters<R>, signal: AbortSignal): Promise<JobPage<AssignableAccount<R>>>;
  listAgenda(filters: AgendaFilters, signal: AbortSignal): Promise<JobPage<AgendaItem>>;
}
