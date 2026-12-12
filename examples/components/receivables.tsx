import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { ReceivableList } from "../../app/features/receivables/receivable-list";
import type { ReceivableDocument } from "../../app/features/receivables/receivable-list";
import { ThemeSwitch } from "../../components/theme-switch";
import "./receivables.css";

const documents: ReceivableDocument[] = [
  {
    id: "FV-1041",
    client: "Frutícola Valle Azul",
    job: "Mantención de cámara de frío",
    amount: "$100.000",
    balance: "$70.000",
    dueDate: "05-12-2026",
    status: "overdue",
    payments: [
      { id: "AB-001", date: "04-12-2026", amount: "$30.000", reference: "TR-4012", recordedBy: "Finanzas Demo" },
    ],
  },
  {
    id: "FV-1042",
    client: "Productora Las Araucarias",
    job: "Revisión de equipo de refrigeración",
    amount: "$85.000",
    balance: "$85.000",
    dueDate: "20-12-2026",
    status: "pending",
    payments: [],
  },
];

function ReceivablesPreview() {
  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-6 text-foreground sm:px-8 sm:py-10">
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl bg-surface p-4 shadow-surface sm:p-6">
        <div>
          <p className="text-sm font-semibold text-accent">FYAG · Omega</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Cuentas por cobrar</h1>
          <p className="mt-2 text-sm text-muted">
            Consulta de ejemplo al <time dateTime="2026-12-12">12 de diciembre de 2026</time>. Datos ficticios.
          </p>
        </div>
        <ThemeSwitch />
      </header>

      <ReceivableList documents={documents} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <I18nProvider locale="es-CL">
    <ReceivablesPreview />
  </I18nProvider>,
);
