import type { Supplier } from "./supplier";

// V1 synthetic data (PRV-01 / TER-03); not a real company or account.
export const supplierFixture: Supplier = {
  id: 21, partyId: 17, supplierCode: "PRV-01", rut: "66666666-6", legalName: "Refrigeración Sur Demo SpA",
  businessLine: "Venta de insumos de frío (ficticio)",
  contact: { name: "Contacto Compras Demo", email: "compras@refrigeracion-sur.example", phone: "+56900000001" },
  paymentDays: 30, paymentTerms: null, bankAccount: { bank: "Banco Demo", accountType: "corriente", accountNumber: "DEMO-0000-0001" },
  isActive: true, version: 1, createdAt: "2026-12-06T12:00:00.000Z", updatedAt: "2026-12-06T12:00:00.000Z",
};
// Management and Warehouse responses do not contain the bankAccount key at all.
export const supplierWithoutBankFixture = Object.fromEntries(
  Object.entries(supplierFixture).filter(([key]) => key !== "bankAccount"),
) as Supplier;
