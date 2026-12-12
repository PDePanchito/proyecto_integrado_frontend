import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { LabeledField } from "./labeled-field";
import { ConfirmAction } from "./confirm-action";
import { CollectionFeedback } from "./collection-feedback";
import { RecordTable } from "./record-table";

it("keeps the field value and associates the validation reason with the input", () => {
  render(<LabeledField label="Nombre de la obra" value="A" onChange={() => {}}
    hint="Usa el nombre de la obra." error="Escribe al menos dos caracteres." />);
  const input = screen.getByRole("textbox", { name: "Nombre de la obra" });
  expect(input).toHaveValue("A");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription(/Escribe al menos dos caracteres/);
});

it("shows the selected feedback state and runs a retry only on request", async () => {
  const user = userEvent.setup();
  const retry = vi.fn();
  const { rerender } = render(<CollectionFeedback state="loading" message="Cargando obras…" />);
  expect(screen.getByRole("status")).toHaveTextContent("Cargando obras…");
  rerender(<CollectionFeedback state="error" message="La conexión se interrumpió." onRetry={retry} />);
  expect(screen.getByRole("alert")).toHaveTextContent("La conexión se interrumpió.");
  expect(retry).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(retry).toHaveBeenCalledTimes(1);
  rerender(<CollectionFeedback state="empty" title="Sin coincidencias" message="Prueba otro nombre." />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Prueba otro nombre.");
});

it("identifies records by row header after filtering", () => {
  const rows = [{ id: "one", name: "Planta norte" }, { id: "two", name: "Planta sur" }];
  const table = (items: typeof rows) => <RecordTable label="Obras" rows={items}
    columns={[{ id: "name", label: "Obra", render: item => item.name }]} />;
  const { rerender } = render(table(rows));
  expect(screen.getByRole("columnheader", { name: "Obra" })).toBeVisible();
  rerender(table(rows.slice(1)));
  const grid = screen.getByRole("grid", { name: "Obras" });
  expect(within(grid).getByRole("rowheader", { name: "Planta sur" })).toBeVisible();
  expect(within(grid).queryByText("Planta norte")).not.toBeInTheDocument();
});

it("cancels without changing data and confirms only on explicit selection", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn();
  render(<ConfirmAction trigger="Limpiar filtro" title="¿Limpiar el filtro?"
    description="Se borrará la búsqueda." confirmLabel="Limpiar" onConfirm={confirm} />);
  const trigger = screen.getByRole("button", { name: "Limpiar filtro" });
  await user.click(trigger);
  const dialog = screen.getByRole("alertdialog", { name: "¿Limpiar el filtro?" });
  expect(dialog).toHaveAttribute("data-placement", "center");
  expect(dialog).toHaveAccessibleDescription("Se borrará la búsqueda.");
  expect(within(dialog).getByRole("button", { name: "Cancelar" }).parentElement).toHaveClass("flex-wrap");
  await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
  expect(confirm).not.toHaveBeenCalled();
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Limpiar" }));
  expect(confirm).toHaveBeenCalledTimes(1);
});
