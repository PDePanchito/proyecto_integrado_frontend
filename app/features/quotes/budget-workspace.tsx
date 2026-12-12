import { Alert, Button } from "@heroui/react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { LabeledField } from "../../components/labeled-field";
import { AppError } from "../../lib/http/errors";
import type { JobDetail } from "../jobs/job";
import { useJobRead } from "../jobs/use-job-read";
import { useSheetWrite } from "../sheets/use-sheet-write";
import { budgetsApi, type Budget, type BudgetDraft, type BudgetSnapshot, type BudgetVersion } from "./budget-api";
import { draftFromVersion, formatBudgetMoney, formatPercent, toQuoteVersion, validateDraft, versionLabel } from "./budget-draft";
import { QuoteLinesEditor, type QuoteDraftLine } from "./quote-lines-editor";
import { QuoteVersions, type QuoteDecision, type QuoteDecisionDraft, type QuoteDecisionEditor } from "./quote-versions";

type Job = JobDetail<"finance">;
type Notice = { kind: "success" | "error" | "refresh" | "restricted"; message: string };
type EditorFields = { lines: QuoteDraftLine[]; discount: string };
type PendingDraft = { clientId: number; entry?: BudgetVersion; fields: EditorFields };
type PendingDecision = { key: string; fields: QuoteDecisionDraft };

const verificationNotice: Notice = {
  kind: "refresh",
  message: "No se pudo verificar el resultado del cambio. Actualiza el presupuesto para comprobar si quedó registrado.",
};

function readError(error: unknown) {
  const problem = error instanceof AppError ? error : undefined;
  const accessLost = problem?.status === 401 || (problem?.status === 403 && problem.code !== "REQUEST_ORIGIN_REJECTED");
  return { message: problem?.message ?? "No se pudo cargar el presupuesto. Vuelve a intentarlo.", accessLost };
}

function BudgetEditor({ entry, changes, disabled, onChange, onSave, onSend }: {
  entry?: BudgetVersion;
  changes?: EditorFields;
  disabled: boolean;
  onChange: (fields: EditorFields | undefined) => void;
  onSave: (draft: BudgetDraft) => void;
  onSend: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const initial = useMemo(() => ({
    lines: entry?.lines.map((line, index) => ({
      id: String(index), kind: line.kind, description: line.description,
      quantity: line.quantity.replace(".", ","), unitPrice: line.unitPrice.replace(".", ","),
    })) ?? [],
    discount: entry ? formatPercent(entry.discountRate) : "",
  }), [entry]);
  const { lines, discount } = changes ?? initial;
  const { value, errors, discountError } = validateDraft(lines, discount);
  const saved = entry && value && JSON.stringify(value) === JSON.stringify(draftFromVersion(entry));

  function edit(fields: EditorFields) {
    onChange(JSON.stringify(fields) === JSON.stringify(initial) ? undefined : fields);
  }

  useLayoutEffect(() => {
    if (attempt) (form.current?.querySelector<HTMLElement>('[aria-invalid="true"] input, input[aria-invalid="true"]') ?? summary.current)?.focus();
  }, [attempt]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || saved) return;
    if (value) onSave(value);
    else setAttempt(current => current + 1);
  }

  return <form ref={form} noValidate onSubmit={submit} aria-label={entry ? "Editar borrador" : "Crear presupuesto"}
    className="grid min-w-0 gap-4">
    <h2 className="text-lg font-semibold">{entry ? `Editar ${versionLabel(entry).toLowerCase()}` : "Crear presupuesto"}</h2>
    <p className="text-sm text-muted">Ingresa precios netos unitarios en CLP y usa coma o punto para los decimales.</p>
    {attempt > 0 && !value && <div ref={summary} tabIndex={-1}>
      <CollectionFeedback state="error" message={!lines.length ? "Agrega al menos una línea al presupuesto." : "Revisa los campos marcados antes de guardar."} />
    </div>}
    <QuoteLinesEditor value={lines} onChange={lines => edit({ lines, discount })} disabled={disabled} maxLines={100} errors={attempt ? errors : undefined} />
    <LabeledField label="Descuento (%)" value={discount} onChange={discount => edit({ lines, discount })} inputMode="decimal"
      hint="Opcional. Se aplica al subtotal antes del IVA." isDisabled={disabled}
      error={attempt ? discountError : undefined} className="max-w-xs" />
    <div className="flex flex-wrap gap-3">
      <Button type="submit" className="min-h-11" isDisabled={disabled || Boolean(saved)}>
        {entry ? "Guardar borrador" : "Crear borrador"}
      </Button>
      {entry && (disabled || !saved ? <Button variant="secondary" className="min-h-11" isDisabled>Marcar como enviada</Button>
        : <ConfirmAction trigger="Marcar como enviada" title={`Marcar ${versionLabel(entry).toLowerCase()} como enviada`}
          description="Confirma que ya enviaste esta versión al cliente. Los precios y líneas quedarán disponibles para consulta."
          confirmLabel="Confirmar envío" onConfirm={onSend} />)}
    </div>
    {entry && !saved && !disabled && <p className="text-sm text-muted">Guarda los cambios del borrador antes de marcarlo como enviado.</p>}
  </form>;
}

function BudgetHistory({ record, versions, linked, decisionEditor, disabled, onDecision }: {
  record: Budget;
  versions: BudgetVersion[];
  linked?: BudgetVersion;
  decisionEditor?: QuoteDecisionEditor;
  disabled: boolean;
  onDecision: (decision: QuoteDecision) => void;
}) {
  const [selection, setSelection] = useState<number>();
  const selectedId = selection !== undefined && record.versionIds.includes(selection) ? selection : record.latestVersionId;
  const loaded = versions.find(entry => entry.id === selectedId);
  const request = useMemo(() => loaded ? undefined
    : (signal: AbortSignal) => budgetsApi.readVersion(record, selectedId, signal), [record, selectedId, loaded]);
  const { read, retry } = useJobRead(request, readError);
  const selected = loaded ?? (read.state === "ready" ? read.result : undefined);
  const summaries = new Map(versions.map(entry => [entry.id, entry]));
  if (selected) summaries.set(selected.id, selected);
  // The budget service returns all IDs in ascending version number order.
  const options = record.versionIds.map((id, index) => {
    const entry = summaries.get(id);
    return { id: String(id), label: versionLabel(entry ?? { number: index + 1 }), status: entry?.status };
  }).reverse();

  return <QuoteVersions versions={selected ? [toQuoteVersion(selected)] : []}
    history={{
      options, selectedId: String(selectedId), onSelect: id => setSelection(Number(id)),
      feedback: read.state === "error"
        ? <CollectionFeedback state="error" message={read.message} onRetry={read.accessLost ? undefined : retry} />
        : <CollectionFeedback state="loading" message="Cargando versión…" />,
    }}
    linkedApprovedVersion={linked ? { id: String(linked.id), label: versionLabel(linked) } : null}
    canDecide={decisionEditor !== undefined && selectedId === record.latestVersionId} decisionEditor={decisionEditor}
    disabled={disabled} onDecision={onDecision} />;
}

function BudgetContent({
  job, initial, pending, onDraftChange, pendingDecision, onPendingDecisionChange, onReload, focusHeading,
}: {
  job: Job;
  initial: BudgetSnapshot | null;
  pending?: PendingDraft;
  onDraftChange: (draft: PendingDraft | undefined) => void;
  pendingDecision?: PendingDecision;
  onPendingDecisionChange: (draft: PendingDecision | undefined) => void;
  onReload: () => void;
  focusHeading: () => void;
}) {
  const [snapshot, setSnapshot] = useState(initial);
  const [notice, setNotice] = useState<Notice>();
  const [closedByServer, setClosedByServer] = useState(false);
  const { run, busy, disabled } = useSheetWrite();
  const reference = { id: job.id, clientId: job.client.id };
  const record = snapshot?.budget;
  const versions = snapshot?.versions ?? [];
  const latest = versions.find(entry => entry.id === record?.latestVersionId);
  const approved = versions.find(entry => entry.id === record?.approvedVersionId);
  const linked = versions.find(entry => entry.id === record?.linkedVersionId);
  const draft = latest?.status === "draft" ? latest : undefined;
  const closed = job.status === "finalizada" || closedByServer;
  const conflict = pending && (pending.clientId !== reference.clientId || (pending.entry
    ? !draft || pending.entry.budgetId !== draft.budgetId || pending.entry.id !== draft.id || pending.entry.version !== draft.version
    : Boolean(record)));
  const blocked = disabled || Boolean(conflict) || notice?.kind === "refresh" || notice?.kind === "restricted";
  const editorEntry = pending ? pending.entry : draft;
  const decisionKey = !closed && latest?.status === "sent"
    ? `${job.id}:${latest.budgetId}:${latest.id}:${latest.version}` : undefined;

  useLayoutEffect(() => {
    if (pendingDecision && pendingDecision.key !== decisionKey) onPendingDecisionChange(undefined);
  }, [decisionKey, onPendingDecisionChange, pendingDecision]);

  function write<T>(operation: (signal: AbortSignal) => Promise<T>, success: (result: T) => void, message: string, moveFocus = false) {
    if (blocked || closed) return;
    setNotice(undefined);
    void run(operation, result => {
      success(result);
      if (moveFocus) focusHeading();
      setNotice({ kind: "success", message });
    }, error => {
      const problem = error instanceof AppError ? error : undefined;
      if (problem?.status === 401 || problem?.code === "FORBIDDEN" || problem?.code === "HTTP_403") {
        setSnapshot(null);
        onDraftChange(undefined);
        setNotice({ kind: "restricted", message: problem.message });
      } else if (problem?.code === "JOB_CLOSED") {
        setClosedByServer(true);
        focusHeading();
      } else if (problem?.status === 404 || problem?.status === 409) {
        setNotice({ kind: "refresh", message: problem.message });
      } else if (problem?.status && problem.status < 500) {
        setNotice({ kind: "error", message: problem.message });
      } else {
        setNotice(verificationNotice);
      }
    }, () => setNotice(verificationNotice));
  }

  function updateVersion(entry: BudgetVersion) {
    if (!record) return;
    setSnapshot({
      budget: entry.status === "approved" ? { ...record, approvedVersionId: entry.id } : record,
      versions: versions.map(item => item.id === entry.id ? entry : item),
    });
  }

  function save(value: BudgetDraft) {
    if (draft) write(signal => budgetsApi.save(draft, value, signal), result => {
      updateVersion(result);
      onDraftChange(undefined);
    }, "Borrador guardado.");
    else if (!record) write(signal => budgetsApi.create(reference, value, signal), result => {
      setSnapshot({ budget: result.budget, versions: [result.version] });
      onDraftChange(undefined);
    }, "Presupuesto creado.", true);
  }

  function recordDecision(choice: QuoteDecision) {
    const entry = versions.find(item => String(item.id) === choice.versionId);
    if (entry?.status !== "sent" || entry.id !== latest?.id) return;
    write(signal => budgetsApi.decide(entry, choice.status === "approved" ? "approve" : "reject", choice.reason, signal),
      updateVersion, "Decisión registrada.");
  }

  function linkVersion() {
    if (!record || !approved || approved.id === linked?.id) return;
    write(async signal => {
      const updated = await budgetsApi.link(record, approved, signal);
      return budgetsApi.readSnapshot(updated, signal);
    }, setSnapshot, `${versionLabel(approved)} vinculada a la obra.`, true);
  }

  return <>
    {notice && <Alert status={notice.kind === "success" ? "success" : "danger"} role={notice.kind === "success" ? "status" : "alert"}>
      <Alert.Indicator />
      <Alert.Content><Alert.Description>{notice.message}</Alert.Description></Alert.Content>
    </Alert>}
    {notice?.kind === "refresh" && <Button variant="secondary" className="min-h-11 justify-self-start" onPress={onReload}>
      Actualizar presupuesto
    </Button>}
    {notice?.kind !== "restricted" && <>
      {closed && <p role="status" className="text-sm text-muted">La obra está finalizada. Puedes consultar el presupuesto y sus versiones.</p>}
      {!snapshot && <p className="text-sm text-muted">La obra aún no tiene un presupuesto registrado.</p>}
      {conflict && <>
        <Alert status="danger" role="alert">
          <Alert.Indicator />
          <Alert.Content><Alert.Description>
            El presupuesto cambió mientras editabas. Tus cambios siguen visibles para que puedas compararlos con la versión vigente.
            Descártalos para continuar con la versión del servidor.
          </Alert.Description></Alert.Content>
        </Alert>
        <Button variant="secondary" className="min-h-11 justify-self-start" onPress={() => {
          onDraftChange(undefined);
          focusHeading();
        }}>Descartar mis cambios</Button>
      </>}
      {((!closed && (!snapshot || draft)) || conflict) && <BudgetEditor
        key={editorEntry ? `${editorEntry.id}:${editorEntry.version}` : "new"} entry={editorEntry}
        changes={pending?.fields} disabled={blocked}
        onChange={fields => onDraftChange(fields && { clientId: reference.clientId, entry: draft, fields })}
        onSave={save} onSend={() => {
          if (draft) write(signal => budgetsApi.send(draft, signal), result => {
            updateVersion(result);
            onDraftChange(undefined);
          }, "Versión marcada como enviada.", true);
        }} />}
      {busy && <CollectionFeedback state="loading" message="Guardando cambios…" />}
      {record && <>
        {!closed && <div className="grid min-w-0 gap-3 justify-items-start">
          {latest && (latest.status === "approved" || latest.status === "rejected") &&
            <Button variant="secondary" className="min-h-11" isDisabled={blocked} onPress={() => write(
              signal => budgetsApi.next(record, latest, draftFromVersion(latest), signal),
              result => setSnapshot({ budget: result.budget, versions: [result.version, ...versions] }), "Nueva versión creada.", true,
            )}>Crear nueva versión</Button>}
          {approved && approved.id !== linked?.id && <div className="grid min-w-0 gap-2 justify-items-start">
            <p className="text-sm text-muted wrap-anywhere">
              {versionLabel(approved)} disponible para vincular por {formatBudgetMoney(approved.netSubtotal)} netos.
            </p>
            {blocked ? <Button variant="secondary" className="min-h-11" isDisabled>Vincular versión aprobada</Button>
              : <ConfirmAction trigger={linked ? "Reemplazar versión vinculada" : "Vincular versión aprobada"}
                title={`Vincular ${versionLabel(approved).toLowerCase()} a la obra`}
                description={linked ? `${versionLabel(approved)} reemplazará el vínculo con la ${versionLabel(linked).toLowerCase()}.`
                  : `La obra quedará vinculada a la ${versionLabel(approved).toLowerCase()} del presupuesto.`}
                confirmLabel="Confirmar vínculo" onConfirm={linkVersion} />}
          </div>}
        </div>}
        <BudgetHistory record={record} versions={versions} linked={linked} disabled={blocked} onDecision={recordDecision}
          decisionEditor={decisionKey === undefined ? undefined : {
            value: pendingDecision?.key === decisionKey ? pendingDecision.fields : undefined,
            onChange: fields => onPendingDecisionChange({ key: decisionKey, fields }),
          }} />
      </>}
    </>}
  </>;
}

export function BudgetWorkspace({ job }: { job?: Job }) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [pending, setPending] = useState<PendingDraft>();
  const [pendingDecision, setPendingDecision] = useState<PendingDecision>();
  const id = job?.id;
  const clientId = job?.client.id;
  const request = useMemo(() => id === undefined || clientId === undefined ? undefined
    : (signal: AbortSignal) => budgetsApi.find({ id, clientId }, signal), [id, clientId]);
  const { read, retry } = useJobRead(request, readError);
  useLayoutEffect(() => {
    if (read.state === "error" && read.accessLost) {
      setPending(undefined);
      setPendingDecision(undefined);
    }
  }, [read]);
  function focusHeading() { heading.current?.focus(); }

  if (!job) return null;
  return <section aria-labelledby={headingId} className="grid min-w-0 gap-4">
    <h2 ref={heading} id={headingId} tabIndex={-1} className="text-xl font-semibold">Presupuesto de la obra</h2>
    {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando presupuesto…" />}
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={read.accessLost ? undefined : retry} />}
    {read.state === "ready" && <BudgetContent job={job} initial={read.result} pending={pending} onDraftChange={setPending}
      pendingDecision={pendingDecision} onPendingDecisionChange={setPendingDecision} focusHeading={focusHeading} onReload={() => { focusHeading(); retry(); }} />}
  </section>;
}
