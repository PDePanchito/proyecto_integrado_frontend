import { Button, FieldError, Label, ListBox, Select } from "@heroui/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { AppError } from "../../lib/http/errors";
import { pageSize as supplierPageSize } from "../clients/client";
import { santiagoToday } from "../jobs/job-query";
import { isBusinessDate } from "../jobs/job-validation";
import { useJobRead } from "../jobs/use-job-read";
import { listSuppliers, supplierError } from "../suppliers/supplier-api";
import { lineAmount, normalizeQuantity, normalizeUnitPrice, toDecimal } from "./purchase-order-decimal";
import {
  createPurchaseOrder, explainPurchaseOrderError, isUncertainPurchaseOrderWrite, listItemOptions, maxLines, notesLimit,
  orderNumberPattern, purchaseOrderMessages, PurchaseOrderValidationError, recoverPurchaseOrder,
  type ItemOption, type PurchaseOrder, type PurchaseOrderPayload,
} from "./purchase-orders-api";
import { formatDate, LinesTable, PageControls, PurchaseOrderDetail, SearchField } from "./purchase-order-views";

type Choice = { id: string; label: string };
type ItemChoice = Choice & { option: ItemOption };
type Line = { item: ItemOption; quantity: string; unitPrice: string };
type Errors = Record<string, string>;
type Phase =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "checking" }
  | { kind: "missing" }
  | { kind: "unconfirmed"; message: string }
  | { kind: "conflict"; order: PurchaseOrder };

const explainSuppliers = (error: unknown) => ({ message: supplierError(error) });
const explainItems = (error: unknown) => ({ message: explainPurchaseOrderError(error) });
const conflictMessage = "Ya existe otra orden con este número y un contenido distinto. Usa otro número o revisa la orden existente.";
const lineFields = /^lines(?:\.|$)/;
const pendingLineMessage = "Tienes un artículo sin agregar. Agrégalo a la orden o descártalo antes de revisar.";

function ChoiceSelect<T extends Choice>({ label, options, selected, onChange, error, placeholder, disabled }: {
  label: string; options: T[]; selected?: T; onChange: (value: T) => void; error?: string; placeholder: string; disabled: boolean;
}) {
  const items = selected && !options.some(option => option.id === selected.id) ? [selected, ...options] : options;
  return <Select fullWidth value={selected?.id ?? null} isRequired validationBehavior="aria" isInvalid={Boolean(error)}
    isDisabled={disabled || items.length === 0} placeholder={placeholder}
    onChange={key => {
      const option = options.find(item => item.id === key);
      if (option && option.id !== selected?.id) onChange(option);
    }}>
    <Label>{label}</Label>
    <Select.Trigger className="min-h-11 border border-(--field-border)">
      <Select.Value className="wrap-anywhere" /><Select.Indicator />
    </Select.Trigger>
    {error && <FieldError>{error}</FieldError>}
    <Select.Popover>
      <ListBox items={items}>{option =>
        <ListBox.Item id={option.id} textValue={option.label} className="whitespace-normal wrap-anywhere">
          {option.label}<ListBox.ItemIndicator />
        </ListBox.Item>}
      </ListBox>
    </Select.Popover>
  </Select>;
}

function without(errors: Errors, test: (key: string) => boolean) {
  return Object.fromEntries(Object.entries(errors).filter(([key]) => !test(key)));
}

function lineError(errors: Errors, index: number) {
  const messages = ["itemId", "quantity", "unitPrice"].map(field => errors[`lines.${index}.${field}`]).filter(Boolean);
  return messages.length ? messages.join(" ") : undefined;
}

function previewTotal(lines: { quantity: string; unitPrice: string }[]) {
  return toDecimal(lines.reduce((total, line) => total + lineAmount(line.quantity, line.unitPrice), 0n), 5);
}

export function PurchaseOrderForm({ onLockedChange, onCreated }: {
  onLockedChange: (locked: boolean) => void;
  onCreated: (order: PurchaseOrder, recovered: boolean) => void;
}) {
  const [orderNumber, setOrderNumber] = useState("");
  const [supplier, setSupplier] = useState<Choice>();
  const [orderDate, setOrderDate] = useState(() => santiagoToday());
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [lineItem, setLineItem] = useState<ItemChoice>();
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [feedback, setFeedback] = useState("");
  const [review, setReview] = useState<PurchaseOrderPayload>();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [supplierQuery, setSupplierQuery] = useState({ q: "", offset: 0 });
  const [itemQuery, setItemQuery] = useState({ q: "", offset: 0 });
  const busy = useRef(false);
  const notice = useRef<HTMLParagraphElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const lifetime = useRef<AbortSignal>(undefined);

  const supplierRequest = useMemo(() => (signal: AbortSignal) => listSuppliers({
    page: supplierQuery.offset / supplierPageSize + 1, q: supplierQuery.q, isActive: true,
  }, signal), [supplierQuery]);
  const suppliers = useJobRead(supplierRequest, explainSuppliers);
  const itemRequest = useMemo(() => (signal: AbortSignal) => listItemOptions({ ...itemQuery, signal }), [itemQuery]);
  const items = useJobRead(itemRequest, explainItems);
  const supplierPage = suppliers.read.state === "ready" ? suppliers.read.result : undefined;
  const itemPage = items.read.state === "ready" ? items.read.result : undefined;
  const supplierChoices = supplierPage?.items.map(item => ({ id: String(item.id), label: `${item.supplierCode} · ${item.legalName}` })) ?? [];
  const itemChoices = itemPage?.items.map(item => ({ id: String(item.id), label: `${item.itemCode} · ${item.name} (${item.unit})`, option: item })) ?? [];
  const locked = phase.kind !== "idle" && phase.kind !== "conflict";
  const editing = !review && !locked;
  const lineInProgress = Boolean(lineItem || quantity.trim() || unitPrice.trim());

  // A late answer to a closed form must not end a session opened afterwards or start another read.
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller.signal;
    return () => controller.abort();
  }, []);
  useLayoutEffect(() => { if (feedback) notice.current?.focus(); }, [feedback]);
  useLayoutEffect(() => { if (review) reviewHeading.current?.focus(); }, [review]);

  function clear(...keys: string[]) {
    setErrors(current => without(current, key => keys.includes(key)));
    setFeedback("");
  }

  function addLine() {
    const next: Errors = {};
    const normalizedQuantity = normalizeQuantity(quantity);
    const normalizedPrice = normalizeUnitPrice(unitPrice);
    if (lines.length >= maxLines) next.lineItem = purchaseOrderMessages.tooManyLines;
    else if (!lineItem) next.lineItem = "Selecciona un artículo.";
    else if (lines.some(line => line.item.id === lineItem.option.id)) {
      next.lineItem = "Este artículo ya está en la orden. Quita esa línea si necesitas cambiar la cantidad o el precio.";
    }
    // In es-CL "1.000" reads as one thousand, so whole units accept digits only instead of guessing the separator.
    if (lineItem?.option.unit === "UN" && !/^\d+$/.test(quantity.trim())) next.quantity = purchaseOrderMessages.wholeQuantity;
    else if (!normalizedQuantity) next.quantity = purchaseOrderMessages.quantity;
    if (!normalizedPrice) next.unitPrice = purchaseOrderMessages.unitPrice;
    setErrors(current => ({ ...without(current, key => ["lineItem", "quantity", "unitPrice", "lines", "pendingLine"].includes(key)), ...next }));
    if (Object.keys(next).length || !lineItem || !normalizedQuantity || !normalizedPrice) return;
    setLines(current => [...current, { item: lineItem.option, quantity: normalizedQuantity, unitPrice: normalizedPrice }]);
    setLineItem(undefined);
    setQuantity("");
    setUnitPrice("");
    setFeedback("");
  }

  function discardLine() {
    setLineItem(undefined);
    setQuantity("");
    setUnitPrice("");
    clear("lineItem", "quantity", "unitPrice", "pendingLine");
  }

  function removeLine(index: number) {
    setLines(current => current.filter((_, position) => position !== index));
    setErrors(current => without(current, key => lineFields.test(key)));
    setFeedback("");
  }

  function startReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const number = orderNumber.trim().toUpperCase();
    const text = notes.trim();
    const next: Errors = {};
    if (!number) next.orderNumber = purchaseOrderMessages.orderNumberRequired;
    else if (number.length > 40) next.orderNumber = "Usa hasta 40 caracteres.";
    else if (!orderNumberPattern.test(number)) next.orderNumber = purchaseOrderMessages.orderNumberFormat;
    if (!supplier) next.supplierId = purchaseOrderMessages.supplier;
    if (!isBusinessDate(orderDate)) next.orderDate = purchaseOrderMessages.orderDate;
    if (text.length > notesLimit || /\p{Cc}/u.test(text)) next.notes = purchaseOrderMessages.notes;
    if (!lines.length) next.lines = purchaseOrderMessages.lines;
    if (lineInProgress) next.pendingLine = pendingLineMessage;
    setErrors(next);
    if (Object.keys(next).length || !supplier) {
      setFeedback("Revisa los campos señalados antes de continuar.");
      return;
    }
    setFeedback("");
    setPhase({ kind: "idle" });
    setReview({
      orderNumber: number, supplierId: Number(supplier.id), orderDate, notes: text || null,
      lines: lines.map(line => ({ itemId: line.item.id, quantity: line.quantity, unitPrice: line.unitPrice })),
    });
  }

  function finish(order: PurchaseOrder, recovered: boolean) {
    setPhase({ kind: "idle" });
    onLockedChange(false);
    onCreated(order, recovered);
  }

  function reject(error: unknown) {
    setReview(undefined);
    setPhase({ kind: "idle" });
    onLockedChange(false);
    if (error instanceof PurchaseOrderValidationError) {
      setErrors(error.fields);
      if (error.fields.supplierId) {
        setSupplier(undefined);
        suppliers.retry();
      }
      if (Object.keys(error.fields).some(key => key.endsWith(".itemId"))) items.retry();
    } else if (error instanceof AppError && error.code === "NOT_FOUND") {
      suppliers.retry();
      items.retry();
    }
    setFeedback(explainPurchaseOrderError(error));
  }

  // The order number is unique, so the saved order under that number decides the outcome of an uncertain send.
  async function recover(payload: PurchaseOrderPayload, signal: AbortSignal, rejection?: unknown) {
    setPhase({ kind: "checking" });
    onLockedChange(true);
    try {
      const result = await recoverPurchaseOrder(payload, signal);
      if (result.kind === "match") finish(result.order, true);
      else if (result.kind === "conflict") {
        setReview(undefined);
        setPhase({ kind: "conflict", order: result.order });
        onLockedChange(false);
        setErrors({ orderNumber: conflictMessage });
      } else if (rejection) reject(rejection);
      else setPhase({ kind: "missing" });
    } catch (error) {
      if (!signal.aborted) setPhase({ kind: "unconfirmed", message: explainPurchaseOrderError(error) });
    }
  }

  async function run(task: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    try {
      await task();
    } finally {
      busy.current = false;
    }
  }

  const send = (replaying: boolean) => run(async () => {
    const signal = lifetime.current;
    if (!review || !signal) return;
    setPhase({ kind: "sending" });
    onLockedChange(true);
    try {
      finish(await createPurchaseOrder(review, signal), false);
    } catch (error) {
      if (signal.aborted) return;
      const uncertain = isUncertainPurchaseOrderWrite(error, replaying);
      // A rejected first send saved nothing. A replay only rejects after the lookup shows the first send is not stored.
      if (!replaying && !uncertain) reject(error);
      else await recover(review, signal, uncertain ? undefined : error);
    }
  });

  const check = () => run(async () => {
    const signal = lifetime.current;
    if (review && signal) await recover(review, signal);
  });

  const supplierFeedback = suppliers.read.state === "loading"
    ? <CollectionFeedback state="loading" message="Cargando proveedores activos…" />
    : suppliers.read.state === "error"
      ? <CollectionFeedback state="error" message={suppliers.read.message} onRetry={suppliers.retry} />
      : !supplierChoices.length
        ? <p role="status" className="text-sm">{supplierQuery.q ? "No hay proveedores activos que coincidan." : "No hay proveedores activos."}</p>
        : undefined;
  const itemFeedback = items.read.state === "loading"
    ? <CollectionFeedback state="loading" message="Cargando artículos activos…" />
    : items.read.state === "error"
      ? <CollectionFeedback state="error" message={items.read.message} onRetry={items.retry} />
      : !itemChoices.length
        ? <p role="status" className="text-sm">{itemQuery.q ? "No hay artículos activos que coincidan." : "No hay artículos activos."}</p>
        : undefined;
  const reviewLines = review?.lines.map((line, index) => ({ ...line, item: lines[index].item })) ?? [];

  return <div className="grid min-w-0 gap-4">
    {phase.kind === "conflict" && <section aria-label="Orden existente" className="grid min-w-0 gap-3 rounded-xl border border-danger p-4">
      <p role="alert" className="text-danger">
        La orden {phase.order.orderNumber} ya existe con otro contenido, así que tu orden no se registró. Conservamos tus datos:
        cambia el número o revisa la orden existente.
      </p>
      <PurchaseOrderDetail order={phase.order} />
    </section>}

    <form aria-label="Nueva orden de compra" noValidate onSubmit={startReview} hidden={Boolean(review)}
      className="grid min-w-0 gap-4 rounded-xl border border-separator bg-surface p-4 sm:grid-cols-2">
      <LabeledField label="Número de orden" name="orderNumber" value={orderNumber} isRequired validationBehavior="aria"
        isDisabled={!editing} error={errors.orderNumber} hint="Por ejemplo OC-2026-0001. Bodega lo usará como referencia del ingreso."
        onChange={value => {
          setOrderNumber(value);
          if (phase.kind === "conflict") setPhase({ kind: "idle" });
          clear("orderNumber");
        }} />
      <LabeledField label="Fecha de la orden" name="orderDate" type="date" value={orderDate} isRequired isDisabled={!editing}
        error={errors.orderDate} onChange={value => { setOrderDate(value); clear("orderDate"); }} />
      <div className="grid min-w-0 gap-2 sm:col-span-2">
        <SearchField label="Buscar proveedor" disabled={!editing}
          onSearch={q => setSupplierQuery({ q, offset: 0 })} />
        <ChoiceSelect label="Proveedor" options={supplierChoices} selected={supplier} error={errors.supplierId}
          disabled={!editing} placeholder="Selecciona un proveedor activo"
          onChange={value => { setSupplier(value); clear("supplierId"); }} />
        {supplierFeedback}
        <PageControls label="Páginas de proveedores" offset={supplierQuery.offset} limit={supplierPageSize}
          total={supplierPage?.total} disabled={!editing} onPage={offset => setSupplierQuery(current => ({ ...current, offset }))} />
      </div>
      <div className="sm:col-span-2">
        <LabeledField label="Notas (opcional)" name="notes" value={notes} isDisabled={!editing} error={errors.notes}
          hint={`Hasta ${notesLimit} caracteres.`} onChange={value => { setNotes(value); clear("notes"); }} />
      </div>

      <fieldset className="grid min-w-0 gap-3 rounded-xl border border-separator p-3 sm:col-span-2 sm:grid-cols-2">
        <legend className="px-1 font-semibold">Agregar artículo</legend>
        <div className="grid min-w-0 gap-2 sm:col-span-2">
          <SearchField label="Buscar artículo" disabled={!editing} onSearch={q => setItemQuery({ q, offset: 0 })} />
          <ChoiceSelect label="Artículo" options={itemChoices} selected={lineItem} error={errors.lineItem}
            disabled={!editing} placeholder="Selecciona un artículo activo"
            onChange={value => { setLineItem(value); clear("lineItem", "quantity"); }} />
          {itemFeedback}
          <PageControls label="Páginas de artículos" offset={itemQuery.offset} total={itemPage?.total} disabled={!editing}
            onPage={offset => setItemQuery(current => ({ ...current, offset }))} />
        </div>
        <LabeledField label="Cantidad" name="quantity" inputMode="decimal" value={quantity} isDisabled={!editing}
          error={errors.quantity} hint={lineItem?.option.unit === "UN" ? "Unidades enteras, sin puntos ni comas."
            : lineItem?.option.unit === "M" ? "En metros, con coma decimal (por ejemplo 12,5) y hasta tres decimales." : "Selecciona primero el artículo."}
          onChange={value => { setQuantity(value); clear("quantity"); }} />
        <LabeledField label="Precio unitario neto (CLP)" name="unitPrice" inputMode="decimal" value={unitPrice} isDisabled={!editing}
          error={errors.unitPrice} hint="Sin IVA ni separador de miles; hasta dos decimales."
          onChange={value => { setUnitPrice(value); clear("unitPrice"); }} />
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="button" variant="secondary" className="min-h-11" isDisabled={!editing} onPress={addLine}>Agregar a la orden</Button>
          <Button type="button" variant="secondary" className="min-h-11" isDisabled={!editing || !lineInProgress}
            onPress={discardLine}>Descartar artículo</Button>
        </div>
        {errors.pendingLine && <p className="text-sm text-danger sm:col-span-2">{errors.pendingLine}</p>}
      </fieldset>

      <div className="grid min-w-0 gap-2 sm:col-span-2">
        {lines.length
          ? <LinesTable caption={`Artículos de la orden (${lines.length})`}
              total={previewTotal(lines)} totalLabel="Total neto estimado"
              rows={lines.map((line, index) => ({
                key: String(line.item.id), itemCode: line.item.itemCode, itemName: line.item.name, unit: line.item.unit,
                quantity: line.quantity, unitPrice: line.unitPrice, lineAmount: toDecimal(lineAmount(line.quantity, line.unitPrice), 5),
                error: lineError(errors, index),
                action: <Button type="button" variant="secondary" size="sm" className="min-h-11" isDisabled={!editing}
                  aria-label={`Quitar ${line.item.itemCode} de la orden`} onPress={() => removeLine(index)}>Quitar</Button>,
              }))} />
          : <p className="rounded-xl border border-dashed border-(--field-border) p-4 text-sm text-muted">
              Aún no agregas artículos a la orden.
            </p>}
        {errors.lines && <p className="text-sm text-danger">{errors.lines}</p>}
      </div>

      {feedback && <p ref={notice} tabIndex={-1} role="alert" className="text-sm text-danger sm:col-span-2">{feedback}</p>}
      <Button type="submit" className="min-h-11 justify-self-start sm:col-span-2" isDisabled={!editing}>Revisar orden</Button>
    </form>

    {review && supplier && <section aria-labelledby="purchase-order-review" className="grid min-w-0 gap-4 rounded-xl border border-separator bg-surface p-4">
      <h3 id="purchase-order-review" ref={reviewHeading} tabIndex={-1} className="font-semibold">Revisa la orden antes de registrarla</h3>
      <dl className="grid min-w-0 gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
        <div className="min-w-0 wrap-anywhere"><dt className="text-xs text-muted">Número de orden</dt><dd>{review.orderNumber}</dd></div>
        <div className="min-w-0 wrap-anywhere"><dt className="text-xs text-muted">Proveedor</dt><dd>{supplier.label}</dd></div>
        <div className="min-w-0"><dt className="text-xs text-muted">Fecha de la orden</dt><dd>{formatDate(review.orderDate)}</dd></div>
        <div className="min-w-0 wrap-anywhere"><dt className="text-xs text-muted">Notas</dt><dd>{review.notes ?? "Sin notas"}</dd></div>
      </dl>
      <LinesTable caption={`Artículos (${review.lines.length})`} total={previewTotal(review.lines)}
        totalLabel="Total neto estimado (vista previa)" rows={reviewLines.map(line => ({
          key: String(line.itemId), itemCode: line.item.itemCode, itemName: line.item.name, unit: line.item.unit,
          quantity: line.quantity, unitPrice: line.unitPrice, lineAmount: toDecimal(lineAmount(line.quantity, line.unitPrice), 5),
        }))} />
      <p className="text-sm text-muted">
        El total es una vista previa con los precios ingresados, neto y sin IVA. La orden guardada muestra el total calculado por Omega.
        Registrar la orden no cambia el stock.
      </p>
      {phase.kind === "sending" && <p className="sr-only" role="status">Registrando la orden…</p>}
      {phase.kind === "checking" && <CollectionFeedback state="loading" message="Verificando si la orden quedó registrada…" />}
      {phase.kind === "missing" && <p role="alert" className="text-sm text-danger">
        No encontramos la orden {review.orderNumber}. Puede que el envío no haya llegado a Omega o que aún se esté procesando.
        Verifica de nuevo o reenvía la misma orden; el número único evita que quede registrada dos veces.
      </p>}
      {phase.kind === "unconfirmed" && <p role="alert" className="text-sm text-danger">
        No pudimos confirmar si la orden quedó registrada. {phase.message} Verifica de nuevo antes de hacer cambios.
      </p>}
      <div className="flex flex-wrap gap-2">
        {(phase.kind === "idle" || phase.kind === "sending") && <>
          <Button className="min-h-11" isDisabled={phase.kind === "sending"} onPress={() => void send(false)}>
            {phase.kind === "sending" ? "Registrando…" : "Confirmar y registrar"}
          </Button>
          <Button variant="secondary" className="min-h-11" isDisabled={phase.kind === "sending"}
            onPress={() => setReview(undefined)}>Volver a editar</Button>
        </>}
        {(phase.kind === "missing" || phase.kind === "unconfirmed") &&
          <Button className="min-h-11" onPress={() => void check()}>Verificar de nuevo</Button>}
        {phase.kind === "missing" &&
          <Button variant="secondary" className="min-h-11" onPress={() => void send(true)}>Reenviar la misma orden</Button>}
      </div>
    </section>}
  </div>;
}
