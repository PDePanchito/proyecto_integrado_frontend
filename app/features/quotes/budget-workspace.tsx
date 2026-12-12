import { Alert, Button } from "@heroui/react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { LabeledField } from "../../components/labeled-field";
import { AppError } from "../../lib/http/errors";
import type { JobDetail } from "../jobs/job";
import { useJobRead } from "../jobs/use-job-read";
import { useSheetWrite } from "../sheets/use-sheet-write";
import { budgetsApi, type BudgetDraft, type BudgetSnapshot, type BudgetVersion } from "./budget-api";
import { draftFromVersion, formatBudgetMoney, formatPercent, toQuoteVersion, validateDraft, versionLabel } from "./budget-draft";
import { QuoteLinesEditor, type QuoteDraftLine } from "./quote-lines-editor";
import { QuoteVersions, type QuoteDecision } from "./quote-versions";

type Job = JobDetail<"finance">;
type Notice = { kind: "success" | "error" | "refresh" | "restricted"; message: string };

const verificationNotice: Notice = {
  kind: "refresh",
  message: "No se pudo verificar el resultado del cambio. Actualiza el presupuesto para comprobar si quedó registrado.",
};

function readError(error: unknown) {
  const problem = error instanceof AppError ? error : undefined;
  return {
    message: problem?.message ?? "No se pudo cargar el presupuesto. Vuelve a intentarlo.",
    retryable: problem?.status !== 401 && (problem?.status !== 403 || problem.code === "REQUEST_ORIGIN_REJECTED"),
  };
}

function BudgetEditor({ entry, disabled, onSave, onSend }: {
  entry?: BudgetVersion;
  disabled: boolean;
  onSave: (draft: BudgetDraft) => void;
  onSend: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [lines, setLines] = useState<QuoteDraftLine[]>(() => entry?.lines.map((line, index) => ({
    id: String(index), kind: line.kind, description: line.description,
    quantity: line.quantity.replace(".", ","), unitPrice: line.unitPrice.replace(".", ","),
  })) ?? []);
  const [discount, setDiscount] = useState(() => entry ? formatPercent(entry.discountRate) : "");
  const { value, errors, discountError } = validateDraft(lines, discount);
  const saved = entry && value && JSON.stringify(value) === JSON.stringify(draftFromVersion(entry));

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
    <QuoteLinesEditor value={lines} onChange={setLines} disabled={disabled} maxLines={100} errors={attempt ? errors : undefined} />
    <LabeledField label="Descuento (%)" value={discount} onChange={setDiscount} inputMode="decimal"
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
    {entry && !saved && <p className="text-sm text-muted">Guarda los cambios del borrador antes de marcarlo como enviado.</p>}
  </form>;
}

function BudgetContent({ job, initial, onReload, focusHeading }: {
  job: Job;
  initial: BudgetSnapshot | null;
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
  const blocked = disabled || notice?.kind === "refresh" || notice?.kind === "restricted";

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
    if (draft) write(signal => budgetsApi.save(draft, value, signal), updateVersion, "Borrador guardado.");
    else if (!record) write(signal => budgetsApi.create(reference, value, signal),
      result => setSnapshot({ budget: result.budget, versions: [result.version] }), "Presupuesto creado.", true);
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
      if (updated.versionIds.length === versions.length && updated.latestVersionId === record.latestVersionId) {
        return { budget: updated, versions };
      }
      const fresh = await budgetsApi.find(reference, signal);
      if (fresh === null) throw new Error("Missing linked budget");
      return fresh;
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
      {!closed && (!snapshot || draft) && <BudgetEditor key={draft?.id ?? "new"} entry={draft} disabled={blocked} onSave={save}
        onSend={() => { if (draft) write(signal => budgetsApi.send(draft, signal), updateVersion, "Versión marcada como enviada.", true); }} />}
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
        <QuoteVersions versions={versions.map(toQuoteVersion)}
          linkedApprovedVersion={linked ? { id: String(linked.id), label: versionLabel(linked) } : null}
          canDecide={!closed && latest?.status === "sent"} disabled={blocked} onDecision={recordDecision} />
      </>}
    </>}
  </>;
}

export function BudgetWorkspace({ job }: { job: JobDetail<"finance"> }) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const { id, client: { id: clientId } } = job;
  const request = useMemo(() => (signal: AbortSignal) => budgetsApi.find({ id, clientId }, signal), [id, clientId]);
  const { read, retry } = useJobRead(request, readError);
  function focusHeading() { heading.current?.focus(); }

  return <section aria-labelledby={headingId} className="grid min-w-0 gap-4">
    <h2 ref={heading} id={headingId} tabIndex={-1} className="text-xl font-semibold">Presupuesto de la obra</h2>
    {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando presupuesto…" />}
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={read.retryable ? retry : undefined} />}
    {read.state === "ready" && <BudgetContent job={job} initial={read.result} focusHeading={focusHeading}
      onReload={() => { focusHeading(); retry(); }} />}
  </section>;
}
