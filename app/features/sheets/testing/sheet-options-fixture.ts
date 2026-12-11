import type { SheetOptions } from "../sheet-options";

// Synthetic enabled catalog for local UI tests only; production has no enabled type yet.
export function sheetOptionsFixture(): SheetOptions {
  return { catalogVersion: 1, units: ["UN", "M"], serviceTypes: [
    { id: "demo-service", label: "Servicio de prueba", checklistVersion: 1, enabledInProduction: true,
      checklist: [{ id: "safety", label: "Revisé la seguridad de prueba", required: true }, { id: "cleanup", label: "Limpié el área de prueba", required: false }] },
    { id: "disabled-service", label: "Servicio deshabilitado", checklistVersion: 1, enabledInProduction: false, checklist: [] },
  ], materials: { items: [{ id: 101, itemCode: "DEMO-001", name: "Cable de prueba", unit: "UN" },
    { id: 102, itemCode: "DEMO-002", name: "Tubo de prueba", unit: "M" }], total: 2, limit: 20, offset: 0 } };
}
