import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { fillField } from "../../../tests/date-fields";
import { PaymentEntry, type PaymentSubmission, type PaymentSubmissionResult } from "./payment-entry";

const documentProps = { documentId: "doc-1", documentLabel: "FV-1041", remainingBalance: "70000.10" };

function fillPayment(amount: string) {
  fillField("Fecha del abono", "2026-12-12");
  fillField("Monto del abono (CLP)", amount);
  fillField("Referencia", "  TRANSF-123  ");
}

it("requires the date, a positive amount and a reference and rejects amounts above the exact balance", async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  render(<PaymentEntry {...documentProps} onSubmit={onSubmit} />);
  const submit = screen.getByRole("button", { name: "Registrar abono" });

  await user.click(submit);
  expect(screen.getByText("Ingresa una fecha válida.")).toBeVisible();
  expect(screen.getByText("Ingresa la referencia del abono.")).toBeVisible();
  fillPayment("0");
  for (const amount of ["0", "-1"]) {
    fillField("Monto del abono (CLP)", amount);
    await user.click(submit);
    expect(screen.getByText(/Ingresa un monto mayor que cero/)).toBeVisible();
  }
  fillField("Monto del abono (CLP)", "70000.11");
  await user.click(submit);
  expect(screen.getByText("El monto debe quedar dentro del saldo pendiente.")).toBeVisible();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("prevents simultaneous sends and retries the original payment after an uncertain response", async () => {
  const user = userEvent.setup();
  let rejectFirst!: (reason: Error) => void;
  const firstResponse = new Promise<PaymentSubmissionResult>((_, reject) => { rejectFirst = reject; });
  const onSubmit = vi.fn<(payment: PaymentSubmission) => Promise<PaymentSubmissionResult>>()
    .mockReturnValueOnce(firstResponse).mockResolvedValueOnce({ status: "confirmed" });
  const onLockedChange = vi.fn();
  const view = render(<PaymentEntry {...documentProps} onSubmit={onSubmit} onLockedChange={onLockedChange} />);
  fillPayment("70000,1");

  await user.click(screen.getByRole("button", { name: "Registrar abono" }));
  expect(screen.getByRole("button", { name: "Registrando…" })).toBeDisabled();
  fireEvent.submit(screen.getByRole("form", { name: /FV-1041/ }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  const original = onSubmit.mock.calls[0][0];
  expect(original).toEqual({
    documentId: "doc-1", date: "2026-12-12", amount: "70000.10", reference: "TRANSF-123",
    idempotencyKey: expect.any(String),
  });
  expect(onLockedChange.mock.calls).toEqual([[true]]);

  await act(async () => { rejectFirst(new Error("Connection lost")); });
  expect(screen.getByRole("alert")).toHaveTextContent("El abono pudo haberse registrado.");
  expect(screen.getByRole("textbox", { name: "Referencia" })).toBeDisabled();
  view.rerender(<PaymentEntry {...documentProps} remainingBalance="0.00" onSubmit={onSubmit}
    onLockedChange={onLockedChange} />);
  await user.click(screen.getByRole("button", { name: "Reintentar el mismo envío" }));
  expect(onSubmit.mock.calls).toEqual([[original], [original]]);
  expect(screen.getByRole("status")).toHaveTextContent("Abono registrado.");
  expect(onLockedChange.mock.calls).toEqual([[true], [false]]);
});

it("unlocks editing after a definitive rejection and gives the corrected payment a new key", async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn<(payment: PaymentSubmission) => Promise<PaymentSubmissionResult>>()
    .mockResolvedValueOnce({ status: "rejected", message: "Revisa la referencia e inténtalo de nuevo." })
    .mockResolvedValueOnce({ status: "confirmed" });
  const onLockedChange = vi.fn();
  render(<PaymentEntry {...documentProps} onSubmit={onSubmit} onLockedChange={onLockedChange} />);
  fillPayment("10.20");

  await user.click(screen.getByRole("button", { name: "Registrar abono" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Revisa la referencia");
  expect(onLockedChange.mock.calls).toEqual([[true], [false]]);
  fillField("Referencia", "TRANSF-124");
  await user.click(screen.getByRole("button", { name: "Registrar abono" }));
  const [first, corrected] = onSubmit.mock.calls.map(([payment]) => payment);
  expect(corrected).toMatchObject({ amount: "10.20", reference: "TRANSF-124" });
  expect(corrected.idempotencyKey).not.toBe(first.idempotencyKey);
});
