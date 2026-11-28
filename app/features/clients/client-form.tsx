import { Button } from "@heroui/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { LabeledField } from "../../components/labeled-field";
import { ClientFailure, clientError, saveClient } from "./client-api";
import { clientInput, newClient, type Client, type ClientInput } from "./client";
import { validateClient } from "./client-validation";

export function ClientForm({ client, contactOnly = false, onSaved }: { client?: Client; contactOnly?: boolean; onSaved: (client: Client) => void }) {
  const [draft, setDraft] = useState(() => client ? clientInput(client) : newClient());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { if (failure) notice.current?.focus(); }, [failure]);
  function change(update: (value: ClientInput) => void) {
    setDraft(previous => { const next = structuredClone(previous); update(next); return next; });
    setErrors({});
  }
  function field(path: string, label: string, value: string | null, update: (value: ClientInput, text: string) => void, required = true, hint?: string) {
    return <LabeledField name={path} label={label} value={value ?? ""} error={errors[path]} hint={hint} isRequired={required}
      validationBehavior="aria" isReadOnly={busy || stale} onChange={text => change(next => update(next, text))}
      type={path.endsWith(".email") ? "email" : path.endsWith(".phone") ? "tel" : "text"} autoComplete="off" />;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || stale) return;
    const checked = validateClient(draft, contactOnly);
    setErrors(checked.errors);
    if (Object.keys(checked.errors).length) {
      const element = event.currentTarget.elements.namedItem(Object.keys(checked.errors)[0]);
      if (element instanceof HTMLElement) element.focus();
      return;
    }
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setFailure(undefined);
    try {
      const saved = await saveClient(checked.value, client, contactOnly, controller.signal);
      if (!controller.signal.aborted) onSaved(saved);
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailure(error);
      if (error instanceof ClientFailure) {
        setErrors(error.fields);
        if (error.code === "VERSION_CONFLICT") setStale(true);
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }
  return <form noValidate onSubmit={submit} className="grid gap-6">
    {contactOnly && <p>Gerencia puede actualizar el contacto. Para modificar otros datos, solicita ayuda a Administración y Finanzas.</p>}
    {Object.keys(errors).length > 0 && <p role="alert" className="text-danger">Revisa los campos indicados antes de guardar.</p>}
    {!contactOnly && <fieldset disabled={busy || stale} className="grid gap-4 sm:grid-cols-2">
      <legend className="mb-3 text-lg font-semibold">Identificación y dirección</legend>
      {field("rut", "RUT", draft.rut, (v, t) => { v.rut = t; }, true, "Con guion y dígito verificador, por ejemplo 77.777.777-7.")}
      {field("legalName", "Razón social", draft.legalName, (v, t) => { v.legalName = t; })}
      {field("businessLine", "Giro comercial", draft.businessLine, (v, t) => { v.businessLine = t; })}
      {field("address.line", "Dirección", draft.address.line, (v, t) => { v.address.line = t; })}
      {field("address.commune", "Comuna", draft.address.commune, (v, t) => { v.address.commune = t; })}
      {field("address.region", "Región", draft.address.region, (v, t) => { v.address.region = t; })}
      {field("address.postalCode", "Código postal", draft.address.postalCode, (v, t) => { v.address.postalCode = t; }, false)}
      {field("paymentTerms", "Condiciones de pago", draft.paymentTerms, (v, t) => { v.paymentTerms = t; }, false)}
    </fieldset>}
    <fieldset disabled={busy || stale} className="grid gap-4 sm:grid-cols-2">
      <legend className="mb-3 text-lg font-semibold">Contacto</legend>
      <p className="text-sm text-muted sm:col-span-2">Ingresa un nombre y al menos un correo electrónico o teléfono.</p>
      {field("contact.name", "Nombre del contacto", draft.contact.name, (v, t) => { v.contact.name = t; })}
      {field("contact.email", "Correo electrónico", draft.contact.email, (v, t) => { v.contact.email = t; }, false)}
      {field("contact.phone", "Teléfono", draft.contact.phone, (v, t) => { v.contact.phone = t; }, false, "Incluye el código de país, por ejemplo +56 9 0000 0001.")}
    </fieldset>
    {!contactOnly && <fieldset disabled={busy || stale} className="grid gap-3">
      <legend className="mb-3 text-lg font-semibold">Representante legal (opcional)</legend>
      {draft.representative ? <>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("representative.name", "Nombre del representante", draft.representative.name, (v, t) => { v.representative!.name = t; })}
          {field("representative.rut", "RUT del representante", draft.representative.rut, (v, t) => { v.representative!.rut = t; }, false)}
        </div>
        <Button className="min-h-11 justify-self-start" variant="ghost" isDisabled={busy || stale}
          onPress={() => change(v => { v.representative = null; })}>Quitar representante</Button>
      </> : <Button className="min-h-11 justify-self-start" variant="secondary" isDisabled={busy || stale}
        onPress={() => change(v => { v.representative = { name: "", rut: null }; })}>Agregar representante</Button>}
    </fieldset>}
    {failure !== undefined && <div role="alert" ref={notice} tabIndex={-1} className="rounded-xl border border-danger p-4">
      <p>{clientError(failure)}</p>
      {stale && client && <a className="mt-3 inline-flex min-h-11 items-center text-accent underline"
        target="_blank" rel="noreferrer" href={`/clients/${client.id}`}>Abrir versión actual en otra pestaña</a>}
    </div>}
    <div className="flex flex-wrap items-center gap-4">
      <Button type="submit" className="min-h-11" isDisabled={busy || stale}>{busy ? "Guardando…" : "Guardar cliente"}</Button>
      <Link className="inline-flex min-h-11 items-center text-accent underline" to={client ? `/clients/${client.id}` : "/clients"}>Cancelar</Link>
    </div>
  </form>;
}
