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

it("shows only allowlisted details and names unknown client fields generically", () => {
  const view = describeEvent(event({
    module: "clients", action: "client.contact.update", entity: "client", record: { kind: "client", id: 41, label: null },
    details: { partyId: 41, versionBefore: 3, versionAfter: 4, changedFields: ["contact.phone", "contact.secret", "contact.secret2"], token: "abc" },
  }));
  expect(view.details).toEqual([["Campos modificados", "Teléfono de contacto, Otro campo"], ["Versión", "de 3 a 4"]]);
  expect(JSON.stringify(view)).not.toMatch(/abc|secret/);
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
