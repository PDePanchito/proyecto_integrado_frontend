import { Button, Checkbox, Label, ListBox, Select } from "@heroui/react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { LabeledField } from "../../components/labeled-field";
import { useJobRead } from "../jobs/use-job-read";
import { createSheetsApi, sheetFeedback } from "./sheet-api";
import type { SheetScope } from "./sheet";
import { catalogFingerprint, type MaterialOption, type SheetOptions } from "./sheet-options";
import type { SheetWork } from "./sheet-work";

const api = createSheetsApi();
export function SheetWorkFields({ value, onChange, options, scope, editable, locked, suspended, onFailure }: {
  value: SheetWork; onChange: (value: SheetWork) => void; options?: SheetOptions; scope: SheetScope;
  editable: boolean; locked: boolean; suspended: boolean; onFailure: (failure: ReturnType<typeof sheetFeedback>) => void;
}) {
  const checklistHeading = useRef<HTMLHeadingElement>(null);
  const previousType = useRef(value.serviceTypeId);
  useLayoutEffect(() => {
    if (previousType.current !== value.serviceTypeId) checklistHeading.current?.focus();
    previousType.current = value.serviceTypeId;
  }, [value.serviceTypeId]);
  const [names, setNames] = useState<Record<number, MaterialOption>>({});
  const [text, setText] = useState("");
  const [query, setQuery] = useState<{ q: string; offset: number }>();
  const request = useCallback(async (signal: AbortSignal) => ({ query, value: await api.options(scope, query!.q, query!.offset, signal) }), [scope, query]);
  const { read, retry } = useJobRead(query && editable ? request : undefined, sheetFeedback);
  const result = query ? read.state === "ready" && read.result.query === query ? read.result.value : undefined : options;
  const catalogChanged = Boolean(result && options && catalogFingerprint(result) !== catalogFingerprint(options));
  useLayoutEffect(() => {
    if (query && read.state === "error" && read.recovery === "terminal") onFailure(read);
    if (catalogChanged) onFailure({ recovery: "reload", message: "Las opciones cambiaron. Recarga la hoja y revisa tus cambios." });
  }, [query, read, onFailure, catalogChanged]);
  const type = options?.serviceTypes.find(type => type.id === value.serviceTypeId && type.checklistVersion === value.checklistVersion);
  const enabled = options?.serviceTypes.filter(type => type.enabledInProduction) ?? [];
  const disabled = locked || !options;
  const known: Record<number, MaterialOption> = { ...Object.fromEntries((options?.materials.items ?? []).map(item => [item.id, item])), ...names };
  function add(item: MaterialOption) {
    if (disabled || catalogChanged || value.materials.some(line => line.itemId === item.id)) return;
    setNames(previous => ({ ...previous, [item.id]: item }));
    onChange({ ...value, materials: [...value.materials, { itemId: item.id, unit: item.unit, quantity: "1" }] });
  }
  return <>
    <section aria-label="Checklist del servicio" className="grid min-w-0 gap-3 rounded-xl border border-default p-4">
      <h3 ref={checklistHeading} tabIndex={-1} className="font-semibold">Tipo de servicio y checklist</h3>
      {value.serviceTypeId ? <>
        <p className="break-words">{type?.label ?? `Servicio ${value.serviceTypeId}`} · Checklist versión {value.checklistVersion}</p>
        {editable && type?.enabledInProduction ? type.checklist.map(item => <Checkbox key={item.id}
          isSelected={value.answers.some(answer => answer.itemId === item.id && answer.checked)} isDisabled={disabled}
          onChange={checked => onChange({ ...value, answers: [...value.answers.filter(answer => answer.itemId !== item.id), { itemId: item.id, checked }] })}
          className="min-h-11 items-start">
          <Checkbox.Content className="min-h-11 items-center"><Checkbox.Control className="border border-(--field-border)"><Checkbox.Indicator /></Checkbox.Control>
          <Label className="min-w-0 break-words">{item.label}{item.required ? " (requerido al enviar)" : " (opcional)"}</Label></Checkbox.Content>
        </Checkbox>) : <>
          {!type && <p className="text-sm text-muted">La definición de este checklist no está disponible. Se conservan las respuestas originales.</p>}
          <ul className="grid gap-2">{value.answers.map(answer => <li key={answer.itemId} className="break-words">
            {type?.checklist.find(item => item.id === answer.itemId)?.label ?? answer.itemId}: {answer.checked ? "Marcado" : "Sin marcar"}
          </li>)}</ul>
        </>}
        {editable && !disabled && !suspended && <ConfirmAction trigger="Cambiar tipo de servicio" title="¿Cambiar el tipo de servicio?"
          description="Se quitarán el tipo y las respuestas del checklist de este borrador local. Los materiales, la descripción y las horas se conservarán."
          confirmLabel="Quitar tipo y respuestas" onConfirm={() => { if (!disabled) onChange({ ...value, serviceTypeId: null, checklistVersion: null, answers: [] }); }} />}
      </> : editable && enabled.length > 0 && !suspended ? <Select fullWidth placeholder="Selecciona un servicio" isDisabled={disabled} value={null}
        onChange={key => { const selected = enabled.find(type => type.id === key); if (!disabled && selected) onChange({ ...value,
          serviceTypeId: selected.id, checklistVersion: selected.checklistVersion, answers: [] }); }}>
        <Label>Tipo de servicio</Label><Select.Trigger className="min-h-11"><Select.Value /><Select.Indicator /></Select.Trigger>
        <Select.Popover><ListBox>{enabled.map(type => <ListBox.Item key={type.id} id={type.id} textValue={type.label}>
          {type.label}<ListBox.ItemIndicator /></ListBox.Item>)}</ListBox></Select.Popover>
      </Select> : <p>{editable ? "Aún no hay tipos de servicio habilitados. Puedes guardar descripción, horas y materiales." : "Sin tipo de servicio informado."}</p>}
      {editable && <p className="text-sm text-muted">El borrador puede conservar respuestas pendientes. El checklist completo se exige al enviar.</p>}
    </section>
    <section aria-label="Materiales utilizados" className="grid min-w-0 gap-3 rounded-xl border border-default p-4">
      <h3 className="font-semibold">Materiales utilizados</h3>
      <p className="text-sm text-muted">Registrar materiales en la hoja no descuenta stock.</p>
      {value.materials.length === 0 && <p>No se han agregado materiales.</p>}
      <ul className="grid gap-3">{value.materials.map(line => <li key={line.itemId} className="grid min-w-0 gap-2 rounded-lg bg-default p-3">
        <p className="break-words font-medium">{known[line.itemId] ? `${known[line.itemId].name} · ${known[line.itemId].itemCode}` : `Material #${line.itemId}`}</p>
        <p className="text-sm">Unidad: {line.unit === "M" ? "metros (M)" : "unidades (UN)"}</p>
        {editable ? <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1"><LabeledField label={`Cantidad del material ${line.itemId}`} inputMode="decimal" value={line.quantity}
            isDisabled={locked} onChange={quantity => onChange({ ...value, materials: value.materials.map(item => item.itemId === line.itemId ? { ...item, quantity } : item) })}
            hint="Mayor que cero, con punto y hasta tres decimales." /></div>
          <Button type="button" variant="secondary" className="min-h-11" isDisabled={locked} aria-label={`Quitar material ${line.itemId}`}
            onPress={() => onChange({ ...value, materials: value.materials.filter(item => item.itemId !== line.itemId) })}>Quitar</Button>
        </div> : <p>Cantidad: {line.quantity}</p>}
      </li>)}</ul>
      {editable && <>
        <div className="flex flex-wrap items-end gap-3"><div className="min-w-0 basis-full sm:flex-1 sm:basis-auto"><LabeledField label="Buscar materiales" value={text} onChange={setText}
          isDisabled={disabled} maxLength={100} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (!disabled && !event.nativeEvent.isComposing) setQuery({ q: text.trim(), offset: 0 }); } }} hint="Busca por nombre o código. Vacío muestra todos los materiales activos." /></div>
          <Button type="button" variant="secondary" className="min-h-11" isDisabled={disabled} onPress={() => setQuery({ q: text.trim(), offset: 0 })}>Buscar</Button>
          <Button type="button" variant="tertiary" className="min-h-11" isDisabled={disabled} onPress={() => { setText(""); setQuery(undefined); }}>Limpiar búsqueda</Button></div>
        {query && (read.state === "loading" || (read.state === "ready" && !result)) && <CollectionFeedback state="loading" message="Buscando materiales…" />}
        {query && read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={read.recovery !== "terminal" ? retry : undefined} />}
        {result && !catalogChanged && <>
          <p role="status">{result.materials.total} materiales encontrados · {result.materials.items.length} en esta página</p>
          {result.materials.items.length === 0 && <p>No hay materiales en esta página. Prueba otra búsqueda.</p>}
          <ul className="grid gap-2">{result.materials.items.map(item => <li key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 break-words">{item.name} · {item.itemCode} · {item.unit}</span>
            <Button type="button" variant="secondary" className="min-h-11" isDisabled={disabled || value.materials.some(line => line.itemId === item.id)}
              aria-label={`Agregar ${item.name}`} onPress={() => add(item)}>Agregar</Button>
          </li>)}</ul>
          <div className="flex flex-wrap gap-2"><Button type="button" variant="secondary" className="min-h-11"
            isDisabled={disabled || result.materials.offset === 0} onPress={() => setQuery({ q: query?.q ?? "", offset: Math.max(0, result.materials.offset - 20) })}>Materiales anteriores</Button>
            <Button type="button" variant="secondary" className="min-h-11" isDisabled={disabled || result.materials.offset + 20 >= result.materials.total}
              onPress={() => setQuery({ q: query?.q ?? "", offset: result.materials.offset + 20 })}>Más materiales</Button></div>
        </>}
      </>}
    </section>
  </>;
}
