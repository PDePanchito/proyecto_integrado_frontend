import { Button, Chip, FieldError, Label, ListBox, Radio, RadioGroup, Select, TextArea, TextField } from "@heroui/react";
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { isStoredText } from "../../lib/http/response-data";
import type { QuoteDraftLine } from "./quote-lines-editor";

export type QuoteVersion = {
  readonly id: string;
  readonly label: string;
  readonly status: "draft" | "sent" | "approved" | "rejected";
  readonly actor?: string;
  readonly date?: string;
  readonly sentDate?: string;
  readonly lines: readonly Readonly<QuoteDraftLine & { lineSubtotal?: string }>[];
  readonly totals: Readonly<{ subtotal: string; discount: string; netSubtotal?: string; tax: string; total: string }>;
  readonly rejectionReason?: string;
  readonly decisionReason?: string;
  readonly discountRate?: string;
  readonly vatRate?: string;
};

export type QuoteDecision =
  | { versionId: string; status: "approved"; reason?: string }
  | { versionId: string; status: "rejected"; reason: string };

export type QuoteDecisionDraft = { status: QuoteDecision["status"] | null; reason: string };
export type QuoteDecisionEditor = {
  value?: QuoteDecisionDraft;
  onChange: (draft: QuoteDecisionDraft) => void;
};

type VersionOption = Pick<QuoteVersion, "id" | "label"> & Partial<Pick<QuoteVersion, "status">>;

type Props = {
  versions: readonly QuoteVersion[];
  history?: {
    options: readonly VersionOption[];
    selectedId: string;
    onSelect: (id: string) => void;
    feedback?: ReactNode;
  };
  linkedApprovedVersion: Readonly<Pick<QuoteVersion, "id" | "label">> | null;
  canDecide: boolean;
  decisionEditor?: QuoteDecisionEditor;
  disabled?: boolean;
  onDecision: (decision: QuoteDecision) => void;
};

const statuses = {
  draft: { label: "Borrador", color: "default" },
  sent: { label: "Enviada", color: "accent" },
  approved: { label: "Aprobada", color: "success" },
  rejected: { label: "Rechazada", color: "danger" },
} as const;
const decisions = { approved: "Aprobar", rejected: "Rechazar" } as const;
const totalFields = [
  { key: "subtotal", label: "Subtotal" }, { key: "discount", label: "Descuento" },
  { key: "netSubtotal", label: "Subtotal neto" }, { key: "tax", label: "IVA" }, { key: "total", label: "Total" },
] as const;

const emptyDecision: QuoteDecisionDraft = { status: null, reason: "" };

function DecisionForm({ versionId, editor, disabled, onDecision }: {
  versionId: string; editor?: QuoteDecisionEditor; disabled?: boolean; onDecision: Props["onDecision"];
}) {
  const headingId = useId();
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const [localDraft, setLocalDraft] = useState(emptyDecision);
  const { status, reason } = editor ? editor.value ?? emptyDecision : localDraft;
  const changeDraft = editor?.onChange ?? setLocalDraft;
  const [invalidReason, setInvalidReason] = useState<string>();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!status || disabled) return;
    const text = reason.trim();
    const error = status === "rejected" && !text ? "Indica el motivo del rechazo."
      : text && !isStoredText(text, 1000) ? "Escribe un motivo de hasta 1.000 caracteres sin caracteres de control." : undefined;
    if (error) {
      setInvalidReason(error);
      reasonInput.current?.focus();
      return;
    }
    if (status === "rejected") onDecision({ versionId, status, reason: text });
    else onDecision({ versionId, status, ...(text && { reason: text }) });
  }

  return (
    <form aria-labelledby={headingId} noValidate onSubmit={submit} className="grid min-w-0 gap-3 border-t border-separator pt-4">
      <h4 id={headingId} className="font-semibold">Decisión del cliente</h4>
      <RadioGroup aria-label="Respuesta del cliente" isDisabled={disabled} value={status} onChange={value => {
        if (value === "approved" || value === "rejected") changeDraft({ status: value, reason });
        setInvalidReason(undefined);
      }}>
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          {(["approved", "rejected"] as const).map(value => (
            <Radio key={value} value={value}>
              <Radio.Content className="min-h-11">
                <Radio.Control className="border-2 border-(--field-border)"><Radio.Indicator /></Radio.Control>
                <Label>{decisions[value]}</Label>
              </Radio.Content>
            </Radio>
          ))}
        </div>
      </RadioGroup>
      {status && (
        <TextField fullWidth isDisabled={disabled} isRequired={status === "rejected"} isInvalid={Boolean(invalidReason)}
          value={reason} validationBehavior="aria" onChange={text => { changeDraft({ status, reason: text }); setInvalidReason(undefined); }}>
          <Label>{status === "rejected" ? "Motivo del rechazo" : "Motivo de la aprobación (opcional)"}</Label>
          <TextArea ref={reasonInput} rows={3} className="min-h-24 border border-(--field-border)" />
          <FieldError>{invalidReason}</FieldError>
        </TextField>
      )}
      <Button type="submit" className="min-h-11 @min-[25rem]:w-fit" isDisabled={!status || disabled}>
        Registrar decisión
      </Button>
    </form>
  );
}

export function QuoteVersions({ versions, history, linkedApprovedVersion, canDecide, decisionEditor, disabled, onDecision }: Props) {
  const headingId = useId();
  const versionHeadingId = useId();
  const [localSelection, setLocalSelection] = useState<string>();
  const options = history?.options ?? versions;
  const selectedId = history?.selectedId ?? (options.find(item => item.id === localSelection) ?? options[0])?.id;
  const version = versions.find(item => item.id === selectedId);
  const selectVersion = history?.onSelect ?? setLocalSelection;
  const reason = version?.decisionReason ?? version?.rejectionReason;
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(version);
  useLayoutEffect(() => {
    if (version && previous.current?.id === version.id && previous.current.status === "sent" && version.status !== "sent") {
      heading.current?.focus();
    }
    previous.current = version;
  }, [version]);

  return (
    <section aria-labelledby={headingId} className="@container grid min-w-0 gap-4">
      <h2 id={headingId} className="text-lg font-semibold">Historial de versiones</h2>
      <dl className="grid min-w-0 gap-1 rounded-xl border border-separator bg-surface px-4 py-3">
        <dt className="text-sm text-muted">Versión aprobada vinculada a la obra</dt>
        <dd className="font-semibold wrap-anywhere">{linkedApprovedVersion?.label ?? "Sin versión vinculada"}</dd>
      </dl>
      {selectedId ? <>
        <Select fullWidth value={selectedId} onChange={key => { if (typeof key === "string") selectVersion(key); }}>
          <Label>Versión a consultar</Label>
          <Select.Trigger className="min-h-11 border border-(--field-border)">
            <Select.Value className="whitespace-normal wrap-anywhere" /><Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {options.map(item => {
                const label = item.status ? `${item.label} · ${statuses[item.status].label}` : item.label;
                return <ListBox.Item key={item.id} id={item.id} textValue={label}>
                  <span className="wrap-anywhere">{label}</span><ListBox.ItemIndicator />
                </ListBox.Item>;
              })}
            </ListBox>
          </Select.Popover>
        </Select>
        {version ? <article aria-labelledby={versionHeadingId} className="grid min-w-0 gap-4 rounded-xl border border-separator bg-surface p-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 ref={heading} tabIndex={-1} id={versionHeadingId} className="min-w-0 font-semibold wrap-anywhere">{version.label}</h3>
            <span role="status"><Chip color={statuses[version.status].color} size="sm" variant="soft">{statuses[version.status].label}</Chip></span>
          </div>
          {(version.actor || version.date || version.sentDate) && (
            <dl className="grid min-w-0 gap-2 text-sm @min-[30rem]:grid-cols-2">
              {version.sentDate && <div><dt className="text-muted">Fecha de envío</dt><dd>{version.sentDate}</dd></div>}
              {version.actor && <div><dt className="text-muted">Responsable del registro</dt><dd>{version.actor}</dd></div>}
              {version.date && <div><dt className="text-muted">Fecha de la decisión</dt><dd>{version.date}</dd></div>}
            </dl>
          )}
          {reason && (
            <dl className="min-w-0 rounded-lg bg-background px-3 py-2 text-sm">
              <dt className="font-medium">{version.status === "rejected" ? "Motivo del rechazo" : "Motivo de la aprobación"}</dt>
              <dd className="whitespace-pre-wrap wrap-anywhere">{reason}</dd>
            </dl>
          )}
          <div className="grid min-w-0 gap-2">
            <h4 className="font-semibold">Líneas de la versión</h4>
            {version.lines.length ? (
              <ul className="grid min-w-0 gap-2">
                {version.lines.map(line => (
                  <li key={line.id} className="grid min-w-0 gap-2 rounded-lg border border-separator px-3 py-2 text-sm @min-[34rem]:grid-cols-2">
                    <div className="min-w-0 wrap-anywhere">
                      <p className="text-xs text-muted">{line.kind === "material" ? "Material" : "Mano de obra"}</p>
                      <p className="font-medium">{line.description}</p>
                    </div>
                    <dl className="grid min-w-0 grid-cols-2 gap-2 tabular-nums">
                      <div className="min-w-0 wrap-anywhere"><dt className="text-xs text-muted">Cantidad</dt><dd>{line.quantity}</dd></div>
                      <div className="min-w-0 wrap-anywhere"><dt className="text-xs text-muted">Precio unitario</dt><dd>{line.unitPrice}</dd></div>
                      {line.lineSubtotal && <div className="min-w-0 wrap-anywhere">
                        <dt className="text-xs text-muted">Subtotal de línea</dt><dd>{line.lineSubtotal}</dd>
                      </div>}
                    </dl>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Sin líneas registradas.</p>}
          </div>
          <dl aria-label="Totales de la versión" className="grid min-w-0 grid-cols-2 gap-3 rounded-lg bg-background px-3 py-2.5 text-sm @min-[35rem]:grid-cols-4">
            {totalFields.map(({ key, label }) => version.totals[key] && (
              <div key={key} className="min-w-0 wrap-anywhere">
                <dt className="text-xs text-muted">
                  {label}{key === "discount" && version.discountRate && ` (${version.discountRate} %)`}
                  {key === "tax" && version.vatRate && ` (${version.vatRate} %)`}
                </dt>
                <dd className={key === "total" ? "font-semibold text-accent tabular-nums" : "tabular-nums"}>{version.totals[key]}</dd>
              </div>
            ))}
          </dl>
          {canDecide && version.status === "sent" && <DecisionForm key={version.id} versionId={version.id}
            editor={decisionEditor} disabled={disabled} onDecision={onDecision} />}
        </article> : history?.feedback}
      </> : <p className="text-sm text-muted">Aún no hay versiones para consultar.</p>}
    </section>
  );
}
