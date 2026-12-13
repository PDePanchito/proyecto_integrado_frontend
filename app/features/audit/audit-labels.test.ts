import { expect, it } from "vitest";
import type { AuditEvent } from "./audit-api";
import { actorName, describeEvent } from "./audit-labels";

const event = (change: Partial<AuditEvent>): AuditEvent => ({
  id: "00000000-0000-4000-8000-000000000001", occurredAt: "2026-11-26T21:27:05.000Z",
  actor: { kind: "user", id: 12, displayName: "Bodega Demo" }, module: "inventory", action: "warehouse.create",
  entity: "warehouse", outcome: "success", record: null, related: [], details: {}, ...change,
});

it("explains a rejected attempt without inventing an affected record", () => {
  expect(describeEvent(event({ outcome: "failure", details: { reason: "permission_denied" } }))).toEqual({
    operation: "Creación de bodega", variant: undefined, failure: "Intento rechazado", record: undefined,
    details: [["Motivo", "Sin permiso"]],
  });
});

it("names both movements of an authorized reversal", () => {
  const view = describeEvent(event({
    action: "reversal.authorize", entity: "reversal_request", record: { kind: "reversal_request", id: 8, label: null },
    related: [{ kind: "movement", id: 403, label: "MOV-403" }, { kind: "movement", id: 411, label: "MOV-411" }],
    details: { movementId: 403, status: "authorized", reversalMovementId: 411 },
  }));
  expect(view.record).toEqual({ kind: "Solicitud de reversa", text: "N.º 8" });
  expect(view.details).toEqual([["Movimiento", "MOV-403"], ["Movimiento de reversa", "MOV-411"]]);
});

it("describes a count closed without differences", () => {
  const view = describeEvent(event({
    action: "count.create", entity: "count", record: { kind: "count", id: 9, label: null },
    related: [{ kind: "warehouse", id: 1, label: "Bodega Central" }, { kind: "item", id: 3, label: null }],
    details: { warehouseId: 1, itemId: 3, status: "closed" },
  }));
  expect(view.details).toEqual([["Bodega", "Bodega Central"], ["Artículo", "N.º 3"], ["Resultado", "Sin diferencias, conteo cerrado"]]);
});

it("uses the job ID when a budget event has no resolved job code", () => {
  const view = describeEvent(event({
    module: "budgets", action: "budget.revise", entity: "budget", record: { kind: "budget", id: 17, label: null },
    related: [{ kind: "job", id: 32, label: "OBR-002" }], details: { jobId: 31, versionId: 502 },
  }));
  expect(view.details).toEqual([["Obra", "N.º 31"], ["ID de versión", "502"]]);
});

it("shows only allowlisted details and names unknown client fields generically", () => {
  const view = describeEvent(event({
    module: "clients", action: "client.contact.update", entity: "client", record: { kind: "client", id: 41, label: null },
    details: { partyId: 41, versionBefore: 3, versionAfter: 4, changedFields: ["contact.phone", "contact.secret", "contact.secret2"], token: "abc" },
  }));
  expect(view.details).toEqual([["Campos modificados", "Teléfono de contacto, Otro campo"], ["Versión", "de 3 a 4"]]);
  expect(JSON.stringify(view)).not.toMatch(/abc|secret/);
});

it("names changed item fields without their values", () => {
  const item = (action: string, details: Record<string, unknown>) => describeEvent(event({
    module: "items", action, entity: "item", record: { kind: "item", id: 101, label: "ART-001" }, details,
  }));
  expect(item("item.create", { version: 1 })).toEqual({
    operation: "Artículo creado", variant: undefined, failure: undefined, record: { kind: "Artículo", text: "ART-001" },
    details: [["Versión", "1"]],
  });
  const update = item("item.update", {
    versionBefore: 2, versionAfter: 3, changedFields: ["currentListPrice", "minimumStock", "barcode"], currentListPrice: 15990,
  });
  expect(update).toMatchObject({
    operation: "Artículo actualizado",
    details: [["Campos modificados", "Precio de lista, Stock mínimo, Otro campo"], ["Versión", "de 2 a 3"]],
  });
  expect(JSON.stringify(update)).not.toMatch(/15990|barcode/);
});

it("names changed supplier fields and a bank account change without exposing bank data", () => {
  const supplier = (action: string, details: Record<string, unknown>) => describeEvent(event({
    module: "suppliers", action, entity: "supplier", record: { kind: "supplier", id: 7, label: null }, details,
  }));
  expect(supplier("supplier.create", { partyId: 7, version: 1 })).toEqual({
    operation: "Proveedor creado", variant: undefined, failure: undefined, record: { kind: "Proveedor", text: "N.º 7" },
    details: [["Versión", "1"]],
  });
  expect(supplier("supplier.update", {
    partyId: 7, versionBefore: 1, versionAfter: 2, changedFields: ["paymentDays", "isActive"], bankAccountChanged: false,
  })).toMatchObject({
    operation: "Proveedor actualizado", details: [["Campos modificados", "Plazo de pago, Estado"], ["Versión", "de 1 a 2"]],
  });
  const bankOnly = supplier("supplier.update", {
    partyId: 7, versionBefore: 2, versionAfter: 3, changedFields: [], bankAccountChanged: true, accountNumber: "DEMO-0000-0001",
  });
  expect(bankOnly.details).toEqual([["Campos modificados", "Cuenta bancaria"], ["Versión", "de 2 a 3"]]);
  expect(JSON.stringify(bankOnly)).not.toMatch(/DEMO-0000/);
  expect(supplier("supplier.contact.update", {
    partyId: 7, versionBefore: 3, versionAfter: 4, changedFields: ["contact.email", "contact.phone"],
  })).toMatchObject({
    operation: "Contacto de proveedor actualizado",
    details: [["Campos modificados", "Correo de contacto, Teléfono de contacto"], ["Versión", "de 3 a 4"]],
  });
});
it("keeps an unrecognized operation visible without exposing its details", () => {
  expect(describeEvent(event({ action: "payment.create", details: { amount: 1000 } })))
    .toMatchObject({ operation: "Operación no reconocida", details: [] });
});

it("names people, unavailable accounts and the system differently", () => {
  expect(actorName({ kind: "system" })).toBe("Sistema");
  expect(actorName({ kind: "user", id: 7, displayName: "Gerencia Demo" })).toBe("Gerencia Demo");
  expect(actorName({ kind: "user", id: 7, displayName: null })).toBe("Cuenta 7");
});

const team = [{ kind: "account", id: 21, label: "Supervisor Demo" }, { kind: "account", id: 24, label: "Técnica Demo" },
  { kind: "account", id: 25, label: null }];
const job = { kind: "job", id: 31, label: "OBR-001" };

it("names the client and the team of a new job", () => {
  const view = describeEvent(event({
    module: "jobs", action: "job.create", entity: "job", record: job,
    related: [{ kind: "client", id: 41, label: null }, ...team],
    details: { clientId: 41, supervisorId: 21, technicianIds: [24, 25], name: "Obra privada" },
  }));
  expect(view).toEqual({
    operation: "Obra creada", variant: undefined, failure: undefined, record: { kind: "Obra", text: "OBR-001" },
    details: [["Cliente", "N.º 41"], ["Supervisor", "Supervisor Demo"], ["Técnicos", "Técnica Demo, Cuenta 25"]],
  });
});

it("says whether a job edit or assignment changed the client or supervisor", () => {
  const update = (before: number, after: number) => describeEvent(event({
    module: "jobs", action: "job.update", entity: "job", record: job,
    related: [{ kind: "client", id: before, label: null }, { kind: "client", id: after, label: null }],
    details: { clientIdBefore: before, clientIdAfter: after },
  })).details;
  expect(update(41, 41)).toEqual([["Cliente", "N.º 41 (sin cambio)"]]);
  expect(update(41, 42)).toEqual([["Cliente", "de N.º 41 a N.º 42"]]);
  const twin = { kind: "account", id: 22, label: "Supervisor Demo" };
  expect(describeEvent(event({
    module: "jobs", action: "job.assign", entity: "job", record: job, related: [...team, twin],
    details: { supervisorIdBefore: 21, supervisorIdAfter: 22, addedTechnicianIds: [25], removedTechnicianIds: [24] },
  })).details).toEqual([
    ["Supervisor", "de Supervisor Demo a Supervisor Demo"], ["Técnicos agregados", "Cuenta 25"], ["Técnicos retirados", "Técnica Demo"],
  ]);
});

it("describes job closures and labor rates without amounts", () => {
  const close = describeEvent(event({
    module: "costing", action: "job.close", entity: "job", record: job, details: { status: "finalizada", snapshotVersion: 1 },
  }));
  expect(close).toMatchObject({ operation: "Obra finalizada", record: { kind: "Obra", text: "OBR-001" }, details: [["Estado", "Finalizada"]] });
  const rate = describeEvent(event({
    module: "costing", action: "labor_rate.create", entity: "labor_rate", record: { kind: "labor_rate", id: 3, label: null },
    details: { hourlyRate: 15000, reason: "Ajuste anual" },
  }));
  expect(rate).toMatchObject({
    operation: "Tarifa de mano de obra registrada", record: { kind: "Tarifa de mano de obra", text: "N.º 3" }, details: [],
  });
  expect(JSON.stringify(rate)).not.toMatch(/15000|Ajuste/);
});

it("describes uploaded, attached and deleted files by type, size, job and reason", () => {
  const file = (action: string, details: Record<string, unknown>, related = [job]) => describeEvent(event({
    module: "files", action, entity: "file", record: { kind: "file", id: 57, label: null }, related, details,
  }));
  expect(file("file.upload", {
    jobId: 31, sheetId: null, kind: "signature", slot: "signature", contentType: "image/png", byteSize: 1536, storageKey: "b5/x",
  })).toMatchObject({
    operation: "Archivo subido", record: { kind: "Archivo", text: "N.º 57" },
    details: [["Tipo", "Firma"], ["Tamaño", "1,5 KB"], ["Obra", "OBR-001"]],
  });
  expect(file("file.upload", { jobId: null, sheetId: null, kind: "document", slot: "document", byteSize: 3 * 1024 * 1024 }, []).details)
    .toEqual([["Tipo", "Documento PDF"], ["Tamaño", "3 MB"]]);
  expect(file("file.attach", { jobId: 31, sheetId: 501, slot: "before" }).details)
    .toEqual([["Tipo", "Foto antes"], ["Obra", "OBR-001"], ["ID de versión", "501"]]);
  expect(file("file.delete", { jobId: 31, sheetId: null, reason: "author" }).details)
    .toEqual([["Obra", "OBR-001"], ["Motivo", "Eliminado por quien lo subió"]]);
  expect(file("file.delete", { jobId: null, sheetId: null, reason: "orphan_expired" }, []).details)
    .toEqual([["Motivo", "Vencido sin asociar a una obra (24 horas)"]]);
});

it("describes service sheet drafts, corrections and automatic approval without the approval event ID", () => {
  const sheet = (action: string, details: Record<string, unknown>, change: Partial<AuditEvent> = {}) => describeEvent(event({
    module: "service_sheets", action, entity: "service_sheet", record: { kind: "service_sheet", id: 71, label: null },
    related: [job], details, ...change,
  }));
  // versionId is the record ID, not the sheet's sequence number: the first version of a sheet
  // can have ID 501, so it must read "ID de versión: 501", never "Versión N.º 501".
  const firstVersion = sheet("service_sheet.create", { jobId: 31, versionId: 501 });
  expect(firstVersion).toEqual({
    operation: "Hoja de servicio creada", variant: undefined, failure: undefined,
    record: { kind: "Hoja de servicio", text: "N.º 71" }, details: [["Obra", "OBR-001"], ["ID de versión", "501"]],
  });
  expect(JSON.stringify(firstVersion)).not.toMatch(/Versión N\.º 501/);
  expect(sheet("service_sheet.update", { jobId: 31, versionId: 501, versionBefore: 1, versionAfter: 2 })).toMatchObject({
    operation: "Hoja de servicio actualizada", details: [["Obra", "OBR-001"], ["ID de versión", "501"], ["Revisión", "de 1 a 2"]],
  });
  const correction = sheet("service_sheet.correct", { jobId: 31, versionId: 502, replacesVersionId: 501 });
  expect(correction).toMatchObject({
    operation: "Corrección de hoja de servicio creada",
    details: [["Obra", "OBR-001"], ["ID de versión", "502"], ["Reemplaza a", "ID de versión 501"]],
  });
  expect(JSON.stringify(correction)).not.toMatch(/Versión N\.º 501/);
  expect(sheet("service_sheet.submit", { jobId: 31, versionId: 502 })).toMatchObject({
    operation: "Hoja de servicio enviada", details: [["Obra", "OBR-001"], ["ID de versión", "502"]],
  });
  const approval = sheet("service_sheet.approve",
    { jobId: 31, versionId: 502, submissionEventId: "00000000-0000-4000-8000-000000000009" }, { actor: { kind: "system" } });
  expect(approval).toMatchObject({
    operation: "Hoja de servicio aprobada",
    details: [["Obra", "OBR-001"], ["ID de versión", "502"], ["Origen", "Automática al enviar la hoja"]],
  });
  expect(actorName({ kind: "system" })).toBe("Sistema");
  expect(JSON.stringify(approval)).not.toMatch(/000000000009/);
  expect(sheet("service_sheet.create", { jobId: 31, versionId: 0 }, { related: [] }).details).toEqual([["Obra", "N.º 31"]]);
});

it("names the supplier and the number of items of a registered purchase order", () => {
  const view = describeEvent(event({
    module: "purchase_orders", action: "purchase_order.create", entity: "purchase_order",
    record: { kind: "purchase_order", id: 7, label: null }, related: [{ kind: "supplier", id: 21, label: null }],
    details: { supplierId: 21, lineCount: 2 },
  }));
  expect(view).toEqual({
    operation: "Orden de compra registrada", variant: undefined, failure: undefined,
    record: { kind: "Orden de compra", text: "N.º 7" }, details: [["Proveedor", "N.º 21"], ["Artículos", "2"]],
  });
});
