import { Button } from "@heroui/react";
import { useMemo, useState } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { clientSelectorError, listClientsForSelector } from "../clients/client-api";
import { createJobsApi } from "./job-api";
import { jobError } from "./job-errors";
import { useJobRead } from "./use-job-read";

export type PickedRecord = { id: number; label: string };
type Kind = "client" | "supervisor" | "technician";
const labels = { client: "Cliente", supervisor: "Supervisor", technician: "Técnicos (opcional)" };
const api = createJobsApi();
const clientFailure = (error: unknown) => ({ message: clientSelectorError(error) });
const failure = (error: unknown) => ({ message: jobError(error, "query").message });

async function load(kind: Kind, page: number, q: string, signal: AbortSignal) {
  if (kind === "client") {
    const result = await listClientsForSelector(page, signal, q || undefined);
    return { ...result, items: result.items.map(item => ({ id: item.id, label: `${item.legalName} · ${item.rut}` })) };
  }
  const result = await api.listAssignableAccounts({ role: kind, limit: 20, offset: (page - 1) * 20, q: q || undefined }, signal);
  return { ...result, searchUnsupported: false, items: result.items.map(item => ({ id: item.id, label: item.displayName })) };
}

export function JobPicker({ kind, selected, onChange, error }: {
  kind: Kind; selected: PickedRecord[]; onChange: (value: PickedRecord[]) => void; error?: string;
}) {
  const [query, setQuery] = useState({ q: "", page: 1, revision: 0 });
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  function search() {
    const q = text.trim();
    if (q.length > 100 || /\p{Cc}/u.test(q)) { setInvalid(true); return; }
    setInvalid(false); setQuery(previous => ({ q, page: 1, revision: previous.revision + 1 }));
  }
  return <fieldset className="grid min-w-0 gap-3 rounded-xl border border-separator p-3">
    <legend className="font-semibold">{labels[kind]}</legend>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <LabeledField label={`Buscar ${labels[kind].toLowerCase()}`} value={text} onChange={setText}
      error={invalid ? "Usa hasta 100 caracteres sin caracteres de control." : undefined}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); search(); } }} />
    <Button type="button" variant="secondary" onPress={search}>Buscar {labels[kind].toLowerCase()}</Button>
    {selected.length > 0 && <ul aria-label={`Selección de ${labels[kind].toLowerCase()}`} className="grid gap-2">
      {selected.map(item => <li key={item.id} className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="break-words">{item.label}</span><Button type="button" variant="ghost"
          aria-label={`Quitar ${item.label}`} onPress={() => onChange(selected.filter(record => record.id !== item.id))}>Quitar</Button>
      </li>)}
    </ul>}
    <PickerResults key={JSON.stringify(query)} kind={kind} query={query} selected={selected} onChange={onChange}
      onPage={page => setQuery(previous => ({ ...previous, page }))} />
  </fieldset>;
}

function PickerResults({ kind, query, selected, onChange, onPage }: {
  kind: Kind; query: { q: string; page: number }; selected: PickedRecord[];
  onChange: (value: PickedRecord[]) => void; onPage: (value: number) => void;
}) {
  const request = useMemo(() => (signal: AbortSignal) => load(kind, query.page, query.q, signal), [kind, query]);
  const { read, pending, retry } = useJobRead(request, kind === "client" ? clientFailure : failure);
  if (pending || read.state === "loading") return <CollectionFeedback state="loading" message={!pending && read.state === "loading" && read.slow ? "Omega está tardando en responder…" : "Cargando opciones…"} />;
  if (read.state === "error") return <CollectionFeedback state="error" message={read.message} onRetry={retry} />;
  const { items, total, limit, searchUnsupported } = read.result;
  return <>
    {searchUnsupported && <p role="status">La búsqueda no está disponible. Se muestran todos los clientes por páginas.</p>}
    {!items.length && <p role="status">No hay registros disponibles para seleccionar.</p>}
    <ul aria-label={`Opciones de ${labels[kind].toLowerCase()}`} className="grid gap-2">
      {items.map(item => <li key={item.id}><Button type="button" variant="secondary"
        className="h-auto min-h-11 w-full whitespace-normal break-words p-3 text-left"
        isDisabled={selected.some(value => value.id === item.id) || (kind === "technician" && selected.length >= 100)}
        onPress={() => onChange(kind === "technician" ? [...selected, item] : [item])}>{item.label}</Button></li>)}
    </ul>
    <nav aria-label={`Páginas de ${labels[kind].toLowerCase()}`} className="flex flex-wrap items-center gap-2">
      <span>Página {query.page} · {total} resultados</span>
      {query.page > 1 && <Button type="button" variant="ghost" onPress={() => onPage(query.page - 1)}>Anterior</Button>}
      {query.page * limit < total && <Button type="button" variant="ghost" onPress={() => onPage(query.page + 1)}>Siguiente</Button>}
    </nav>
  </>;
}
