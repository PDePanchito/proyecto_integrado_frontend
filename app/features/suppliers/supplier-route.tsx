import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { RecordTable } from "../../components/record-table";
import { AppError } from "../../lib/http/errors";
import type { SessionView } from "../auth/session";
import { maxInteger, pageSize } from "../clients/client";
import { useJobRead } from "../jobs/use-job-read";
import { WorkspaceNavigation } from "../navigation/workspace-navigation";
import { getSupplier, listSuppliers, supplierError } from "./supplier-api";
import { paymentDaysLabel, SupplierDetail } from "./supplier-detail";
import { SupplierForm } from "./supplier-form";
import { validateSupplierSearch } from "./supplier-validation";
import { supplierPermissions, type Supplier, type SupplierPage } from "./supplier";

type Result = { supplier?: Supplier; list?: SupplierPage };
// A failed read changed nothing, so connection problems only ask to try again.
const describeError = (error: unknown) => ({
  message: error instanceof AppError && error.status === undefined && error.code === "TIMEOUT" ? "Omega tardó demasiado en responder. Vuelve a intentarlo."
    : error instanceof AppError && error.status === undefined && error.code === "NETWORK" ? "No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo."
      : supplierError(error),
});
export default function SupplierRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const { supplierId, action } = useParams();
  const [params, setParams] = useSearchParams();
  const { key: locationKey } = useLocation();
  const rawPage = params.get("page") ?? "1";
  const page = Number(rawPage);
  const rawQ = params.get("q") ?? "";
  const q = rawQ.trim();
  const rawActive = params.get("isActive");
  const isActive = rawActive === "true" ? true : rawActive === "false" ? false : undefined;
  // The edit form keeps the record it opened with, so a later session check cannot discard the draft.
  const [opened, setOpened] = useState<{ locationKey: string; supplier: Supplier }>();
  const [changed, setChanged] = useState<{ from: Supplier; to: Supplier }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const role = session?.user.role;
  const permissions = supplierPermissions(role);
  const creating = supplierId === "new";
  const editing = action === "edit";
  const id = Number(supplierId);
  const valid = (!supplierId || creating || (/^[1-9]\d*$/.test(supplierId) && Number.isInteger(id) && id <= maxInteger)) &&
    (!action || (editing && !creating && Boolean(supplierId))) && /^[1-9]\d*$/.test(rawPage) &&
    params.getAll("page").length <= 1 && Number.isSafeInteger(page) && (page - 1) * pageSize <= maxInteger &&
    params.getAll("q").length <= 1 && !validateSupplierSearch(rawQ) &&
    params.getAll("isActive").length <= 1 && (rawActive === null || isActive !== undefined);
  const allowed = permissions.read && valid && (creating ? permissions.full : !editing || permissions.contact);
  const held = editing && opened?.locationKey === locationKey ? opened.supplier : undefined;
  const holding = held !== undefined;
  const request = useMemo(() => {
    if (!allowed || creating || holding) return undefined;
    return supplierId
      ? async (signal: AbortSignal): Promise<Result> => ({ supplier: await getSupplier(id, signal) })
      : async (signal: AbortSignal): Promise<Result> => ({ list: await listSuppliers({ page, q, isActive }, signal) });
  }, [allowed, creating, holding, supplierId, id, page, q, isActive]);
  const { read, retry } = useJobRead(request, describeError);
  const loaded = read.state === "ready" ? read.result.supplier : undefined;
  useEffect(() => {
    if (editing && loaded) setOpened({ locationKey, supplier: loaded });
  }, [editing, loaded, locationKey]);
  useLayoutEffect(() => { heading.current?.focus(); }, [supplierId, action]);
  useEffect(() => {
    if (document.activeElement === document.body && !heading.current?.closest("[hidden]")) heading.current?.focus();
  }, [session]);
  const title = creating ? "Nuevo proveedor" : editing ? permissions.full ? "Editar proveedor" : "Editar contacto" : supplierId ? "Ficha del proveedor" : "Proveedores";
  const supplier = held ?? (loaded && changed?.from === loaded ? changed.to : loaded);
  const onSaved = (saved: Supplier) => navigate(`/suppliers/${saved.id}`, { replace: true });
  const filtered = Boolean(q) || isActive !== undefined;
  function showList(next: { page?: number; q?: string; isActive?: boolean }) {
    const search = new URLSearchParams();
    if (next.q) search.set("q", next.q);
    if (next.isActive !== undefined) search.set("isActive", String(next.isActive));
    if (next.page && next.page > 1) search.set("page", String(next.page));
    setParams(search);
  }
  function content() {
    const body = view();
    return supplierId || !allowed || !valid ? body : <>
      <SupplierSearch q={q} isActive={isActive} onApply={(nextQ, nextActive) => showList({ q: nextQ, isActive: nextActive })} />
      {body}
    </>;
  }
  function view() {
    if (!permissions.read) return <p role="alert">Tu perfil no tiene permiso para consultar el directorio de proveedores.</p>;
    if (!valid) return <p role="alert">La dirección o página no es válida. Vuelve al listado de proveedores.</p>;
    if (creating && !permissions.full) return <p role="alert">Tu perfil no tiene permiso para crear proveedores.</p>;
    if (!allowed) return <p role="alert">Tu perfil no tiene permiso para editar proveedores.</p>;
    if (creating) return <SupplierForm onSaved={onSaved} />;
    if (supplier) return editing
      ? <SupplierForm key={supplier.id + ":" + supplier.version} supplier={supplier} mode={permissions.full ? "edit" : "contact"} onSaved={onSaved} />
      : <SupplierDetail key={supplier.id + ":" + supplier.version} supplier={supplier} role={role}
        onChanged={saved => { if (loaded) setChanged({ from: loaded, to: saved }); }} />;
    if (read.state === "loading") return <CollectionFeedback state="loading" message={read.slow ? "Omega está tardando en responder…"
      : supplierId ? "Cargando la ficha del proveedor…" : "Cargando proveedores…"} />;
    if (read.state === "error") return <CollectionFeedback state="error" message={read.message} onRetry={retry} />;
    const listing = read.result.list;
    if (!listing) return null;
    return <>
      {listing.items.length ? <RecordTable label="Proveedores" rows={listing.items.map(item => ({ ...item, id: String(item.id) }))} columns={[
        { id: "name", label: "Razón social", render: item => <Link className="inline-flex min-h-11 min-w-40 items-center text-accent underline" to={`/suppliers/${item.id}`}>{item.legalName}</Link> },
        { id: "code", label: "Código", render: item => <span className="whitespace-nowrap">{item.supplierCode}</span> },
        { id: "rut", label: "RUT", render: item => <span className="whitespace-nowrap">{item.rut}</span> },
        { id: "days", label: "Plazo de pago", render: item => <span className="whitespace-nowrap">{paymentDaysLabel(item.paymentDays)}</span> },
        { id: "status", label: "Estado", render: item => <span className="whitespace-nowrap">{item.isActive ? "Activo" : "Inactivo"}</span> },
      ]} /> : filtered && page === 1
        ? <CollectionFeedback state="empty" title="Sin proveedores que coincidan" message="Prueba con otro texto o cambia el estado." />
        : <CollectionFeedback state="empty" title="Sin proveedores en esta página" message={page > 1 ? "Vuelve a una página anterior." : "Aún no hay proveedores registrados."} />}
      <nav className="mt-4 flex flex-wrap items-center gap-3" aria-label="Páginas de proveedores">
        <Button variant="secondary" className="min-h-11" isDisabled={page === 1} onPress={() => showList({ page: page - 1, q, isActive })}>Anterior</Button>
        <span role="status">Página {page} · {listing.total} proveedores</span>
        <Button variant="secondary" className="min-h-11" isDisabled={page * pageSize >= listing.total || page * pageSize > maxInteger}
          onPress={() => showList({ page: page + 1, q, isActive })}>Siguiente</Button>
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
          permissions.read && <Button variant="ghost" className="min-h-11" onPress={retry}>Actualizar listado</Button>}
        {!supplierId && permissions.full && <Link className="ml-3 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-accent-foreground" to="/suppliers/new">Nuevo proveedor</Link>}
        {content()}
      </section>
    </div>
  </>;
}

function SupplierSearch({ q, isActive, onApply }: { q: string; isActive?: boolean; onApply: (q: string, isActive?: boolean) => void }) {
  const [text, setText] = useState(q);
  const [error, setError] = useState<string>();
  const [synced, setSynced] = useState(q);
  // History navigation can change the applied search while this form stays mounted.
  if (synced !== q) { setSynced(q); setText(q); setError(undefined); }
  return <form role="search" aria-label="Buscar proveedores" className="grid gap-4 rounded-xl border border-separator p-4 sm:grid-cols-[1fr_auto_auto] sm:items-end"
    onSubmit={event => {
      event.preventDefault();
      const problem = validateSupplierSearch(text);
      setError(problem);
      if (!problem) onApply(text.trim(), isActive);
    }}>
    <LabeledField name="q" label="Buscar por razón social, RUT o código" value={text} error={error} validationBehavior="aria" autoComplete="off"
      onChange={value => { setText(value); setError(undefined); }} />
    <div className="grid gap-1">
      <label htmlFor="suppliers-active-filter" className="text-sm font-medium">Estado</label>
      <select id="suppliers-active-filter" value={isActive === undefined ? "all" : String(isActive)}
        onChange={event => {
          const value = event.currentTarget.value;
          onApply(validateSupplierSearch(text) ? q : text.trim(), value === "all" ? undefined : value === "true");
        }}
        className="min-h-11 rounded-lg border border-(--field-border) bg-surface px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-focus">
        <option value="all">Todos</option>
        <option value="true">Activos</option>
        <option value="false">Inactivos</option>
      </select>
    </div>
    <Button type="submit" variant="secondary" className="min-h-11">Buscar</Button>
  </form>;
}
