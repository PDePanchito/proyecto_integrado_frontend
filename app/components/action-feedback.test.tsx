import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { ActionAlert, ActionFeedback, useNotify } from "./action-feedback";

function Actions() {
  const notify = useNotify();
  return <>
    <button onClick={() => notify("success", "Guardado")}>Guardar</button>
    <button onClick={() => notify("danger", "Error de envío")}>Enviar</button>
  </>;
}

it("shows only the latest notification and drops it when the session is suspended", async () => {
  const ui = (suspended: boolean) => <ActionFeedback suspended={suspended}><Actions /></ActionFeedback>;
  const { rerender } = render(ui(false));
  await userEvent.click(screen.getByText("Guardar"));
  expect(await screen.findByText("Guardado")).toBeVisible();
  await userEvent.click(screen.getByText("Enviar"));
  expect(await screen.findByText("Error de envío")).toBeVisible();
  expect(screen.queryByText("Guardado")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cerrar aviso" })).toBeVisible();
  rerender(ui(true));
  rerender(ui(false));
  expect(screen.queryByText("Error de envío")).not.toBeInTheDocument();
});

it("keeps the error and its recovery text available inline", () => {
  render(<ActionAlert status="danger" title="Error al guardar">Revisa la conexión.</ActionAlert>);
  expect(screen.getByRole("alert")).toHaveTextContent("Revisa la conexión.");
});
