import { Button, Chip, FieldError, Label, ListBox, Radio, RadioGroup, Select, TextArea, TextField } from "@heroui/react";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { QuoteDraftLine } from "./quote-lines-editor";

export type QuoteVersion = {
  readonly id: string;
  readonly label: string;
  readonly status: "sent" | "approved" | "rejected";
  readonly actor: string;
  readonly date: string;
  readonly lines: readonly Readonly<QuoteDraftLine>[];
  readonly totals: Readonly<{ subtotal: string; discount: string; tax: string; total: string }>;
  readonly rejectionReason?: string;
};

export type QuoteDecision =
  | { versionId: string; status: "approved" }
  | { versionId: string; status: "rejected"; reason: string };

type Props = {
  versions: readonly QuoteVersion[];
  linkedApprovedVersion: Readonly<Pick<QuoteVersion, "id" | "label">> | null;
  canDecide: boolean;
  onDecision: (decision: QuoteDecision) => void;
};

const statuses = {
  sent: { label: "Enviada", color: "accent" },
  approved: { label: "Aprobada", color: "success" },
  rejected: { label: "Rechazada", color: "danger" },
} as const;
const decisions = { approved: "Aprobar", rejected: "Rechazar" } as const;
const totalFields = [
  { key: "subtotal", label: "Subtotal" }, { key: "discount", label: "Descuento" },
  { key: "tax", label: "IVA" }, { key: "total", label: "Total" },
] as const;

function DecisionForm({ versionId, onDecision }: { versionId: string; onDecision: Props["onDecision"] }) {
  const headingId = useId();
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState<QuoteDecision["status"] | null>(null);
  const [reason, setReason] = useState("");
  const [invalidReason, setInvalidReason] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "approved") onDecision({ versionId, status });
    if (status !== "rejected") return;
    const text = reason.trim();
    if (!text) {
      setInvalidReason(true);
      reasonInput.current?.focus();
      return;
    }
    onDecision({ versionId, status, reason: text });
  }

  return (
    <form aria-labelledby={headingId} noValidate onSubmit={submit} className="grid min-w-0 gap-3 border-t border-separator pt-4">
      <h4 id={headingId} className="font-semibold">Decisión del cliente</h4>
      <RadioGroup aria-label="Respuesta del cliente" value={status} onChange={value => {
        if (value === "approved" || value === "rejected") setStatus(value);
        setInvalidReason(false);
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
      {status === "rejected" && (
        <TextField fullWidth isRequired isInvalid={invalidReason} value={reason} validationBehavior="aria"
          onChange={text => { setReason(text); setInvalidReason(false); }}>
          <Label>Motivo del rechazo</Label>
          <TextArea ref={reasonInput} rows={3} className="min-h-24 border border-(--field-border)" />
          <FieldError>Indica el motivo del rechazo.</FieldError>
        </TextField>
      )}
      <Button type="submit" className="min-h-11 @min-[25rem]:w-fit" isDisabled={!status}>Registrar decisión</Button>
    </form>
  );
}

export function QuoteVersions({ versions, linkedApprovedVersion, canDecide, onDecision }: Props) {
  const headingId = useId();
  const versionHeadingId = useId();
  const [selectedId, setSelectedId] = useState<string>();
  const version = versions.find(item => item.id === selectedId) ?? versions[0];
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
      {version ? <>
        <Select fullWidth value={version.id} onChange={key => { if (typeof key === "string") setSelectedId(key); }}>
          <Label>Versión a consultar</Label>
          <Select.Trigger className="min-h-11 border border-(--field-border)">
            <Select.Value className="whitespace-normal wrap-anywhere" /><Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {versions.map(item => {
                const label = `${item.label} · ${statuses[item.status].label}`;
                return <ListBox.Item key={item.id} id={item.id} textValue={label}>
                  <span className="wrap-anywhere">{label}</span><ListBox.ItemIndicator />
                </ListBox.Item>;
              })}
            </ListBox>
          </Select.Popover>
        </Select>
        <article aria-labelledby={versionHeadingId} className="grid min-w-0 gap-4 rounded-xl border border-separator bg-surface p-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 ref={heading} tabIndex={-1} id={versionHeadingId} className="min-w-0 font-semibold wrap-anywhere">{version.label}</h3>
            <span role="status"><Chip color={statuses[version.status].color} size="sm" variant="soft">{statuses[version.status].label}</Chip></span>
          </div>
          <dl className="grid min-w-0 gap-2 text-sm @min-[30rem]:grid-cols-2">
            <div className="min-w-0 wrap-anywhere"><dt className="text-muted">Responsable</dt><dd>{version.actor}</dd></div>
            <div className="min-w-0 wrap-anywhere"><dt className="text-muted">Fecha</dt><dd>{version.date}</dd></div>
          </dl>
          {version.status === "rejected" && version.rejectionReason && (
            <dl className="min-w-0 rounded-lg bg-background px-3 py-2 text-sm">
              <dt className="font-medium">Motivo del rechazo</dt>
              <dd className="whitespace-pre-wrap wrap-anywhere">{version.rejectionReason}</dd>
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
                    </dl>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Sin líneas registradas.</p>}
          </div>
          <dl aria-label="Totales de la versión" className="grid min-w-0 grid-cols-2 gap-3 rounded-lg bg-background px-3 py-2.5 text-sm @min-[35rem]:grid-cols-4">
            {totalFields.map(({ key, label }) => (
              <div key={key} className="min-w-0 wrap-anywhere">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className={key === "total" ? "font-semibold text-accent tabular-nums" : "tabular-nums"}>{version.totals[key]}</dd>
              </div>
            ))}
          </dl>
          {canDecide && version.status === "sent" && <DecisionForm key={version.id} versionId={version.id} onDecision={onDecision} />}
        </article>
      </> : <p className="text-sm text-muted">Aún no hay versiones para consultar.</p>}
    </section>
  );
}
