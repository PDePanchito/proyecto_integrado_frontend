import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { RecordTable } from "../../components/record-table";
import type { SessionView } from "../auth/session";
import { WorkspaceNavigation } from "../navigation/workspace-navigation";
import { ClientForm } from "./client-form";
import { ClientDetail } from "./client-detail";
import { clientError, getClient, listClients } from "./client-api";
import { clientPermissions, maxInteger, pageSize, type Client, type ClientPage } from "./client";

type Result = { key: string; client?: Client; list?: ClientPage; error?: unknown };
export default function ClientRoute() {
  const session = useOutletContext<SessionView | undefined>();
  const { clientId, action } = useParams();
  const [params, setParams] = useSearchParams();
  const rawPage = params.get("page") ?? "1";
  const page = Number(rawPage);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>({ key: "" });
  const heading = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const role = session?.user.role;
  const permissions = clientPermissions(role);
  const creating = clientId === "new";
  const editing = action === "edit";
  const id = Number(clientId);
  const valid = (!clientId || creating || (/^[1-9]\d*$/.test(clientId) && Number.isInteger(id) && id <= maxInteger)) &&
    (!action || (editing && !creating && Boolean(clientId))) && /^[1-9]\d*$/.test(rawPage) &&
    params.getAll("page").length <= 1 && Number.isSafeInteger(page) && (page - 1) * pageSize <= maxInteger;
  const key = JSON.stringify([session?.user.id, role, clientId, action, page, attempt]);
  useEffect(() => { if (params.has("q")) setParams({ page: rawPage }, { replace: true }); }, [params, rawPage, setParams]);
  useEffect(() => {
    if (!permissions.read || !valid || creating) return;
    const controller = new AbortController();
    async function read() {
      try {
        const data = clientId ? { client: await getClient(id, controller.signal) } : { list: await listClients(page, controller.signal) };
        if (!controller.signal.aborted) setResult({ key, ...data });
      } catch (error) { if (!controller.signal.aborted) setResult({ key, error }); }
    }
    void read();
    return () => controller.abort();
  }, [key, permissions.read, valid, creating, clientId, id, page]);
  useLayoutEffect(() => { heading.current?.focus(); }, [clientId, action]);
  useEffect(() => {
    if (document.activeElement === document.body && !heading.current?.closest("[hidden]")) heading.current?.focus();
  }, [session]);
  const title = creating ? "Nuevo cliente" : editing ? permissions.full ? "Editar cliente" : "Editar contacto" : clientId ? "Ficha del cliente" : "Clientes";
  const client = result.key === key ? result.client : undefined;
  const onSaved = (saved: Client) => navigate(`/clients/${saved.id}`, { replace: true });
  function content() {
    if (!permissions.read) return <p role="alert">Tu perfil no tiene permiso para consultar el directorio de clientes.</p>;
    if (!valid) return <p role="alert">La dirección o página no es válida. Vuelve al listado de clientes.</p>;
    if (creating) return permissions.full ? <ClientForm onSaved={onSaved} /> : <p role="alert">Tu perfil no tiene permiso para crear clientes.</p>;
    if (result.key !== key) return <CollectionFeedback state="loading" message="Cargando clientes…" />;
    if (result.error) return <CollectionFeedback state="error" message={clientError(result.error)} onRetry={() => setAttempt(n => n + 1)} />;
    if (client) return editing ? <ClientForm key={client.id + ":" + client.version} client={client} contactOnly={!permissions.full} onSaved={onSaved} /> :
      <ClientDetail key={client.id + ":" + client.version} client={client} full={permissions.full} onDeleted={() => navigate("/clients", { replace: true })} />;
    const list = result.list;
    if (!list) return null;
    return <>
      {list.items.length ? <RecordTable label="Clientes" rows={list.items.map(item => ({ ...item, id: String(item.id) }))} columns={[
        { id: "name", label: "Razón social", render: item => <Link className="inline-flex min-h-11 items-center text-accent underline" to={`/clients/${item.id}`}>{item.legalName}</Link> },
        { id: "rut", label: "RUT", render: item => item.rut },
        { id: "activity", label: "Giro", render: item => item.businessLine },
      ]} /> : <CollectionFeedback state="empty" title="Sin clientes en esta página" message={page > 1 ? "Vuelve a una página anterior." : "Aún no hay clientes registrados."} />}
      <nav className="mt-4 flex flex-wrap items-center gap-3" aria-label="Páginas de clientes">
        <Button variant="secondary" className="min-h-11" isDisabled={page === 1} onPress={() => setParams({ page: String(page - 1) })}>Anterior</Button>
        <span role="status">Página {page} · {list.total} clientes</span>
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
        {clientId || !valid ? <Link className="inline-flex min-h-11 items-center text-accent underline" to="/clients">Volver a clientes</Link> :
          permissions.read && <Button variant="ghost" className="min-h-11" onPress={() => setAttempt(n => n + 1)}>Actualizar listado</Button>}
        {!clientId && permissions.full && <Link className="ml-3 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-accent-foreground" to="/clients/new">Nuevo cliente</Link>}
        {content()}
      </section>
    </div>
  </>;
}
