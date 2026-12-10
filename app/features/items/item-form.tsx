import { Button } from "@heroui/react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { LabeledField } from "../../components/labeled-field";
import { createItem, ItemFailure, itemError, updateItem } from "./item-api";
import { itemDraft, itemUnitLabels, itemUnits, newItemDraft, type Item, type ItemDraft } from "./item";
import { validateItemCreate, validateItemUpdate } from "./item-validation";

export function ItemForm({ item, onSaved }: { item?: Item; onSaved: (saved: Item) => void }) {
  const editing = Boolean(item);
  const unitId = useId();
  const descriptionId = useId();
  const [draft, setDraft] = useState<ItemDraft>(() => (item ? itemDraft(item) : newItemDraft()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const notice = useRef<HTMLDivElement>(null);

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (failure) notice.current?.focus();
  }, [failure]);

  function change(update: (value: ItemDraft) => void) {
    setDraft(previous => {
      const next = structuredClone(previous);
      update(next);
      return next;
    });
    setErrors({});
  }

  function field(
    path: keyof ItemDraft,
    label: string,
    required = true,
    hint?: string,
  ) {
    return (
      <LabeledField
        name={path}
        label={label}
        value={draft[path]}
        error={errors[path]}
        hint={hint}
        isRequired={required}
        validationBehavior="aria"
        isReadOnly={busy || stale}
        onChange={value => change(next => { next[path] = value as never; })}
        autoComplete="off"
      />
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || stale) return;

    const checked = item ? validateItemUpdate(draft) : validateItemCreate(draft);
    setErrors(checked.errors);
    if (Object.keys(checked.errors).length > 0) {
      const firstKey = Object.keys(checked.errors)[0];
      const element = event.currentTarget.elements.namedItem(firstKey);
      if (element instanceof HTMLElement) element.focus();
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailure(undefined);

    try {
      const saved = item
        ? await updateItem(item.id, item.version, checked.value, controller.signal)
        : await createItem(checked.value as ReturnType<typeof validateItemCreate>["value"], controller.signal);
      if (!controller.signal.aborted) onSaved(saved);
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailure(error);
      if (error instanceof ItemFailure) {
        setErrors(error.fields);
        if (error.code === "VERSION_CONFLICT") setStale(true);
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }

  return (
    <form noValidate onSubmit={submit} className="grid gap-6">
      {Object.keys(errors).length > 0 && (
        <p role="alert" className="text-danger">
          Revisa los campos indicados antes de guardar.
        </p>
      )}

      {editing && item && (
        <div className="rounded-xl border border-separator bg-background/50 p-4 text-sm">
          <p>
            Código del artículo: <strong>{item.itemCode}</strong>{" "}
            <span className="text-muted">(no se puede modificar después de creado)</span>
          </p>
          <p className="mt-1 text-muted">
            Las existencias no se editan desde este formulario; solo cambian mediante movimientos de inventario.
          </p>
        </div>
      )}

      <fieldset disabled={busy || stale} className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-lg font-semibold">Datos del artículo</legend>
        {!editing && field("itemCode", "Código del artículo", true, "Letras mayúsculas, números, guion o guion bajo (ej. ART-001).")}
        {field("name", "Nombre del artículo")}

        <div className="grid content-start gap-1">
          <label htmlFor={unitId} className="text-sm font-medium">
            Unidad de medida <span aria-hidden="true">*</span>
          </label>
          <select
            id={unitId}
            name="unit"
            value={draft.unit}
            aria-invalid={Boolean(errors.unit)}
            onChange={event => {
              const value = event.currentTarget.value as ItemDraft["unit"];
              change(next => { next.unit = value; });
            }}
            className="min-h-11 rounded-lg border border-(--field-border) bg-surface px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-focus"
          >
            {itemUnits.map(unit => (
              <option key={unit} value={unit}>
                {itemUnitLabels[unit]}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted">No se puede cambiar si el artículo ya tiene movimientos o conteos.</p>
          {errors.unit && <p role="alert" className="text-xs text-danger">{errors.unit}</p>}
        </div>

        {field("currentListPrice", "Precio de lista actual (CLP)", true, "Valor neto sin IVA. Permite 0 o hasta 2 decimales (ej. 12500.50).")}
        {field("location", "Ubicación en bodega", false, "Referencia física opcional dentro de la bodega (máximo 80 caracteres).")}
      </fieldset>

      <fieldset disabled={busy || stale} className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-lg font-semibold">Umbrales de stock</legend>
        {field("minimumStock", "Stock mínimo", false, "No negativo, hasta 3 decimales (por defecto 0.000).")}
        {field("criticalStock", "Stock crítico", false, "Debe ser menor o igual al stock mínimo.")}
      </fieldset>

      <fieldset disabled={busy || stale} className="grid gap-2">
        <legend className="mb-2 text-lg font-semibold">Descripción (opcional)</legend>
        <label htmlFor={descriptionId} className="text-sm font-medium">
          Descripción
        </label>
        <textarea
          id={descriptionId}
          name="description"
          rows={3}
          value={draft.description}
          readOnly={busy || stale}
          aria-invalid={Boolean(errors.description)}
          onChange={event => {
            const value = event.currentTarget.value;
            change(next => { next.description = value; });
          }}
          className="w-full rounded-lg border border-(--field-border) bg-surface p-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-focus"
        />
        <p className="text-xs text-muted">Máximo 500 caracteres.</p>
        {errors.description && <p role="alert" className="text-xs text-danger">{errors.description}</p>}
      </fieldset>

      {failure !== undefined && (
        <div role="alert" ref={notice} tabIndex={-1} className="rounded-xl border border-danger p-4">
          <p>{itemError(failure)}</p>
          {stale && item && (
            <a
              className="mt-3 inline-flex min-h-11 items-center text-accent underline"
              target="_blank"
              rel="noreferrer"
              href={`/items/${item.id}`}
            >
              Abrir versión actual en otra pestaña
            </a>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" className="min-h-11" isDisabled={busy || stale}>
          {busy ? "Guardando…" : "Guardar artículo"}
        </Button>
        <Link className="inline-flex min-h-11 items-center text-accent underline" to={item ? `/items/${item.id}` : "/items"}>
          Cancelar
        </Link>
      </div>
    </form>
  );
}
