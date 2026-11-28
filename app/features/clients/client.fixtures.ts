import { newClient, type Client } from "./client";

export const clientFixture: Client = {
  ...newClient(), id: 8, partyId: 5, version: 2, createdAt: "2026-11-26T12:00:00.000Z", updatedAt: "2026-11-26T12:05:00.000Z",
  rut: "77777777-7", legalName: "Empresa ficticia", businessLine: "Refrigeración",
  address: { line: "Calle sintética 1", region: "Ñuble", commune: "Chillán", postalCode: null },
  contact: { name: "Contacto ficticio", email: "prueba@example.test", phone: null },
};
