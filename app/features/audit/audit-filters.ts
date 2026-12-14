import { parseDate, toZoned, type CalendarDate } from "@internationalized/date";
import type { AuditFilterQuery } from "./audit-api";

export type AuditFilters = {
  from: string;
  to: string;
  actor: string;
  module: string;
  action: string;
  movementType: string;
  entity: string;
  recordId: string;
};
export type FilterErrors = Partial<Record<"from" | "to" | "recordId", string>>;

export const anyValue = "all";
export const accountLockFilter = { module: "auth", action: "auth.account_locked" } as const;
export const emptyFilters: AuditFilters = {
  from: "", to: "", actor: anyValue, module: anyValue, action: anyValue, movementType: anyValue, entity: anyValue, recordId: "",
};

const actionsByModule = {
  inventory: [
    "warehouse.create", "movement.create", "reversal.request", "reversal.authorize", "reversal.reject",
    "count.create", "count.authorize", "count.reject",
  ],
  items: ["item.create", "item.update"],
  clients: ["client.create", "client.update", "client.contact.update", "client.delete"],
  suppliers: ["supplier.create", "supplier.update", "supplier.contact.update"],
  jobs: ["job.create", "job.update", "job.assign"],
  costing: ["job.close", "labor_rate.create"],
  files: ["file.upload", "file.attach", "file.delete"],
  service_sheets: [
    "service_sheet.create", "service_sheet.update", "service_sheet.correct", "service_sheet.submit", "service_sheet.approve",
  ],
  auth: ["auth.login_succeeded", "auth.login_failed", "auth.logout", "auth.account_locked", "auth.session_expired",
    "auth.account_deactivate", "auth.account_reactivate", "auth.account_change_denied",
    "auth.password_recovery_issued", "auth.password_recovery_completed"],
  budgets: ["budget.create", "budget.revise", "budget.update", "budget.send", "budget.approve", "budget.reject", "budget.link"],
  receivables: ["receivable.create", "receivable.payment"],
  purchase_orders: ["purchase_order.create"],
  payables: ["payable.create", "payable.payment"],
} as const;
// Closing a job is a costing action on a job record, so `job` belongs to both modules.
const entitiesByModule = {
  inventory: ["warehouse", "movement", "reversal_request", "count"],
  items: ["item"],
  clients: ["client"],
  suppliers: ["supplier"],
  jobs: ["job"],
  costing: ["job", "labor_rate"],
  files: ["file"],
  service_sheets: ["service_sheet"],
  auth: ["account"],
  budgets: ["budget"],
  receivables: ["receivable"],
  purchase_orders: ["purchase_order"],
  payables: ["payable"],
} as const;
export const movementTypes = ["ingreso_compra", "egreso_obra", "devolucion_obra", "merma", "reversa", "ajuste_conteo"] as const;

type AuditModule = keyof typeof actionsByModule;
export const auditModules = Object.keys(actionsByModule) as AuditModule[];
const isModule = (value: string): value is AuditModule => Object.hasOwn(actionsByModule, value);
const byModule = (lists: Record<AuditModule, readonly string[]>, module: string): readonly string[] =>
  isModule(module) ? lists[module] : [...new Set(auditModules.flatMap(key => lists[key]))];
export const actionsFor = (module: string) => byModule(actionsByModule, module);
export const entitiesFor = (module: string) => byModule(entitiesByModule, module);

// Keeps the draft consistent: a module narrows its actions and record types, and only movements have a type.
export function updateFilters(current: AuditFilters, change: Partial<AuditFilters>): AuditFilters {
  const next = { ...current, ...change };
  if (next.action !== anyValue && !actionsFor(next.module).includes(next.action)) next.action = anyValue;
  if (next.entity !== anyValue && !entitiesFor(next.module).includes(next.entity)) next.entity = anyValue;
  if (next.action !== "movement.create") next.movementType = anyValue;
  return next;
}

export const auditTimeZone = "America/Santiago";
const maxRecordId = 2_147_483_647;

function calendarDay(value: string): CalendarDate | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  try {
    const day = parseDate(value);
    return day.toString() === value ? day : undefined;
  } catch {
    return undefined;
  }
}

// Local midnight in Chile; on the September change, when midnight does not exist, it is the first valid instant.
const localMidnight = (day: CalendarDate) => toZoned(day, auditTimeZone).toAbsoluteString().replace(/\.\d+Z$/, "Z");

export function filterQuery(filters: AuditFilters): { query: AuditFilterQuery; errors?: undefined } | { errors: FilterErrors } {
  const errors: FilterErrors = {};
  const query: AuditFilterQuery = {};
  const from = calendarDay(filters.from);
  const to = calendarDay(filters.to);
  if (filters.from && !from) errors.from = "Revisa el formato de la fecha.";
  if (filters.to && !to) errors.to = "Revisa el formato de la fecha.";
  if (from && to && to.compare(from) < 0) errors.to = "La fecha final debe ser igual o posterior a la inicial.";
  if (from) query.from = localMidnight(from);
  // "Hasta" includes the whole day, and the API end is exclusive: send the next local midnight.
  if (to) query.to = localMidnight(to.add({ days: 1 }));
  if (filters.actor !== anyValue) query.actor = filters.actor;
  if (filters.module !== anyValue) query.module = filters.module;
  if (filters.action !== anyValue) query.action = filters.action;
  if (filters.action === "movement.create" && filters.movementType !== anyValue) query.movementType = filters.movementType;
  if (filters.entity !== anyValue) query.entity = filters.entity;

  const record = filters.recordId.trim();
  if (record) {
    const match = /^(MOV-)?(\d{1,10})$/i.exec(record);
    const id = Number(match?.[2]);
    if (filters.entity === anyValue) errors.recordId = "Selecciona el tipo de registro para buscar por número.";
    else if (!match || (match[1] && filters.entity !== "movement") || id < 1 || id > maxRecordId)
      errors.recordId = "Escribe un número válido, por ejemplo 41 (o MOV-403 para movimientos).";
    else query.recordId = String(id);
  }
  return Object.keys(errors).length ? { errors } : { query };
}
