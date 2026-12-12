import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { fillField } from "../../../tests/date-fields";
import { DocumentEntry } from "./document-entry";

const clients = [
  { id: "client-1", label: "Frutícola Valle Azul", jobs: [{ id: "job-1", label: "Cámara de frío" }] },
  { id: "client-2", label: "Productora Las Araucarias", jobs: [{ id: "job-2", label: "Revisión de equipo" }] },
];

it("clears the job when the client changes and submits the selected client's job", async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  render(<DocumentEntry clients={clients} onSubmit={onSubmit} />);

  async function choose(field: RegExp, option: string) {
    await user.click(screen.getByRole("button", { name: field }));
    await user.click(await screen.findByRole("option", { name: option }));
  }

  await choose(/Cliente/, "Frutícola Valle Azul");
  await choose(/Obra \(opcional\)/, "Cámara de frío");
  await choose(/Cliente/, "Productora Las Araucarias");
  const job = screen.getByRole("button", { name: /Obra \(opcional\)/ });
  expect(job).toHaveTextContent("Sin obra asociada");
  await user.click(job);
  expect(await screen.findByRole("option", { name: "Revisión de equipo" })).toBeVisible();
  expect(screen.queryByRole("option", { name: "Cámara de frío" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "Revisión de equipo" }));

  fillField("Número de documento", "  FV-1043  ");
  fillField("Monto del documento (CLP)", "82500,5");
  fillField("Fecha de vencimiento", "2026-12-31");
  await user.click(screen.getByRole("button", { name: "Registrar documento" }));

  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
    clientId: "client-2", jobId: "job-2", documentNumber: "FV-1043", amount: "82500.50", dueOn: "2026-12-31",
  });
});
