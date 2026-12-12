import { useState } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { QuoteLinesEditor } from "../../app/features/quotes/quote-lines-editor";
import type { QuoteDraftLine } from "../../app/features/quotes/quote-lines-editor";
import { ThemeSwitch } from "../../components/theme-switch";
import "./quotes.css";

const exampleLines: QuoteDraftLine[] = [
  { id: "example-material", kind: "material", description: "Filtro secador", quantity: "2", unitPrice: "14500" },
  { id: "example-labor", kind: "labor", description: "Instalación y prueba de funcionamiento", quantity: "3", unitPrice: "22500" },
];

function QuoteDraftPreview() {
  const [lines, setLines] = useState(exampleLines);

  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-6 text-foreground sm:px-8 sm:py-10">
      <header className="overflow-hidden rounded-2xl bg-surface shadow-surface">
        <div className="flex flex-wrap items-start justify-between gap-4 p-4 sm:p-6">
          <div>
            <p className="text-sm font-semibold text-accent">FYAG · Omega</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Borrador de presupuesto</h1>
            <p className="mt-2 text-sm text-muted">Ejemplo local con datos ficticios. No calcula totales ni guarda cambios.</p>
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

      <QuoteLinesEditor value={lines} onChange={setLines} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <I18nProvider locale="es-CL">
    <QuoteDraftPreview />
  </I18nProvider>,
);
