import { Button, Form } from "@heroui/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { LabeledField } from "../../app/components/labeled-field";
import { CollectionFeedback } from "../../app/components/collection-feedback";
import { RecordTable } from "../../app/components/record-table";
import { ConfirmAction } from "../../app/components/confirm-action";
import "../../app/tailwind.css";

const jobs = [
  { id: "OB-001", name: "Cámara de frío norte", area: "Chillán" },
  { id: "OB-002", name: "Mantenimiento de equipos de refrigeración de la planta sur", area: "Chillán Viejo" },
];

function Preview() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [state, setState] = useState<"list" | "loading" | "error">("list");
  const rows = jobs.filter(job => job.name.toLocaleLowerCase("es-CL").includes(filter));
  function reset() {
    setQuery("");
    setFilter("");
    setError("");
    setState("list");
  }

  function results() {
    if (state === "loading") {
      return <CollectionFeedback state="loading" message="Cargando obras de ejemplo…" />;
    }
    if (state === "error") {
      return (
        <CollectionFeedback
          state="error"
          message="No se pudieron cargar las obras porque se interrumpió la conexión. Revisa tu conexión y vuelve a intentarlo."
          onRetry={() => setState("list")}
        />
      );
    }
    if (rows.length === 0) {
      return <CollectionFeedback state="empty" title="Sin coincidencias" message="Prueba otro nombre o limpia el filtro." />;
    }
    return (
      <RecordTable
        label="Obras de ejemplo"
        rows={rows}
        columns={[
          { id: "name", label: "Obra", render: job => job.name },
          { id: "area", label: "Comuna", render: job => job.area },
        ]}
      />
    );
  }

  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-4 py-8 text-foreground sm:px-8">
      <header>
        <p className="text-sm font-medium text-teal-800">Omega · Datos ficticios</p>
        <h1 className="mt-1 text-3xl font-semibold">Obras de ejemplo</h1>
      </header>
      <Form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        const term = query.trim();
        if (term.length === 1) {
          setError("Escribe al menos dos caracteres o deja el campo vacío para ver todas las obras.");
          return;
        }
        setFilter(term.toLocaleLowerCase("es-CL"));
        setState("list");
      }}>
        <LabeledField label="Filtrar por nombre" name="query" value={query} error={error}
          onChange={value => { setQuery(value); setError(""); }} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11">Aplicar filtro</Button>
          <ConfirmAction trigger="Limpiar filtro" title="¿Limpiar el filtro?"
            description="Se borrará la búsqueda y volverás a ver todas las obras de ejemplo."
            confirmLabel="Limpiar" onConfirm={reset} />
        </div>
      </Form>
      <section aria-label="Resultados">{results()}</section>
      <section aria-label="Simulación" className="border-t border-gray-200 pt-4">
        <h2 className="mb-2 font-semibold">Simular estados</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" className="min-h-11" onPress={() => setState("loading")}>Ver carga</Button>
          <Button variant="secondary" className="min-h-11" onPress={() => setState("error")}>Ver error</Button>
          <Button variant="secondary" className="min-h-11" onPress={() => setState("list")}>Ver resultados</Button>
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<I18nProvider locale="es-CL"><Preview /></I18nProvider>);
