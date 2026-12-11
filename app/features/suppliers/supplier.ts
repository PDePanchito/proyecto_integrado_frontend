import type { ClientInput } from "../clients/client";

export const bankAccountTypes = ["corriente", "vista", "ahorro"] as const;
export type BankAccountType = (typeof bankAccountTypes)[number];
export const bankAccountTypeLabels: Record<BankAccountType, string> = {
  corriente: "Cuenta corriente", vista: "Cuenta vista", ahorro: "Cuenta de ahorro",
};
export type BankAccount = { bank: string; accountType: BankAccountType; accountNumber: string };
export type SupplierContact = ClientInput["contact"];
// bankAccount is undefined when the API omitted it (any role other than Finance): the form must not send it then.
export type SupplierInput = {
  supplierCode: string; rut: string; legalName: string; businessLine: string; contact: SupplierContact;
  paymentDays: number; paymentTerms: string | null; bankAccount?: BankAccount | null;
};
export type Supplier = SupplierInput & {
  id: number; partyId: number; isActive: boolean; version: number; createdAt: string; updatedAt: string;
};
export type SupplierPage = { items: Supplier[]; total: number; limit: number; offset: number };
export type BankAccountDraft = { bank: string; accountType: BankAccountType | ""; accountNumber: string };
export type SupplierDraft = Omit<SupplierInput, "paymentDays" | "bankAccount"> & {
  paymentDays: string; bankAccount?: BankAccountDraft | null;
};
export type SupplierFormMode = "create" | "edit" | "contact";

export const supplierPermissions = (role?: string) => ({
  read: role === "finance" || role === "management" || role === "warehouse",
  full: role === "finance",
  contact: role === "finance" || role === "management",
});
export function newSupplier(): SupplierDraft {
  return { supplierCode: "", rut: "", legalName: "", businessLine: "", contact: { name: "", email: null, phone: null },
    paymentDays: "", paymentTerms: null, bankAccount: null };
}
export function supplierDraft(supplier: Supplier): SupplierDraft {
  const { supplierCode, rut, legalName, businessLine, contact, paymentDays, paymentTerms, bankAccount } = supplier;
  return { supplierCode, rut, legalName, businessLine, paymentTerms, paymentDays: String(paymentDays),
    contact: { name: contact.name, email: contact.email, phone: contact.phone },
    ...(bankAccount !== undefined && { bankAccount: bankAccount && { ...bankAccount } }) };
}
export const sameBankAccount = (a: BankAccount | null, b: BankAccount | null) =>
  a === b || (a !== null && b !== null && a.bank === b.bank && a.accountType === b.accountType && a.accountNumber === b.accountNumber);
