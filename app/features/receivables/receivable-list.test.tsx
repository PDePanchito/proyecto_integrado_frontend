import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { ReceivableList, type ReceivableDocument } from "./receivable-list";

const documents: ReceivableDocument[] = [
  {
    id: "FAC-101", client: "Agrícola Demo SpA", job: "Mantención cámara fría", amount: "$100.000",
    balance: "$70.000", dueDate: "19-12-2026", status: "pending",
    payments: [{ id: "A-001", date: "10-12-2026", amount: "$30.000", reference: "Transferencia DEMO-123", recordedBy: "Finanzas Demo" }],
  },
  {
    id: "FAC-102", client: "Agrícola Demo SpA", job: "Mantención cámara fría", amount: "$40.000",
    balance: "$0", dueDate: "02-12-2026", status: "paid", payments: [],
  },
];

it("filters supplied documents by status and opens the selected document's payment history", async () => {
  const user = userEvent.setup();
  render(<ReceivableList documents={documents} />);

  const filter = screen.getByRole("button", { name: /Estado del documento/ });
  expect(screen.getByRole("status")).toHaveTextContent("2 documentos.");
  expect(screen.getByRole("article", { name: "Documento FAC-102" })).toHaveTextContent("Pagado");
  await user.click(filter);
  await user.click(await screen.findByRole("option", { name: "Vencido" }));
  expect(screen.getByRole("status")).toHaveTextContent("No hay documentos con el estado seleccionado.");

  await user.click(filter);
  await user.click(await screen.findByRole("option", { name: "Pendiente" }));
  expect(screen.getByRole("status")).toHaveTextContent("1 documento.");
  expect(screen.queryByRole("article", { name: "Documento FAC-102" })).not.toBeInTheDocument();
  const invoice = within(screen.getByRole("article", { name: "Documento FAC-101" }));
  for (const text of ["Agrícola Demo SpA", "Mantención cámara fría", "$100.000", "$70.000", "19-12-2026", "Pendiente"]) {
    expect(invoice.getByText(text)).toBeVisible();
  }

  const history = invoice.getByRole("button", { name: "Abonos (1) del documento FAC-101" });
  expect(history).toHaveAttribute("aria-expanded", "false");
  await waitFor(() => {
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(filter).toHaveFocus();
  });
  await user.tab();
  expect(history).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(history).toHaveAttribute("aria-expanded", "true");
  for (const text of ["10-12-2026", "$30.000", "Transferencia DEMO-123", "Finanzas Demo"]) {
    expect(invoice.getByText(text)).toBeVisible();
  }
});
