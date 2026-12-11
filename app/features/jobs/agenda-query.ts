import type { NavigationRole } from "../navigation/role-navigation";
import { parseAgendaFilters } from "./job-query";

export function agendaFields(role: NavigationRole) {
  return role === "management" ? ["from", "to", "accountId"] as const : ["from", "to"] as const;
}

export function readAgendaQuery(params: URLSearchParams, role: NavigationRole) {
  const parsed = parseAgendaFilters(params);
  const invalid = new Set(Object.keys(parsed.errors ?? {}).filter(field => field.startsWith("query."))
    .map(field => field.slice(6)));
  const allowed: readonly string[] = ["status", "page", ...agendaFields(role)];
  for (const name of params.keys()) if (!allowed.includes(name)) invalid.add(name);
  return { parsed, invalid };
}

export function agendaHref(params: URLSearchParams, page = 1) {
  const next = new URLSearchParams(params);
  next.delete("page");
  if (page > 1) next.set("page", String(page));
  const search = next.toString();
  return search ? `/agenda?${search}` : "/agenda";
}
