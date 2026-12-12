import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { QuoteVersions, type QuoteVersion } from "./quote-versions";

const prior = {
  id: "v1", label: "Versión 1", status: "approved", actor: "Cliente Demo", date: "03-12-2026",
  lines: [{ id: "material", kind: "material", description: "Filtro de repuesto", quantity: "2,5", unitPrice: "$3.000" }],
  totals: { subtotal: "$7.500", discount: "$500", tax: "$1.330", total: "$8.330" },
} satisfies QuoteVersion;
const sent: QuoteVersion = {
  id: "v2", label: "Versión 2", status: "sent", actor: "Administración Demo", date: "10-12-2026",
  lines: [{ id: "labor", kind: "labor", description: "Mantención de cámara", quantity: "1", unitPrice: "$12.000" }],
  totals: { subtotal: "$12.000", discount: "$0", tax: "$2.280", total: "$14.280" },
};
const linkedApprovedVersion = { id: prior.id, label: `${prior.label} · OBR-010` };

it("records approval through the parent and keeps the approved job reference and earlier snapshot visible", async () => {
  const user = userEvent.setup();
  const onDecision = vi.fn();
  const view = render(<QuoteVersions versions={[sent, prior]} linkedApprovedVersion={linkedApprovedVersion} canDecide onDecision={onDecision} />);

  await user.click(screen.getByRole("radio", { name: "Aprobar" }));
  await user.click(screen.getByRole("button", { name: "Registrar decisión" }));
  expect(onDecision).toHaveBeenCalledExactlyOnceWith({ versionId: sent.id, status: "approved" });
  expect(screen.getByRole("status")).toHaveTextContent("Enviada");

  view.rerender(<QuoteVersions versions={[{ ...sent, status: "approved" }, prior]} linkedApprovedVersion={linkedApprovedVersion} canDecide onDecision={onDecision} />);
  expect(within(screen.getByRole("article", { name: "Versión 2" })).getByRole("status")).toHaveTextContent("Aprobada");
  expect(screen.queryByRole("button", { name: "Registrar decisión" })).not.toBeInTheDocument();
  expect(screen.getByText(linkedApprovedVersion.label)).toBeVisible();

  await user.click(screen.getByRole("button", { name: /Versión a consultar/ }));
  await user.click(await screen.findByRole("option", { name: "Versión 1 · Aprobada" }));
  const history = within(await screen.findByRole("article", { name: "Versión 1" }));
  for (const text of [prior.actor, prior.date, "Filtro de repuesto", "2,5", "$3.000", ...Object.values(prior.totals)]) {
    expect(history.getByText(text)).toBeVisible();
  }
  expect(screen.getByText(linkedApprovedVersion.label)).toBeVisible();
  expect(history.queryByRole("textbox")).not.toBeInTheDocument();
});

it("shows a sent version without decision controls when permission is absent", () => {
  const onDecision = vi.fn();
  render(<QuoteVersions versions={[sent]} linkedApprovedVersion={null} canDecide={false} onDecision={onDecision} />);

  expect(screen.getByRole("status")).toHaveTextContent("Enviada");
  expect(screen.queryByRole("form", { name: "Decisión del cliente" })).not.toBeInTheDocument();
  expect(onDecision).not.toHaveBeenCalled();
});

it("requires a rejection reason, focuses it, and renders the parent's recorded reason", async () => {
  const user = userEvent.setup();
  const onDecision = vi.fn();
  const view = render(<QuoteVersions versions={[sent]} linkedApprovedVersion={null} canDecide onDecision={onDecision} />);

  await user.click(screen.getByRole("radio", { name: "Rechazar" }));
  const reason = screen.getByRole("textbox", { name: /Motivo del rechazo/ });
  await user.type(reason, "   ");
  await user.click(screen.getByRole("button", { name: "Registrar decisión" }));
  expect(reason).toHaveFocus();
  expect(reason).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByText("Indica el motivo del rechazo.")).toBeVisible();
  expect(onDecision).not.toHaveBeenCalled();

  await user.type(reason, "Cliente solicita otro alcance.  ");
  await user.click(screen.getByRole("button", { name: "Registrar decisión" }));
  const rejectionReason = "Cliente solicita otro alcance.";
  expect(onDecision).toHaveBeenCalledExactlyOnceWith({ versionId: sent.id, status: "rejected", reason: rejectionReason });

  view.rerender(<QuoteVersions versions={[{ ...sent, status: "rejected", rejectionReason }]} linkedApprovedVersion={null} canDecide onDecision={onDecision} />);
  expect(screen.getByRole("status")).toHaveTextContent("Rechazada");
  expect(screen.getByText(rejectionReason)).toBeVisible();
  expect(screen.getByRole("heading", { name: sent.label })).toHaveFocus();
  expect(screen.queryByRole("form", { name: "Decisión del cliente" })).not.toBeInTheDocument();
});
