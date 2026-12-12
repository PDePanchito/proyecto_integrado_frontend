import { Button } from "@heroui/react";
import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { ReceivableList } from "../../app/features/receivables/receivable-list";
import { DocumentEntry } from "../../app/features/receivables/document-entry";
import { PaymentEntry } from "../../app/features/receivables/payment-entry";
import { ThemeSwitch } from "../../components/theme-switch";
import { createReceivableDemo, customers } from "./receivable-demo";
import "./receivables.css";

function ReceivablesPreview() {
  const [demo] = useState(createReceivableDemo);
  const [page, setPage] = useState<{ kind: "list" | "new" } | { kind: "payment"; id: string }>({ kind: "list" });
  const [locked, setLocked] = useState(false);
  const [loseResponse, setLoseResponse] = useState(false);
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const [rows, setRows] = useState(() => demo.list());
  const selected = page.kind === "payment" ? rows.find(row => row.view.id === page.id) : undefined;

  useLayoutEffect(() => { heading.current?.focus(); }, [page]);

  function finish(message: string) {
    setRows(demo.list());
    setLoseResponse(false);
    setLocked(false);
    setNotice(message);
    setPage({ kind: "list" });
  }

  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-6 text-foreground sm:px-8 sm:py-10">
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl bg-surface p-4 shadow-surface sm:p-6">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-accent">FYAG · Omega</p>
          <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
            {page.kind === "list" ? "Cuentas por cobrar" : page.kind === "new" ? "Nuevo documento" : "Registrar abono"}
          </h1>
          <p className="mt-2 text-sm text-muted">
            Ensayo local al 12 de diciembre de 2026 con datos ficticios. Al recargar se pierden los cambios.
          </p>
        </div>
        <ThemeSwitch />
      </header>

      {page.kind === "list" ? <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button className="min-h-11" onPress={() => setPage({ kind: "new" })}>Nuevo documento</Button>
          {notice && <p role="status" className="font-medium wrap-anywhere">{notice}</p>}
        </div>
        <ReceivableList documents={rows.map(row => row.view)} onAddPayment={id => setPage({ kind: "payment", id })} />
      </> : <>
        <Button variant="secondary" className="min-h-11 w-fit" isDisabled={locked} onPress={() => finish("")}>
          Volver a documentos
        </Button>
        {page.kind === "new" && <DocumentEntry clients={customers} onSubmit={document => {
          if (!demo.add(document)) return "Ese número ya existe para este cliente. Revisa el documento.";
          finish(`Documento ${document.documentNumber} agregado al ensayo.`);
        }} />}
        {selected && <>
          <PaymentEntry key={selected.view.id} documentId={selected.view.id}
            documentLabel={`${selected.view.documentNumber} · ${selected.view.client} · Saldo ${selected.view.balance}`}
            remainingBalance={selected.remainingBalance} onLockedChange={setLocked}
            onSubmit={async operation => {
              if (!demo.pay(operation)) return { status: "rejected", message: "El abono no coincide con el saldo o el envío anterior. Revisa el documento." };
              if (loseResponse) {
                setLoseResponse(false);
                return { status: "uncertain" };
              }
              finish(`Abono registrado en ${selected.view.documentNumber}. Consulta el historial del documento.`);
              return { status: "confirmed" };
            }} />
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" className="size-5" checked={loseResponse} disabled={locked}
              onChange={event => setLoseResponse(event.target.checked)} />
            Simular pérdida de la próxima respuesta para probar el reintento
          </label>
        </>}
      </>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <I18nProvider locale="es-CL"><ReceivablesPreview /></I18nProvider>,
);
