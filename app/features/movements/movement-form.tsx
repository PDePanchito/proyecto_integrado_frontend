import { AlertDialog, Button, FieldError, Label, ListBox, Select } from "@heroui/react";
import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { useBlocker } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { AppError } from "../../lib/http/errors";
import { SessionReadContext } from "../auth/session-boundary";
import type { ItemUnit } from "../items/item";
import { useJobRead } from "../jobs/use-job-read";
import { formatQuantity } from "../purchase-orders/purchase-order-decimal";
import { useSheetWrite } from "../sheets/use-sheet-write";
import {
  loadMovementOptions, MovementFailure, prepareMovement, type MovementInput, type MovementKind, type MovementReceipt,
} from "./movement-api";

type Choice<K extends string | number> = { id: K; label: string };
type DraftLine = Choice<number> & { unit: ItemUnit; quantity: string; unitCost: string };
type Draft = {
  type: MovementKind; warehouseId: number | null; supplierId: number | null; jobId: number | null;
  documentNumber: string; purchaseOrderReference: string; reason: string; occurredAt: string; lines: DraftLine[];
};
type Options = Awaited<ReturnType<typeof loadMovementOptions>>;
type Feedback = { message: string; fields?: Record<string, string>; refresh?: boolean };
type ReceiptContext = {
  type: MovementKind; warehouse: string; destination?: string; documentNumber?: string;
  purchaseOrderReference?: string; reason?: string; lines: DraftLine[];
};
const movementLabels: Record<MovementKind, string> = {
  ingreso_compra: "Ingreso por compra",
  egreso_obra: "Salida de materiales a obra",
  devolucion_obra: "Devolución desde obra",
  merma: "Merma",
};
const movementKinds = (Object.keys(movementLabels) as MovementKind[]).map(id => ({ id, label: movementLabels[id] }));
const empty: Draft = {
  type: "ingreso_compra", warehouseId: null, supplierId: null, jobId: null,
  documentNumber: "", purchaseOrderReference: "", reason: "", occurredAt: "", lines: [],
};
const dateTime = new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short" });
const unknownOutcome = "No pudimos confirmar el movimiento. Reintenta el envío original para comprobar el resultado sin duplicarlo.";
const lookupError = (error: unknown) => ({
  message: error instanceof AppError ? error.message : "No pudimos cargar las opciones del movimiento.",
});

function positiveDecimal(value: string, scale: number) {
  if (!/^\d+(?:\.\d+)?$/.test(value) || !/[1-9]/.test(value)) return false;
  const [whole, decimals = ""] = value.split(".");
  return whole.replace(/^0*/, "").length <= 18 - scale && decimals.length <= scale;
}

function validate(draft: Draft, options: Options): { input: MovementInput; context: ReceiptContext } | { fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  const purchase = draft.type === "ingreso_compra";
  const warehouse = draft.warehouseId === null ? undefined : options.warehouses.get(draft.warehouseId);
  const supplier = draft.supplierId === null ? undefined : options.suppliers.get(draft.supplierId);
  const job = draft.jobId === null ? undefined : options.jobs.get(draft.jobId);
  const date = new Date(draft.occurredAt);
  const documentNumber = draft.documentNumber.trim();
  const purchaseOrderReference = draft.purchaseOrderReference.trim();
  const reason = draft.reason.trim();
  if (!warehouse) fields.warehouseId = "Selecciona una bodega.";
  if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now() ||
      !new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().startsWith(draft.occurredAt))
    fields.occurredAt = "Ingresa una fecha y hora válidas que no estén en el futuro.";
  if (purchase) {
    if (!supplier) fields.supplierId = "Selecciona un proveedor activo.";
    if (!documentNumber || documentNumber.length > 200 || /\p{Cc}/u.test(draft.documentNumber))
      fields.documentNumber = "Ingresa el número de documento del proveedor con hasta 200 caracteres.";
    if (purchaseOrderReference.length > 200 || /\p{Cc}/u.test(draft.purchaseOrderReference))
      fields.purchaseOrderReference = "Usa hasta 200 caracteres sin caracteres de control.";
  } else if (draft.type === "merma") {
    if (!reason) fields.reason = "Ingresa el motivo de la merma.";
    else if (reason.length > 1000 || /\p{Cc}/u.test(draft.reason))
      fields.reason = "Revisa el motivo. Usa hasta 1000 caracteres sin caracteres de control.";
  } else if (!job) fields.jobId = "Selecciona una obra en curso.";
  if (!draft.lines.length) fields.lines = "Agrega al menos un artículo.";
  draft.lines.forEach(({ id, quantity, unitCost }, index) => {
    const item = options.items.get(id);
    if (!item) fields[`lines.${index}.itemId`] = "Este artículo ya no está disponible para movimientos.";
    if (!positiveDecimal(quantity, 3) || (item?.unit === "UN" && /[1-9]/.test(quantity.split(".")[1] ?? ""))) {
      fields[`lines.${index}.quantity`] = item?.unit === "UN" ? "Ingresa una cantidad positiva entera para unidades."
        : "Ingresa una cantidad positiva con punto y hasta tres decimales.";
    }
    if (purchase && !positiveDecimal(unitCost, 2))
      fields[`lines.${index}.unitCost`] = "Ingresa un costo neto positivo con punto y hasta dos decimales.";
  });
  if (Object.keys(fields).length || !warehouse) return { fields };
  const common = { warehouseId: warehouse.id, occurredAt: date.toISOString() };
  const lines = draft.lines.map(({ id, quantity }) => ({ itemId: id, quantity }));
  const context = { type: draft.type, warehouse: warehouse.label, lines: draft.lines };
  if (draft.type === "ingreso_compra") {
    if (!supplier) return { fields };
    return {
      input: { ...common, type: draft.type, supplierId: supplier.id, documentNumber,
        ...(purchaseOrderReference && { purchaseOrderReference }),
        lines: lines.map((line, index) => ({ ...line, unitCost: draft.lines[index].unitCost })),
      },
      context: { ...context, destination: supplier.label, documentNumber, purchaseOrderReference },
    };
  }
  if (draft.type === "merma") {
    return { input: { ...common, type: draft.type, reason, lines }, context: { ...context, reason } };
  }
  if (!job) return { fields };
  return {
    input: { ...common, type: draft.type, jobId: job.id, lines },
    context: { ...context, destination: job.label },
  };
}

function MovementSelect<K extends string | number>({ label, options, value, onChange, error, disabled, required = true }: {
  label: string; options: readonly Choice<K>[]; value: K | null; onChange: (value: K) => void;
  error?: string; disabled: boolean; required?: boolean;
}) {
  return <Select fullWidth value={value} isRequired={required} validationBehavior="aria" isInvalid={Boolean(error)}
    isDisabled={disabled || options.length === 0} placeholder={options.length ? "Selecciona una opción" : "Sin opciones disponibles"}
    onChange={key => { if (key !== null) onChange(key as K); }}>
    <Label>{label}</Label>
    <Select.Trigger className="min-h-11 border border-(--field-border)">
      <Select.Value /><Select.Indicator />
    </Select.Trigger>
    {error && <FieldError>{error}</FieldError>}
    <Select.Popover>
      <ListBox items={options}>{option =>
        <ListBox.Item id={option.id} textValue={option.label} className="whitespace-normal break-words">
          {option.label}<ListBox.ItemIndicator />
        </ListBox.Item>}
      </ListBox>
    </Select.Popover>
  </Select>;
}

export function MovementForm({ actorId }: { actorId: number }) {
  const { read, retry } = useJobRead(loadMovementOptions, lookupError);
  const action = useSheetWrite();
  const access = useContext(SessionReadContext);
  const [draft, setDraft] = useState(empty);
  const [feedback, setFeedback] = useState<Feedback>();
  const [uncertain, setUncertain] = useState(false);
  const [saved, setSaved] = useState<{ receipt: MovementReceipt; context: ReceiptContext }>();
  const attempt = useRef<{ send: ReturnType<typeof prepareMovement>; context: ReceiptContext } | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const purchase = draft.type === "ingreso_compra";
  const locked = action.disabled || uncertain;
  const unconfirmed = action.busy || uncertain;
  const blocker = useBlocker(unconfirmed && !action.suspended);

  useEffect(() => { if (feedback || saved) notice.current?.focus(); }, [feedback, saved]);
  useEffect(() => {
    if (!unconfirmed) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unconfirmed]);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(previous => ({ ...previous, [key]: value }));
    setFeedback(undefined);
  }

  function changeType(type: MovementKind) {
    if (type === draft.type) return;
    setDraft(previous => ({
      ...previous, type, reason: "",
      ...(type === "ingreso_compra" || type === "merma" ? { jobId: null } : {}),
      ...(previous.type === "ingreso_compra" && {
        supplierId: null, documentNumber: "", purchaseOrderReference: "",
        lines: previous.lines.map(line => ({ ...line, unitCost: "" })),
      }),
    }));
    setFeedback(undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const session = access?.runtime.snapshot();
    if (action.disabled || saved || (session && (session.state !== "active" || session.suspended))) return;
    if (!attempt.current) {
      if (read.state !== "ready") return;
      const checked = validate(draft, read.result);
      if ("fields" in checked) {
        setFeedback({ message: "Revisa los campos indicados antes de guardar.", fields: checked.fields });
        return;
      }
      attempt.current = { send: prepareMovement(checked.input, actorId), context: checked.context };
    }
    const { send, context } = attempt.current;
    setFeedback(undefined);
    void action.run(send, receipt => {
      setSaved({ receipt, context });
      setUncertain(false);
    }, error => {
      const ambiguous = !(error instanceof AppError) || error.status === undefined || error.status >= 500 ||
        error.status === 408 || error.status === 429 || (uncertain && !(error instanceof MovementFailure));
      setUncertain(ambiguous);
      if (!ambiguous) attempt.current = null;
      setFeedback({
        message: ambiguous ? unknownOutcome : error.message,
        fields: error instanceof MovementFailure ? error.fields : undefined,
        refresh: error instanceof MovementFailure && ["JOB_CLOSED", "NOT_FOUND"].includes(error.code),
      });
    }, () => { setUncertain(true); setFeedback({ message: unknownOutcome }); });
  }

  function reset() {
    attempt.current = null;
    setSaved(undefined);
    setFeedback(undefined);
    setDraft(empty);
  }

  if (saved) {
    const { receipt, context } = saved;
    const isPurchase = context.type === "ingreso_compra";
    return <section aria-label="Comprobante de movimiento" className="mt-5 grid gap-4 rounded-xl border border-separator p-4">
      <div role="status" ref={notice} tabIndex={-1}>
        <h2 className="text-xl font-semibold">Movimiento confirmado</h2>
        <p>{receipt.folio} · {movementLabels[context.type]}</p>
      </div>
      <dl className="grid gap-2">
        <div><dt className="font-medium">Bodega</dt><dd>{context.warehouse}</dd></div>
        {context.destination && <div><dt className="font-medium">{isPurchase ? "Proveedor" : "Obra"}</dt><dd>{context.destination}</dd></div>}
        {context.documentNumber && <div><dt className="font-medium">Documento</dt><dd className="break-words">{context.documentNumber}</dd></div>}
        {context.purchaseOrderReference && <div><dt className="font-medium">Orden de compra</dt><dd className="break-words">{context.purchaseOrderReference}</dd></div>}
        {context.reason && <div><dt className="font-medium">Motivo</dt><dd className="break-words">{context.reason}</dd></div>}
        <div><dt className="font-medium">Fecha del movimiento</dt><dd><time dateTime={receipt.occurredAt}>{dateTime.format(new Date(receipt.occurredAt))}</time></dd></div>
      </dl>
      <ul aria-label="Artículos confirmados" className="grid gap-1">
        {receipt.lines.map((line, index) => <li key={line.itemId}>{context.lines[index].label} · {formatQuantity(line.quantity)} {line.unit}</li>)}
      </ul>
      <Button className="min-h-11 justify-self-start" type="button" onPress={reset}>Registrar otro movimiento</Button>
    </section>;
  }

  const options = read.state === "ready" ? read.result : undefined;
  const selected = new Set(draft.lines.map(line => line.id));
  const available = options ? [...options.items.values()].filter(item => !selected.has(item.id)) : [];
  return <form aria-label="Registrar movimiento" className="mt-5 grid min-w-0 gap-5" noValidate onSubmit={submit}>
    {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando opciones de bodega…" />}
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={retry} />}
    {options && <fieldset disabled={locked} className="grid min-w-0 gap-4 @min-[30rem]:grid-cols-2">
      <legend className="mb-3 font-semibold">Datos del movimiento</legend>
      <MovementSelect label="Tipo de movimiento" options={movementKinds} value={draft.type} disabled={locked}
        onChange={changeType} />
      <MovementSelect label="Bodega" options={[...options.warehouses.values()]} value={draft.warehouseId} disabled={locked}
        error={feedback?.fields?.warehouseId} onChange={id => update("warehouseId", id)} />
      <LabeledField label="Fecha y hora del movimiento" name="occurredAt" type="datetime-local" value={draft.occurredAt}
        hint="Usa la hora local de tu dispositivo." onChange={value => update("occurredAt", value)}
        validationBehavior="aria" isRequired isDisabled={locked} error={feedback?.fields?.occurredAt} />
      {purchase ? <>
        <MovementSelect label="Proveedor" options={[...options.suppliers.values()]} value={draft.supplierId} disabled={locked}
          error={feedback?.fields?.supplierId} onChange={id => update("supplierId", id)} />
        <LabeledField label="Número de documento del proveedor" name="documentNumber" maxLength={200} value={draft.documentNumber}
          onChange={value => update("documentNumber", value)} validationBehavior="aria" isRequired isDisabled={locked}
          error={feedback?.fields?.documentNumber} />
        <LabeledField label="Referencia de orden de compra (opcional)" name="purchaseOrderReference" maxLength={200}
          value={draft.purchaseOrderReference} onChange={value => update("purchaseOrderReference", value)} validationBehavior="aria"
          isDisabled={locked} error={feedback?.fields?.purchaseOrderReference} />
      </> : draft.type === "merma" ? <LabeledField label="Motivo de la merma" name="reason" maxLength={1000} value={draft.reason}
        onChange={value => update("reason", value)} validationBehavior="aria" isRequired isDisabled={locked}
        error={feedback?.fields?.reason} /> : <MovementSelect label="Obra en curso" options={[...options.jobs.values()]} value={draft.jobId} disabled={locked}
        error={feedback?.fields?.jobId} onChange={id => update("jobId", id)} />}
    </fieldset>}
    {options && <fieldset disabled={locked} className="grid min-w-0 gap-3">
      <legend className="mb-3 font-semibold">Artículos</legend>
      <MovementSelect label="Agregar artículo" options={available} value={null} required={false}
        disabled={locked || draft.lines.length >= 100} error={feedback?.fields?.lines}
        onChange={id => {
          const item = options.items.get(id);
          if (item && !selected.has(id) && draft.lines.length < 100)
            update("lines", [...draft.lines, { ...item, quantity: "", unitCost: "" }]);
        }} />
      {draft.lines.map((line, index) => <fieldset key={line.id} className="grid min-w-0 gap-3 rounded-xl border border-separator p-3">
        <legend className="max-w-full break-words font-medium">{line.label}</legend>
        {feedback?.fields?.[`lines.${index}.itemId`] && <p className="text-danger">{feedback.fields[`lines.${index}.itemId`]}</p>}
        <div className="grid min-w-0 gap-3 @min-[30rem]:grid-cols-2">
          <LabeledField label={`Cantidad (${line.unit})`} name={`lines.${index}.quantity`} value={line.quantity}
            inputMode="decimal" isRequired isDisabled={locked} validationBehavior="aria"
            error={feedback?.fields?.[`lines.${index}.quantity`]} onChange={quantity =>
              update("lines", draft.lines.map(value => value.id === line.id ? { ...value, quantity } : value))} />
          {purchase && <LabeledField label="Costo unitario neto (CLP)" name={`lines.${index}.unitCost`} value={line.unitCost}
            inputMode="decimal" isRequired isDisabled={locked} validationBehavior="aria"
            error={feedback?.fields?.[`lines.${index}.unitCost`]} onChange={unitCost =>
              update("lines", draft.lines.map(value => value.id === line.id ? { ...value, unitCost } : value))} />}
        </div>
        <Button type="button" variant="secondary" className="min-h-11 justify-self-start"
          aria-label={`Quitar ${line.label}`} isDisabled={locked}
          onPress={() => update("lines", draft.lines.filter(value => value.id !== line.id))}>Quitar artículo</Button>
      </fieldset>)}
    </fieldset>}
    {feedback && <div ref={notice} role="alert" tabIndex={-1} className="grid gap-2 rounded-xl border border-danger p-3">
      <p>{feedback.message}</p>
      {feedback.refresh && <Button type="button" variant="secondary" className="min-h-11 justify-self-start" onPress={retry}>Actualizar opciones</Button>}
    </div>}
    {(options || unconfirmed) && <Button type="submit" className="min-h-11 justify-self-start" isDisabled={action.disabled}>
      {action.busy ? "Registrando…" : uncertain ? "Reintentar envío original" : "Registrar movimiento"}
    </Button>}
    <AlertDialog.Backdrop isOpen={!action.suspended && blocker.state === "blocked"}
      onOpenChange={open => { if (!open) blocker.reset?.(); }}>
      <AlertDialog.Container placement="center">
        <AlertDialog.Dialog>
          <AlertDialog.Header><AlertDialog.Heading>¿Salir del movimiento?</AlertDialog.Heading></AlertDialog.Header>
          <AlertDialog.Body>El movimiento podría haberse registrado. Conserva esta página para confirmar el envío original. Si sales, verifica el registro antes de ingresarlo de nuevo.</AlertDialog.Body>
          <AlertDialog.Footer>
            <Button type="button" onPress={() => blocker.reset?.()}>Seguir aquí</Button>
            <Button type="button" variant="danger" onPress={() => { action.cancel(); blocker.proceed?.(); }}>Salir</Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  </form>;
}
