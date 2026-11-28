export type ClientInput = {
  rut: string; legalName: string; businessLine: string;
  address: { line: string; commune: string; region: string; postalCode: string | null };
  contact: { name: string; email: string | null; phone: string | null };
  representative: { name: string; rut: string | null } | null;
  paymentTerms: string | null;
};
export type Client = ClientInput & { id: number; partyId: number; version: number; createdAt: string; updatedAt: string };
export type ClientPage = { items: Client[]; total: number; limit: number; offset: number };
export const pageSize = 20;
export const maxInteger = 2147483647;
export const clientPermissions = (role?: string) => ({ read: role === "finance" || role === "management", full: role === "finance" });
export function newClient(): ClientInput {
  return { rut: "", legalName: "", businessLine: "", address: { line: "", commune: "", region: "", postalCode: null },
    contact: { name: "", email: null, phone: null }, representative: null, paymentTerms: null };
}
export function clientInput({ rut, legalName, businessLine, address, contact, representative, paymentTerms }: ClientInput): ClientInput {
  return { rut, legalName, businessLine, paymentTerms,
    address: { line: address.line, commune: address.commune, region: address.region, postalCode: address.postalCode },
    contact: { name: contact.name, email: contact.email, phone: contact.phone },
    representative: representative ? { name: representative.name, rut: representative.rut } : null };
}
