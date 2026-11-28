import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ConfirmAction } from "../../components/confirm-action";
import { clientError, deleteClient } from "./client-api";
import type { Client } from "./client";

export function ClientDetail({ client, full, onDeleted }: { client: Client; full: boolean; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const pending = useRef<AbortController | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { if (failure) notice.current?.focus(); }, [failure]);
  async function remove() {
    if (pending.current || failure) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true);
    try {
      await deleteClient(client, controller.signal);
      if (!controller.signal.aborted) onDeleted();
    } catch (error) { if (!controller.signal.aborted) setFailure(error); }
    finally { if (!controller.signal.aborted) setBusy(false); pending.current = null; }
  }
  return <div className="space-y-5">
    <dl className="grid gap-3">
      {[["Razón social", client.legalName], ["RUT", client.rut], ["Giro comercial", client.businessLine],
        ["Condiciones de pago", client.paymentTerms ?? "Sin especificar"]].map(([label, value]) =>
        <div key={label}><dt className="text-sm text-muted">{label}</dt><dd className="break-words font-semibold">{value}</dd></div>)}
    </dl>
    <section className="break-words"><h2 className="mb-2 text-lg font-semibold">Dirección</h2>
      <p>{client.address.line}</p><p>{client.address.commune}, {client.address.region}</p>
      {client.address.postalCode && <p>Código postal: {client.address.postalCode}</p>}
    </section>
    <section className="break-words"><h2 className="mb-2 text-lg font-semibold">Contacto</h2>
      <p className="font-semibold">{client.contact.name}</p>
      {client.contact.email && <p>{client.contact.email}</p>}{client.contact.phone && <p>{client.contact.phone}</p>}
    </section>
    {client.representative && <section className="break-words"><h2 className="mb-2 text-lg font-semibold">Representante legal</h2>
      <p>{client.representative.name}</p>{client.representative.rut && <p>{client.representative.rut}</p>}
    </section>}
    {busy ? <p role="status">Eliminando cliente…</p> : <div className="flex flex-wrap gap-3">
      <Link className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-accent-foreground" to={`/clients/${client.id}/edit`}>
        {full ? "Editar cliente" : "Editar contacto"}
      </Link>
      {full && !failure && <ConfirmAction trigger="Eliminar cliente" title="¿Eliminar este cliente?"
        description={`Se quitará ${client.legalName} del listado. Su historial se conserva y no podrás registrar otra ficha con el mismo RUT. Si tiene registros asociados, no se eliminará.`}
        confirmLabel="Sí, eliminar cliente" onConfirm={() => void remove()} />}
    </div>}
    {failure !== undefined && <div role="alert" ref={notice} tabIndex={-1} className="rounded-xl border border-danger p-4">
      <p>{clientError(failure)}</p>
      <Link reloadDocument className="mt-3 inline-flex min-h-11 items-center text-accent underline" to={`/clients/${client.id}`}>Consultar ficha actual</Link>
    </div>}
  </div>;
}
