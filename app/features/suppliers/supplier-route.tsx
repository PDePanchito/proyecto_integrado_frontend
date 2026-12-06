import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { RecordTable } from "../../components/record-table";
import type { SessionView } from "../auth/session";
import { maxInteger, pageSize } from "../clients/client";
import { WorkspaceNavigation } from "../navigation/workspace-navigation";
import { getSupplier, listSuppliers, supplierError } from "./supplier-api";
import { paymentDaysLabel, SupplierDetail } from "./supplier-detail";
import { SupplierForm } from "./supplier-form";
import { supplierPermissions, type Supplier, type SupplierPage } from "./supplier";

type Result = { key: string; supplier?: Supplier; list?: SupplierPage; error?: unknown };
export default function SupplierRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const { supplierId, action } = useParams();
  const [params, setParams] = useSearchParams();
  const rawPage = params.get("page") ?? "1";
  const page = Number(rawPage);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>({ key: "" });
  const heading = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const role = session?.user.role;
  const permissions = supplierPermissions(role);
  const creating = supplierId === "new";
  const editing = action === "edit";
  const id = Number(supplierId);
  const valid = (!supplierId || creating || (/^[1-9]\d*$/.test(supplierId) && Number.isInteger(id) && id <= maxInteger)) &&
    (!action || (editing && !creating && Boolean(supplierId))) && /^[1-9]\d*$/.test(rawPage) &&
    params.getAll("page").length <= 1 && Number.isSafeInteger(page) && (page - 1) * pageSize <= maxInteger;
  const key = JSON.stringify([session?.user.id, role, supplierId, action, page, attempt]);
  const allowed = permissions.read && valid && (creating ? permissions.full : !editing || permissions.contact);
  useEffect(() => {
    if (!allowed || creating) return;
    const controller = new AbortController();
    async function read() {
      try {
        const data = supplierId ? { supplier: await getSupplier(id, controller.signal) } : { list: await listSuppliers(page, controller.signal) };
        if (!controller.signal.aborted) setResult({ key, ...data });
      } catch (error) { if (!controller.signal.aborted) setResult({ key, error }); }
    }
    void read();
    return () => controller.abort();
  }, [key, allowed, creating, supplierId, id, page]);
  useLayoutEffect(() => { heading.current?.focus(); }, [supplierId, action]);
  useEffect(() => {
    if (document.activeElement === document.body && !heading.current?.closest("[hidden]")) heading.current?.focus();
  }, [session]);
  const title = creating ? "Nuevo proveedor" : editing ? permissions.full ? "Editar proveedor" : "Editar contacto" : supplierId ? "Ficha del proveedor" : "Proveedores";
  const supplier = result.key === key ? result.supplier : undefined;
  const onSaved = (saved: Supplier) => navigate(`/suppliers/${saved.id}`, { replace: true });
  function content() {
    if (!permissions.read) return <p role="alert">Tu perfil no tiene permiso para consultar el directorio de proveedores.</p>;
    if (!valid) return <p role="alert">La dirección o página no es válida. Vuelve al listado de proveedores.</p>;
    if (creating && !permissions.full) return <p role="alert">Tu perfil no tiene permiso para crear proveedores.</p>;
    if (!allowed) return <p role="alert">Tu perfil no tiene permiso para editar proveedores.</p>;
    if (creating) return <SupplierForm onSaved={onSaved} />;
    if (result.key !== key) return <CollectionFeedback state="loading" message="Cargando proveedores…" />;
    if (result.error) return <CollectionFeedback state="error" message={supplierError(result.error)} onRetry={() => setAttempt(n => n + 1)} />;
    if (supplier) return editing
      ? <SupplierForm key={supplier.id + ":" + supplier.version} supplier={supplier} mode={permissions.full ? "edit" : "contact"} onSaved={onSaved} />
      : <SupplierDetail key={supplier.id + ":" + supplier.version} supplier={supplier} role={role} onChanged={saved => setResult({ key, supplier: saved })} />;
    const list = result.list;
    if (!list) return null;
    return <>
      {list.items.length ? <RecordTable label="Proveedores" rows={list.items.map(item => ({ ...item, id: String(item.id) }))} columns={[
        { id: "name", label: "Razón social", render: item => <Link className="inline-flex min-h-11 min-w-40 items-center text-accent underline" to={`/suppliers/${item.id}`}>{item.legalName}</Link> },
        { id: "code", label: "Código", render: item => <span className="whitespace-nowrap">{item.supplierCode}</span> },
        { id: "rut", label: "RUT", render: item => <span className="whitespace-nowrap">{item.rut}</span> },
        { id: "days", label: "Plazo de pago", render: item => <span className="whitespace-nowrap">{paymentDaysLabel(item.paymentDays)}</span> },
        { id: "status", label: "Estado", render: item => <span className="whitespace-nowrap">{item.isActive ? "Activo" : "Inactivo"}</span> },
      ]} /> : <CollectionFeedback state="empty" title="Sin proveedores en esta página" message={page > 1 ? "Vuelve a una página anterior." : "Aún no hay proveedores registrados."} />}
      <nav className="mt-4 flex flex-wrap items-center gap-3" aria-label="Páginas de proveedores">
        <Button variant="secondary" className="min-h-11" isDisabled={page === 1} onPress={() => setParams({ page: String(page - 1) })}>Anterior</Button>
        <span role="status">Página {page} · {list.total} proveedores</span>
        <Button variant="secondary" className="min-h-11" isDisabled={page * pageSize >= list.total || page * pageSize > maxInteger}
          onPress={() => setParams({ page: String(page + 1) })}>Siguiente</Button>
      </nav>
    </>;
  }
  return <>
    <title>{`${title} · Omega FYAG`}</title>
    <div className="grid gap-6 md:grid-cols-[15rem_1fr]">
      <aside>{role && <WorkspaceNavigation role={role} basePath="/panel" />}</aside>
      <section className="min-w-0 space-y-5 rounded-2xl border border-separator bg-surface p-4 sm:p-6">
        <h1 ref={heading} tabIndex={-1} className="rounded text-3xl font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus">{title}</h1>
        {supplierId || !valid ? <Link className="inline-flex min-h-11 items-center text-accent underline" to="/suppliers">Volver a proveedores</Link> :
          permissions.read && <Button variant="ghost" className="min-h-11" onPress={() => setAttempt(n => n + 1)}>Actualizar listado</Button>}
        {!supplierId && permissions.full && <Link className="ml-3 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-accent-foreground" to="/suppliers/new">Nuevo proveedor</Link>}
        {content()}
      </section>
    </div>
  </>;
}
