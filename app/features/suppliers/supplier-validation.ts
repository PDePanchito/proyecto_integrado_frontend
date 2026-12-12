import { validateContact, validRut, validText } from "../clients/client-validation";
import { withoutControls } from "../clients/rut";
import { bankAccountTypes, type BankAccount, type SupplierDraft, type SupplierFormMode, type SupplierInput } from "./supplier";

export const supplierMessages = {
  supplierCode: "Usa letras, números, guion o guion bajo, sin espacios (por ejemplo PRV-01).",
  paymentDays: "Ingresa un número entero de días entre 0 y 365.",
  accountType: "Selecciona el tipo de cuenta.",
  accountNumber: "Ingresa el número de cuenta con números, letras o guiones (4 a 30 caracteres).",
};

export function validateSupplierSearch(raw: string): string | undefined {
  if (!withoutControls(raw)) return "Revisa el formato del texto de búsqueda.";
  if (raw.trim().length > 100) return "Usa un texto de búsqueda de hasta 100 caracteres.";
  return undefined;
}

// Mirrors the API rules so most mistakes are shown before sending; the API remains authoritative.
export function validateSupplier(draft: SupplierDraft, mode: SupplierFormMode = "create") {
  const errors: Record<string, string> = {};
  const text = (path: string, raw: string | null, max: number, required = false) => validText(errors, path, raw, max, required);
  let supplierCode = draft.supplierCode;
  if (mode === "create") {
    supplierCode = text("supplierCode", draft.supplierCode, 40, true)?.toUpperCase() ?? "";
    if (supplierCode && !errors.supplierCode && !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(supplierCode)) errors.supplierCode = supplierMessages.supplierCode;
  }
  const full = mode !== "contact";
  const rut = full ? validRut(errors, "rut", draft.rut) : draft.rut;
  const legalName = full ? text("legalName", draft.legalName, 200, true) ?? "" : draft.legalName;
  const businessLine = full ? text("businessLine", draft.businessLine, 200, true) ?? "" : draft.businessLine;
  const days = draft.paymentDays.trim();
  if (full && !days) errors.paymentDays = "Ingresa los días de plazo; usa 0 para pago al contado.";
  else if (full && (!/^\d{1,3}$/.test(days) || Number(days) > 365)) errors.paymentDays = supplierMessages.paymentDays;
  const paymentTerms = full ? text("paymentTerms", draft.paymentTerms, 500) : draft.paymentTerms;
  const contact = validateContact(draft.contact, errors);
  let bankAccount: BankAccount | null | undefined;
  if (full && draft.bankAccount) {
    const { accountType, accountNumber: raw } = draft.bankAccount;
    const bank = text("bankAccount.bank", draft.bankAccount.bank, 100, true) ?? "";
    if (!(bankAccountTypes as readonly string[]).includes(accountType)) errors["bankAccount.accountType"] = supplierMessages.accountType;
    const accountNumber = raw.replace(/\s/g, "").toUpperCase();
    if (!accountNumber && withoutControls(raw)) errors["bankAccount.accountNumber"] = "Completa este campo.";
    else if (!withoutControls(raw) || !/^[0-9A-Z][0-9A-Z-]{3,29}$/.test(accountNumber)) errors["bankAccount.accountNumber"] = supplierMessages.accountNumber;
    bankAccount = { bank, accountType: accountType as BankAccount["accountType"], accountNumber };
  } else if (full && draft.bankAccount === null) bankAccount = null;
  const value: SupplierInput = { supplierCode, rut, legalName, businessLine, contact, paymentDays: Number(days), paymentTerms,
    ...(bankAccount !== undefined && { bankAccount }) };
  return { value, errors };
}
