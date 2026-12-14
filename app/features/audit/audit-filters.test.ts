import { expect, it } from "vitest";
import { actionsFor, auditModules, emptyFilters, entitiesFor, filterQuery, updateFilters, type AuditFilters } from "./audit-filters";

const filters = (change: Partial<AuditFilters>): AuditFilters => ({ ...emptyFilters, ...change });
const recordError = "Escribe un número válido, por ejemplo 41 (o MOV-403 para movimientos).";

it.each([
  ["summer time (UTC-3)", "2026-11-01", "2026-11-26", "2026-11-01T03:00:00Z", "2026-11-27T03:00:00Z"],
  ["winter time (UTC-4)", "2026-07-15", "2026-07-15", "2026-07-15T04:00:00Z", "2026-07-16T04:00:00Z"],
  ["the September change, when local midnight does not exist", "2026-09-06", "2026-09-06", "2026-09-06T04:00:00Z", "2026-09-07T03:00:00Z"],
  ["the April change, when an hour repeats", "2026-04-04", "2026-04-04", "2026-04-04T03:00:00Z", "2026-04-05T04:00:00Z"],
])("sends whole Chilean days as an exclusive UTC range in %s", (_, from, to, expectedFrom, expectedTo) => {
  expect(filterQuery(filters({ from, to }))).toEqual({ query: { from: expectedFrom, to: expectedTo } });
});

it("rejects inverted ranges and impossible dates before querying", () => {
  expect(filterQuery(filters({ from: "2026-11-26", to: "2026-11-25" })))
    .toEqual({ errors: { to: "La fecha final debe ser igual o posterior a la inicial." } });
  expect(filterQuery(filters({ from: "2026-02-30" }))).toEqual({ errors: { from: "Revisa el formato de la fecha." } });
  expect(filterQuery(filters({ to: "26/11/2026" }))).toEqual({ errors: { to: "Revisa el formato de la fecha." } });
});

it("sends only the filters that narrow the search", () => {
  expect(filterQuery(emptyFilters)).toEqual({ query: {} });
  expect(filterQuery(filters({ actor: "system", module: "inventory", action: "count.authorize" })))
    .toEqual({ query: { actor: "system", module: "inventory", action: "count.authorize" } });
});

it.each([
  [{ entity: "client", recordId: " 41 " }, { entity: "client", recordId: "41" }],
  [{ entity: "movement", recordId: "MOV-403" }, { entity: "movement", recordId: "403" }],
  [{ entity: "movement", recordId: "mov-0403" }, { entity: "movement", recordId: "403" }],
])("normalizes the record number %j", (change, query) => {
  expect(filterQuery(filters(change))).toEqual({ query });
});

it.each([
  [{ recordId: "41" }, "Selecciona el tipo de registro para buscar por número."],
  [{ entity: "client", recordId: "MOV-41" }, recordError],
  [{ entity: "client", recordId: "0" }, recordError],
  [{ entity: "client", recordId: "2147483648" }, recordError],
  [{ entity: "client", recordId: "4,1" }, recordError],
])("rejects the record number %j", (change, message) => {
  expect(filterQuery(filters(change))).toEqual({ errors: { recordId: message } });
});

it("keeps actions, record types and movement types consistent with the module", () => {
  let draft = updateFilters(emptyFilters, { action: "movement.create", movementType: "egreso_obra", entity: "movement" });
  expect(draft).toMatchObject({ action: "movement.create", movementType: "egreso_obra", entity: "movement" });
  draft = updateFilters(draft, { module: "clients" });
  expect(draft).toMatchObject({ module: "clients", action: "all", movementType: "all", entity: "all" });
  draft = updateFilters(draft, { action: "client.update", entity: "client" });
  expect(updateFilters(draft, { module: "inventory" })).toMatchObject({ action: "all", entity: "all" });
  expect(filterQuery(updateFilters(emptyFilters, { action: "count.create", movementType: "merma" })))
    .toEqual({ query: { action: "count.create" } });
});

it("lists the actions and record types of every module once", () => {
  expect(auditModules).toEqual(["inventory", "items", "clients", "suppliers", "jobs", "costing", "files", "service_sheets", "auth", "budgets", "receivables", "purchase_orders", "payables"]);
  expect(actionsFor("items")).toEqual(["item.create", "item.update"]);
  expect(actionsFor("suppliers")).toEqual(["supplier.create", "supplier.update", "supplier.contact.update"]);
  expect(actionsFor("jobs")).toEqual(["job.create", "job.update", "job.assign"]);
  expect(actionsFor("costing")).toEqual(["job.close", "labor_rate.create"]);
  expect(actionsFor("files")).toEqual(["file.upload", "file.attach", "file.delete"]);
  expect(actionsFor("service_sheets")).toEqual([
    "service_sheet.create", "service_sheet.update", "service_sheet.correct", "service_sheet.submit", "service_sheet.approve",
  ]);
  expect(actionsFor("auth")).toContain("auth.account_locked");
  expect(actionsFor("budgets")).toEqual([
    "budget.create", "budget.revise", "budget.update", "budget.send", "budget.approve", "budget.reject", "budget.link",
  ]);
  expect(actionsFor("payables")).toEqual(["payable.create", "payable.payment"]);
  expect(actionsFor("receivables")).toEqual(["receivable.create", "receivable.payment"]);
  expect(actionsFor("purchase_orders")).toEqual(["purchase_order.create"]);
  expect(actionsFor("auth")).toEqual(expect.arrayContaining(["auth.password_recovery_issued", "auth.password_recovery_completed"]));
  expect(actionsFor("all")).toHaveLength(52);
  expect(entitiesFor("items")).toEqual(["item"]);
  expect(entitiesFor("suppliers")).toEqual(["supplier"]);
  expect(entitiesFor("costing")).toEqual(["job", "labor_rate"]);
  expect(entitiesFor("service_sheets")).toEqual(["service_sheet"]);
  expect(entitiesFor("auth")).toEqual(["account"]);
  expect(entitiesFor("budgets")).toEqual(["budget"]);
  expect(entitiesFor("payables")).toEqual(["payable"]);
  expect(entitiesFor("receivables")).toEqual(["receivable"]);
  expect(entitiesFor("purchase_orders")).toEqual(["purchase_order"]);
  expect(entitiesFor("all")).toEqual([
    "warehouse", "movement", "reversal_request", "count", "item", "client", "supplier", "job", "labor_rate", "file", "service_sheet", "account", "budget", "receivable", "purchase_order", "payable",
  ]);
});

it("filters a supplier's history by its record number", () => {
  const draft = updateFilters(emptyFilters, { module: "suppliers", action: "supplier.update", entity: "supplier", recordId: "7" });
  expect(filterQuery(draft)).toEqual({ query: { module: "suppliers", action: "supplier.update", entity: "supplier", recordId: "7" } });
  expect(updateFilters(draft, { module: "items" })).toMatchObject({ module: "items", action: "all", entity: "all" });
});

it("filters a service sheet's history by its record number", () => {
  const draft = updateFilters(emptyFilters, { module: "service_sheets", action: "service_sheet.correct", entity: "service_sheet", recordId: "71" });
  expect(filterQuery(draft)).toEqual({
    query: { module: "service_sheets", action: "service_sheet.correct", entity: "service_sheet", recordId: "71" },
  });
  expect(updateFilters(draft, { module: "files" })).toMatchObject({ module: "files", action: "all", entity: "all", recordId: "71" });
});

it("keeps the job record type when moving between the jobs and costing modules", () => {
  const draft = updateFilters(emptyFilters, { module: "jobs", action: "job.assign", entity: "job", recordId: "31" });
  expect(updateFilters(draft, { module: "costing" })).toMatchObject({ module: "costing", action: "all", entity: "job", recordId: "31" });
  expect(updateFilters(draft, { module: "files" })).toMatchObject({ module: "files", action: "all", entity: "all" });
});
