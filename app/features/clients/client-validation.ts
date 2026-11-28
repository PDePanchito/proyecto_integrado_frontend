import type { ClientInput } from "./client";
import { normalizeRut, rutError, withoutControls } from "./rut";

export function validateClient(draft: ClientInput, contactOnly = false) {
  const value = structuredClone(draft);
  const errors: Record<string, string> = {};
  function text(path: string, raw: string | null, max: number, required = false) {
    const trimmed = raw?.trim() || null;
    if (raw && !withoutControls(raw)) errors[path] = "Revisa el formato de este campo.";
    else if (required && !trimmed) errors[path] = "Completa este campo.";
    else if (trimmed && trimmed.length > max) errors[path] = `Usa como máximo ${max} caracteres.`;
    return trimmed;
  }
  function rut(path: string, raw: string) {
    const error = rutError(raw);
    if (error) errors[path] = error;
    return normalizeRut(raw) ?? raw.trim();
  }
  value.contact.name = text("contact.name", value.contact.name, 150, true) ?? "";
  value.contact.email = text("contact.email", value.contact.email, 254);
  if (value.contact.email && !/^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/.test(value.contact.email))
    errors["contact.email"] = "Ingresa un correo electrónico válido.";
  const phone = value.contact.phone;
  value.contact.phone = phone?.replace(/\s/g, "") || null;
  if (phone && (!withoutControls(phone) || (value.contact.phone && !/^\+[1-9][0-9]{7,14}$/.test(value.contact.phone))))
    errors["contact.phone"] = "Ingresa un teléfono con código de país, por ejemplo +56 9 0000 0001.";
  if (!value.contact.email && !value.contact.phone) errors["contact.email"] = "Ingresa un correo electrónico o un teléfono de contacto.";
  if (!contactOnly) {
    value.rut = rut("rut", value.rut);
    value.legalName = text("legalName", value.legalName, 200, true) ?? "";
    value.businessLine = text("businessLine", value.businessLine, 200, true) ?? "";
    for (const key of ["line", "commune", "region"] as const)
      value.address[key] = text(`address.${key}`, value.address[key], key === "line" ? 250 : 100, true) ?? "";
    value.address.postalCode = text("address.postalCode", value.address.postalCode, 20);
    value.paymentTerms = text("paymentTerms", value.paymentTerms, 500);
    if (value.representative) {
      value.representative.name = text("representative.name", value.representative.name, 150, true) ?? "";
      const raw = value.representative.rut;
      value.representative.rut = raw?.trim() || (raw && !withoutControls(raw)) ? rut("representative.rut", raw!) : null;
    }
  }
  return { value, errors };
}
