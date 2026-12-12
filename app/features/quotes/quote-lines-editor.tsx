import { Button } from "@heroui/react";
import { useId, useLayoutEffect, useRef } from "react";
import { LabeledField } from "../../components/labeled-field";

export type QuoteDraftLine = {
  id: string;
  kind: "material" | "labor";
  description: string;
  quantity: string;
  unitPrice: string;
};

export type QuoteLineErrors = Record<string, Partial<Record<"description" | "quantity" | "unitPrice", string>>>;

type Props = {
  value: QuoteDraftLine[];
  onChange: (lines: QuoteDraftLine[]) => void;
  errors?: QuoteLineErrors;
  disabled?: boolean;
  maxLines?: number;
};

const kindLabels = { material: "Material", labor: "Mano de obra" };
const fields = [
  { name: "description", label: "Descripción", inputMode: "text" },
  { name: "quantity", label: "Cantidad", inputMode: "decimal" },
  { name: "unitPrice", label: "Precio unitario", inputMode: "decimal" },
] as const;
const fieldClass = "min-w-0 [&_input]:w-full [&_input]:min-w-0";
const addButtonClass = "min-h-11 w-full @min-[25rem]:w-auto";

export function QuoteLinesEditor({ value, onChange, errors, disabled, maxLines }: Props) {
  const atLimit = maxLines !== undefined && value.length >= maxLines;
  const headingId = useId();
  const addMaterial = useRef<HTMLButtonElement>(null);
  const rows = useRef(new Map<string, HTMLLIElement>());
  const nextFocus = useRef<{ lineId?: string } | undefined>(undefined);

  useLayoutEffect(() => {
    const target = nextFocus.current;
    if (!target) return;
    nextFocus.current = undefined;

    const input = target.lineId === undefined
      ? undefined
      : rows.current.get(target.lineId)?.querySelector("input");
    (input ?? addMaterial.current)?.focus();
  }, [value]);

  function addLine(kind: QuoteDraftLine["kind"]) {
    const line = { id: crypto.randomUUID(), kind, description: "", quantity: "", unitPrice: "" };
    nextFocus.current = { lineId: line.id };
    onChange([...value, line]);
  }

  function removeLine(index: number) {
    const remaining = value.filter((_, position) => position !== index);
    nextFocus.current = { lineId: (remaining[index] ?? remaining[index - 1])?.id };
    onChange(remaining);
  }

  return (
    <section aria-labelledby={headingId} className="@container grid min-w-0 gap-4">
      <h2 id={headingId} className="text-lg font-semibold">Líneas del presupuesto</h2>
      <p
        role="status"
        className={value.length ? "sr-only" : "rounded-xl border border-dashed border-(--field-border) px-4 py-6 text-sm text-muted"}
      >
        {value.length === 0 ? "Aún no hay líneas en el presupuesto." : `${value.length} ${value.length === 1 ? "línea" : "líneas"} en el presupuesto.`}
      </p>
      {value.length > 0 && (
        <ul className="grid min-w-0 gap-3">
          {value.map((line, index) => (
            <li
              key={line.id}
              ref={element => {
                if (element) rows.current.set(line.id, element);
                else rows.current.delete(line.id);
              }}
              className="min-w-0 rounded-xl border border-separator bg-surface p-4"
            >
              <fieldset className="min-w-0">
                <legend className="mb-3 text-sm font-semibold">
                  {kindLabels[line.kind]} <span className="font-normal text-muted">· Línea {index + 1}</span>
                </legend>
                <div className="grid min-w-0 grid-cols-2 items-end gap-3 @min-[42rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                  {fields.map(({ name, label, inputMode }) => (
                    <LabeledField
                      key={name}
                      label={label}
                      inputMode={inputMode}
                      value={line[name]}
                      error={errors?.[line.id]?.[name]}
                      isDisabled={disabled}
                      className={name === "description" ? `${fieldClass} col-span-2 @min-[42rem]:col-span-1` : fieldClass}
                      onChange={text => onChange(value.map(item => item.id === line.id ? { ...item, [name]: text } : item))}
                    />
                  ))}
                  <Button
                    type="button"
                    variant="tertiary"
                    isDisabled={disabled}
                    className="col-span-2 min-h-11 justify-self-end @min-[42rem]:col-span-1"
                    aria-label={`Quitar ${kindLabels[line.kind].toLowerCase()} de la línea ${index + 1}`}
                    onPress={() => removeLine(index)}
                  >
                    Quitar
                  </Button>
                </div>
              </fieldset>
            </li>
          ))}
        </ul>
      )}
      {atLimit && <p className="text-sm text-muted">El presupuesto admite hasta {maxLines} líneas.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" isDisabled={disabled || atLimit} ref={addMaterial} className={addButtonClass} onPress={() => addLine("material")}>
          Agregar material
        </Button>
        <Button type="button" variant="secondary" isDisabled={disabled || atLimit} className={addButtonClass} onPress={() => addLine("labor")}>
          Agregar mano de obra
        </Button>
      </div>
    </section>
  );
}
