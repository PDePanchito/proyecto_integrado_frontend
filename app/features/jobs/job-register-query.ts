import type { JobReadRole, JobStatus } from "./job";
import { parseJobFilters } from "./job-query";

export const assignmentFields = ["supervisorId", "technicianId"] as const;
const fields = ["q", "clientId", "from", "to"] as const;

export function registerFields(role: JobReadRole) {
  return role === "management" ? [...fields, ...assignmentFields] : fields;
}

export function readRegisterQuery(params: URLSearchParams, role: JobReadRole) {
  const parsed = parseJobFilters(params);
  const invalid = new Set(Object.keys(parsed.errors ?? {}).filter(field => field.startsWith("query."))
    .map(field => field.slice("query.".length)));
  // The register uses numbered pages of a fixed size. Limit and offset are wire-only.
  const allowed = ["status", "page", ...registerFields(role)];
  for (const name of params.keys()) {
    if (!allowed.includes(name)) invalid.add(name);
  }
  return { parsed, invalid };
}

export function registerHref(params: URLSearchParams, page = 1, pathname = "/jobs") {
  const next = new URLSearchParams(params);
  next.delete("page");
  if (page > 1) next.set("page", String(page));
  const search = next.toString();
  return search ? `${pathname}?${search}` : pathname;
}

export function withoutFilters(params: URLSearchParams, names: Iterable<string>) {
  const next = new URLSearchParams(params);
  for (const name of names) next.delete(name);
  return next;
}

export function statusHref(params: URLSearchParams, status?: JobStatus, href = registerHref) {
  const next = withoutFilters(params, ["status"]);
  if (status) next.set("status", status);
  return href(next);
}
