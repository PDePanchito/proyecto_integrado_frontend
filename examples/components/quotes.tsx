import { Tabs } from "@heroui/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { QuoteLinesEditor } from "../../app/features/quotes/quote-lines-editor";
import type { QuoteDraftLine } from "../../app/features/quotes/quote-lines-editor";
import { QuoteVersions } from "../../app/features/quotes/quote-versions";
import type { QuoteDecision, QuoteVersion } from "../../app/features/quotes/quote-versions";
import { ThemeSwitch } from "../../components/theme-switch";
import "./quotes.css";

const exampleLines: QuoteDraftLine[] = [
  { id: "example-material", kind: "material", description: "Filtro secador", quantity: "2", unitPrice: "14500" },
  { id: "example-labor", kind: "labor", description: "Instalación y prueba de funcionamiento", quantity: "3", unitPrice: "22500" },
];

const linkedApprovedVersion = { id: "PR-104-v1", label: "Versión 1" };
const exampleVersions: QuoteVersion[] = [
  {
    id: "PR-104-v2",
    label: "Versión 2",
    status: "sent",
    actor: "Elena Soto (ejemplo)",
    date: "11-12-2026",
    lines: [
      { id: "v2-material", kind: "material", description: "Filtro secador", quantity: "3", unitPrice: "$14.500" },
      { id: "v2-labor", kind: "labor", description: "Instalación y prueba de funcionamiento", quantity: "4", unitPrice: "$22.500" },
    ],
    totals: { subtotal: "$133.500", discount: "$3.500", tax: "$24.700", total: "$154.700" },
  },
  {
    ...linkedApprovedVersion,
    status: "approved",
    actor: "Patricio Vera (ejemplo)",
    date: "10-12-2026",
    lines: [
      { id: "v1-material", kind: "material", description: "Filtro secador", quantity: "2", unitPrice: "$14.500" },
      { id: "v1-labor", kind: "labor", description: "Instalación y prueba de funcionamiento", quantity: "3", unitPrice: "$22.500" },
    ],
    totals: { subtotal: "$96.500", discount: "$0", tax: "$18.335", total: "$114.835" },
  },
];

function QuotePreview() {
  const [lines, setLines] = useState(exampleLines);
  const [versions, setVersions] = useState(exampleVersions);

  function handleDecision(decision: QuoteDecision) {
    setVersions(current => current.map(version => {
      if (version.id !== decision.versionId || version.status !== "sent") return version;
      return {
        ...version,
        status: decision.status,
        actor: "Daniela Muñoz (ejemplo)",
        date: "12-12-2026",
        rejectionReason: decision.status === "rejected" ? decision.reason : undefined,
      };
    }));
  }

  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-6 text-foreground sm:px-8 sm:py-10">
      <header className="overflow-hidden rounded-2xl bg-surface shadow-surface">
        <div className="flex flex-wrap items-start justify-between gap-4 p-4 sm:p-6">
          <div>
            <p className="text-sm font-semibold text-accent">FYAG · Omega</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Presupuesto de ejemplo</h1>
            <p className="mt-2 text-sm text-muted">Datos ficticios. Los cambios se pierden al recargar esta vista local.</p>
          </div>
          <ThemeSwitch />
        </div>

        <dl className="grid gap-4 border-t border-separator px-4 py-4 sm:grid-cols-2 sm:px-6">
          <div>
            <dt className="text-sm text-muted">Cliente</dt>
            <dd className="mt-1 font-medium">Frutícola Valle Azul</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Obra asociada</dt>
            <dd className="mt-1 font-medium">Mantención de cámara de frío</dd>
          </div>
        </dl>
      </header>

      <Tabs defaultSelectedKey="draft" className="min-w-0">
        <Tabs.List aria-label="Vistas del presupuesto" className="max-w-full">
          <Tabs.Tab id="draft" className="min-h-11">Borrador<Tabs.Indicator /></Tabs.Tab>
          <Tabs.Tab id="history" className="min-h-11">Historial y decisión<Tabs.Indicator /></Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel id="draft" className="grid min-w-0 gap-4 pt-4">
          <p className="text-sm text-muted">El borrador solo permite editar líneas. Los importes del historial son ejemplos fijos.</p>
          <QuoteLinesEditor value={lines} onChange={setLines} />
        </Tabs.Panel>
        <Tabs.Panel id="history" className="min-w-0 pt-4">
          <QuoteVersions
            versions={versions}
            linkedApprovedVersion={linkedApprovedVersion}
            canDecide
            onDecision={handleDecision}
          />
        </Tabs.Panel>
      </Tabs>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <I18nProvider locale="es-CL">
    <QuotePreview />
  </I18nProvider>,
);
