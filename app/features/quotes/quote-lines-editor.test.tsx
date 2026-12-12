import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { QuoteLinesEditor, type QuoteDraftLine } from "./quote-lines-editor";

it("edits both line types as draft text and moves focus when lines are added or removed", async () => {
  const user = userEvent.setup();
  const change = vi.fn<(lines: QuoteDraftLine[]) => void>();

  function Draft() {
    const [value, setValue] = useState<QuoteDraftLine[]>([]);
    return <QuoteLinesEditor value={value} onChange={next => { setValue(next); change(next); }} />;
  }

  render(<Draft />);

  const addMaterial = screen.getByRole("button", { name: "Agregar material" });
  expect(screen.getByRole("status")).toHaveTextContent("Aún no hay líneas en el presupuesto.");
  await user.tab();
  expect(addMaterial).toHaveFocus();
  await user.keyboard("{Enter}");

  const [material] = change.mock.lastCall![0];
  expect(material).toMatchObject({ kind: "material", description: "", quantity: "", unitPrice: "" });
  const materialFields = within(screen.getByRole("group", { name: "Material · Línea 1" }));
  const materialDescription = materialFields.getByRole("textbox", { name: "Descripción" });
  expect(materialDescription).toHaveFocus();
  await user.type(materialDescription, "Tubería de cobre");
  expect(materialDescription).toHaveFocus();
  await user.type(materialFields.getByRole("textbox", { name: "Cantidad" }), "1,250");
  await user.type(materialFields.getByRole("textbox", { name: "Precio unitario" }), "12500.005");

  await user.click(screen.getByRole("button", { name: "Agregar mano de obra" }));
  const laborFields = within(screen.getByRole("group", { name: "Mano de obra · Línea 2" }));
  const laborDescription = laborFields.getByRole("textbox", { name: "Descripción" });
  expect(laborDescription).toHaveFocus();
  await user.type(laborDescription, "Instalación");
  await user.type(laborFields.getByRole("textbox", { name: "Cantidad" }), "2");
  await user.type(laborFields.getByRole("textbox", { name: "Precio unitario" }), "18000");

  const [editedMaterial, labor] = change.mock.lastCall![0];
  expect(editedMaterial).toEqual({ ...material, description: "Tubería de cobre", quantity: "1,250", unitPrice: "12500.005" });
  expect(labor).toMatchObject({ kind: "labor", description: "Instalación", quantity: "2", unitPrice: "18000" });
  expect(labor.id).not.toBe(material.id);

  await user.click(materialFields.getByRole("button", { name: "Quitar material de la línea 1" }));
  const remaining = within(screen.getByRole("group", { name: "Mano de obra · Línea 1" }));
  expect(remaining.getByRole("textbox", { name: "Descripción" })).toBe(laborDescription);
  expect(laborDescription).toHaveFocus();
  expect(change).toHaveBeenLastCalledWith([labor]);

  await user.click(remaining.getByRole("button", { name: "Quitar mano de obra de la línea 1" }));
  expect(screen.getByRole("status")).toHaveTextContent("Aún no hay líneas en el presupuesto.");
  expect(addMaterial).toHaveFocus();
  expect(change).toHaveBeenLastCalledWith([]);
});
