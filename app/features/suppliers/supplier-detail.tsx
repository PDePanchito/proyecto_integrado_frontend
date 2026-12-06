import { Button } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ConfirmAction } from "../../components/confirm-action";
import { setSupplierActive, supplierError } from "./supplier-api";
import { bankAccountTypeLabels, supplierPermissions, type Supplier } from "./supplier";

export const paymentDaysLabel = (days: number) => days === 0 ? "Pago al contado" : days === 1 ? "1 día" : `${days} días`;

type Props = { supplier: Supplier; role?: string; onChanged: (supplier: Supplier) => void };
export function SupplierDetail({ supplier, role, onChanged }: Props) {
  const permissions = supplierPermissions(role);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const pending = useRef<AbortController | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { if (failure) notice.current?.focus(); }, [failure]);
  async function toggle(isActive: boolean) {
    if (pending.current || failure) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true);
    try {
      const saved = await setSupplierActive(supplier, isActive, controller.signal);
      if (!controller.signal.aborted) onChanged(saved);
    } catch (error) { if (!controller.signal.aborted) setFailure(error); }
    finally { if (!controller.signal.aborted) setBusy(false); pending.current = null; }
  }
  const { bankAccount } = supplier;
  return <div className="space-y-5">
    <dl className="grid gap-3">
      {[["Código", supplier.supplierCode], ["Razón social", supplier.legalName], ["RUT", supplier.rut], ["Giro comercial", supplier.businessLine],
        ["Estado", supplier.isActive ? "Activo" : "Inactivo"], ["Plazo de pago", paymentDaysLabel(supplier.paymentDays)],
        ["Condiciones de pago", supplier.paymentTerms ?? "Sin especificar"]].map(([label, value]) =>
        <div key={label}><dt className="text-sm text-muted">{label}</dt><dd className="break-words font-semibold">{value}</dd></div>)}
    </dl>
    {!supplier.isActive && <p>Este proveedor está inactivo: se conserva su historial, pero Bodega no puede registrar nuevas compras con él.</p>}
    <section className="break-words"><h2 className="mb-2 text-lg font-semibold">Contacto</h2>
      <p className="font-semibold">{supplier.contact.name}</p>
      {supplier.contact.email && <p>{supplier.contact.email}</p>}{supplier.contact.phone && <p>{supplier.contact.phone}</p>}
    </section>
    {bankAccount !== undefined && <section className="break-words"><h2 className="mb-2 text-lg font-semibold">Datos bancarios</h2>
      {bankAccount ? <dl className="grid gap-2">
        {[["Banco", bankAccount.bank], ["Tipo de cuenta", bankAccountTypeLabels[bankAccount.accountType]], ["Número de cuenta", bankAccount.accountNumber]]
          .map(([label, value]) => <div key={label}><dt className="text-sm text-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
      </dl> : <p>Sin cuenta bancaria registrada.</p>}
    </section>}
    {!permissions.contact && <p className="text-sm text-muted">Tu perfil puede consultar esta ficha. Para modificarla, solicita ayuda a Administración y Finanzas.</p>}
    {busy ? <p role="status">{supplier.isActive ? "Desactivando proveedor…" : "Reactivando proveedor…"}</p> : permissions.contact && <div className="flex flex-wrap gap-3">
      <Link className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-accent-foreground" to={`/suppliers/${supplier.id}/edit`}>
        {permissions.full ? "Editar proveedor" : "Editar contacto"}
      </Link>
      {permissions.full && !failure && (supplier.isActive
        ? <ConfirmAction trigger="Desactivar proveedor" title="¿Desactivar este proveedor?"
          description={`${supplier.legalName} seguirá en el listado y en su historial, pero Bodega no podrá registrar nuevas compras con él. Puedes reactivarlo después.`}
          confirmLabel="Sí, desactivar proveedor" onConfirm={() => void toggle(false)} />
        : <Button variant="secondary" className="min-h-11" onPress={() => void toggle(true)}>Reactivar proveedor</Button>)}
    </div>}
    {failure !== undefined && <div role="alert" ref={notice} tabIndex={-1} className="rounded-xl border border-danger p-4">
      <p>{supplierError(failure)}</p>
      <Link reloadDocument className="mt-3 inline-flex min-h-11 items-center text-accent underline" to={`/suppliers/${supplier.id}`}>Consultar ficha actual</Link>
    </div>}
  </div>;
}
