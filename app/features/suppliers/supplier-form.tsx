import { Button, FieldError, Label, ListBox, Select } from "@heroui/react";
import { useEffect, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { Link } from "react-router";
import { LabeledField } from "../../components/labeled-field";
import { SupplierFailure, saveSupplier, supplierError } from "./supplier-api";
import {
  bankAccountTypeLabels, bankAccountTypes, newSupplier, supplierDraft,
  type BankAccountType, type Supplier, type SupplierDraft, type SupplierFormMode,
} from "./supplier";
import { validateSupplier } from "./supplier-validation";

type Props = { supplier?: Supplier; mode?: SupplierFormMode; onSaved: (supplier: Supplier) => void };
export function SupplierForm({ supplier, mode = "create", onSaved }: Props) {
  const [draft, setDraft] = useState(() => supplier ? supplierDraft(supplier) : newSupplier());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const locked = busy || stale;
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { if (failure) notice.current?.focus(); }, [failure]);
  function change(update: (value: SupplierDraft) => void) {
    setDraft(previous => { const next = structuredClone(previous); update(next); return next; });
    setErrors({});
  }
  function field(path: string, label: string, value: string | null, update: (value: SupplierDraft, text: string) => void,
    required = true, hint?: string, extra?: Partial<ComponentProps<typeof LabeledField>>) {
    return <LabeledField name={path} label={label} value={value ?? ""} error={errors[path]} hint={hint} isRequired={required}
      validationBehavior="aria" isReadOnly={locked} onChange={text => change(next => update(next, text))}
      type={path.endsWith(".email") ? "email" : path.endsWith(".phone") ? "tel" : "text"} autoComplete="off" {...extra} />;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || stale) return;
    const checked = validateSupplier(draft, mode);
    setErrors(checked.errors);
    if (Object.keys(checked.errors).length) {
      const element = event.currentTarget.elements.namedItem(Object.keys(checked.errors)[0]);
      if (element instanceof HTMLElement) element.focus();
      return;
    }
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setFailure(undefined);
    try {
      const saved = await saveSupplier(checked.value, supplier, mode, controller.signal);
      if (!controller.signal.aborted) onSaved(saved);
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailure(error);
      if (error instanceof SupplierFailure) {
        setErrors(error.fields);
        if (error.code === "VERSION_CONFLICT") setStale(true);
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }
  const account = draft.bankAccount;
  const typeError = errors["bankAccount.accountType"];
  return <form noValidate onSubmit={submit} className="grid gap-6">
    {mode === "contact" && <p>Gerencia puede actualizar el contacto. Para modificar otros datos, solicita ayuda a Administración y Finanzas.</p>}
    {Object.keys(errors).length > 0 && <p role="alert" className="text-danger">Revisa los campos indicados antes de guardar.</p>}
    {mode !== "contact" && <>
      <fieldset disabled={locked} className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-lg font-semibold">Identificación</legend>
        {mode === "create" ? field("supplierCode", "Código del proveedor", draft.supplierCode, (v, t) => { v.supplierCode = t; }, true,
          "Letras, números, guion o guion bajo, por ejemplo PRV-01. No se puede cambiar después.")
          : <p className="sm:col-span-2">Código del proveedor: <strong>{draft.supplierCode}</strong> (no se puede cambiar).</p>}
        {field("rut", "RUT", draft.rut, (v, t) => { v.rut = t; }, true, "Con guion y dígito verificador, por ejemplo 66.666.666-6.")}
        {field("legalName", "Razón social", draft.legalName, (v, t) => { v.legalName = t; })}
        {field("businessLine", "Giro comercial", draft.businessLine, (v, t) => { v.businessLine = t; })}
      </fieldset>
      <fieldset disabled={locked} className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-lg font-semibold">Condiciones de pago</legend>
        {field("paymentDays", "Plazo de pago (días)", draft.paymentDays, (v, t) => { v.paymentDays = t; }, true,
          "Días de crédito desde la fecha de la factura. Usa 0 para pago al contado.", { inputMode: "numeric" })}
        {field("paymentTerms", "Condiciones de pago", draft.paymentTerms, (v, t) => { v.paymentTerms = t; }, false)}
      </fieldset>
    </>}
    <fieldset disabled={locked} className="grid gap-4 sm:grid-cols-2">
      <legend className="mb-3 text-lg font-semibold">Contacto</legend>
      <p className="text-sm text-muted sm:col-span-2">Ingresa un nombre y al menos un correo electrónico o teléfono.</p>
      {field("contact.name", "Nombre del contacto", draft.contact.name, (v, t) => { v.contact.name = t; })}
      {field("contact.email", "Correo electrónico", draft.contact.email, (v, t) => { v.contact.email = t; }, false)}
      {field("contact.phone", "Teléfono", draft.contact.phone, (v, t) => { v.contact.phone = t; }, false, "Incluye el código de país, por ejemplo +56 9 0000 0001.")}
    </fieldset>
    {mode !== "contact" && account !== undefined && <fieldset disabled={locked} className="grid gap-3">
      <legend className="mb-3 text-lg font-semibold">Datos bancarios (opcional)</legend>
      <p className="text-sm text-muted">Solo Administración y Finanzas ve estos datos. El número de cuenta se guarda cifrado.</p>
      {account ? <>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("bankAccount.bank", "Banco", account.bank, (v, t) => { v.bankAccount!.bank = t; })}
          <Select fullWidth name="bankAccount.accountType" placeholder="Selecciona el tipo" isRequired validationBehavior="aria"
            value={account.accountType || null} isInvalid={Boolean(typeError)} isDisabled={locked}
            onChange={key => change(v => { v.bankAccount!.accountType = key === null ? "" : String(key) as BankAccountType; })}>
            <Label>Tipo de cuenta</Label>
            <Select.Trigger className="min-h-11 border border-(--field-border)">
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            {typeError && <FieldError>{typeError}</FieldError>}
            <Select.Popover>
              <ListBox>
                {bankAccountTypes.map(type => <ListBox.Item key={type} id={type} textValue={bankAccountTypeLabels[type]}>
                  {bankAccountTypeLabels[type]}
                  <ListBox.ItemIndicator />
                </ListBox.Item>)}
              </ListBox>
            </Select.Popover>
          </Select>
          {field("bankAccount.accountNumber", "Número de cuenta", account.accountNumber, (v, t) => { v.bankAccount!.accountNumber = t; }, true,
            "Números, letras o guiones, entre 4 y 30 caracteres.")}
        </div>
        <Button className="min-h-11 justify-self-start" variant="ghost" isDisabled={locked}
          onPress={() => change(v => { v.bankAccount = null; })}>Quitar cuenta bancaria</Button>
      </> : <Button className="min-h-11 justify-self-start" variant="secondary" isDisabled={locked}
        onPress={() => change(v => { v.bankAccount = { bank: "", accountType: "", accountNumber: "" }; })}>Agregar cuenta bancaria</Button>}
    </fieldset>}
    {failure !== undefined && <div role="alert" ref={notice} tabIndex={-1} className="rounded-xl border border-danger p-4">
      <p>{supplierError(failure)}</p>
      {stale && supplier && <a className="mt-3 inline-flex min-h-11 items-center text-accent underline"
        target="_blank" rel="noreferrer" href={`/suppliers/${supplier.id}`}>Abrir versión actual en otra pestaña</a>}
    </div>}
    <div className="flex flex-wrap items-center gap-4">
      <Button type="submit" className="min-h-11" isDisabled={locked}>{busy ? "Guardando…" : "Guardar proveedor"}</Button>
      <Link className="inline-flex min-h-11 items-center text-accent underline" to={supplier ? `/suppliers/${supplier.id}` : "/suppliers"}>Cancelar</Link>
    </div>
  </form>;
}
