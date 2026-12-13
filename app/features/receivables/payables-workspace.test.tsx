import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { fillField } from "../../../tests/date-fields";
import { supplierFixture } from "../suppliers/supplier.fixtures";
import { CollectionsWorkspace } from "./collections-workspace";
import type { PayableDto, ReceivablePaymentDto } from "./receivables-api";

const invoice: PayableDto = {
  id: 41, supplierId: supplierFixture.id, supplierName: supplierFixture.legalName,
  documentNumber: "FAC-DEMO-2001", amount: "80000.00", paidAmount: "0.00", balance: "80000.00",
  dueOn: "2026-12-20", currency: "CLP", status: "pending", paymentCount: 0,
};

const payment: ReceivablePaymentDto = {
  id: 73, documentId: invoice.id, paidOn: "2026-12-12", amount: "20000.00", reference: "TR-CXP-1",
  registeredAt: "2026-12-12T16:00:00.000Z",
  registeredBy: { id: 8, username: "finance.demo", displayName: "Finanzas Demo" },
};

function page<T>(items: T[], url: URL) {
  const limit = Number(url.searchParams.get("limit"));
  const offset = Number(url.searchParams.get("offset"));
  return Response.json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
}

function open() {
  const router = createMemoryRouter([{ path: "/panel/payables", element: <CollectionsWorkspace payable /> }],
    { initialEntries: ["/panel/payables"] });
  return render(<RouterProvider router={router} />);
}

afterEach(() => vi.unstubAllGlobals());

it("replays lost invoice and payment receipts with the original keys and shows a 60,000 balance", async () => {
  const user = userEvent.setup();
  let current: PayableDto | undefined;
  const history: ReceivablePaymentDto[] = [];
  const writes: { path: string; key: string | null; payload: unknown }[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === "POST") {
      writes.push({ path: url.pathname, key: new Headers(init.headers).get("Idempotency-Key"), payload: JSON.parse(String(init.body)) });
      if (url.pathname === "/api/payables") {
        if (!current) {
          current = invoice;
          throw new TypeError("Response lost after commit");
        }
        return Response.json(current, { status: 201 });
      }
      if (url.pathname === "/api/payables/41/payments" && current) {
        if (!history.length) {
          history.push(payment);
          current = { ...current, paidAmount: payment.amount, balance: "60000.00", paymentCount: 1 };
          throw new TypeError("Response lost after commit");
        }
        return Response.json({ payment, balance: current.balance }, { status: 201 });
      }
    }
    if (url.pathname === "/api/suppliers" && url.searchParams.get("isActive") === "true") return page([supplierFixture], url);
    if (url.pathname === "/api/payables") return page(current ? [current] : [], url);
    if (url.pathname === "/api/payables/41") return Response.json(current);
    if (url.pathname === "/api/payables/41/payments") return page(history, url);
    throw new Error(`Unexpected path ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetcher);
  open();

  await user.click(screen.getByRole("button", { name: "Nueva factura" }));
  const selector = await screen.findByRole("button", { name: /Proveedor$/ });
  await screen.findByText("Selecciona un proveedor");
  await user.click(selector);
  await user.click(await screen.findByRole("option", { name: new RegExp(supplierFixture.legalName) }));
  expect(screen.queryByText("Obra (opcional)")).not.toBeInTheDocument();
  fillField("Número de factura", " FAC-DEMO-2001 ");
  fillField("Monto de la factura (CLP)", "80000");
  fillField("Fecha de vencimiento", invoice.dueOn);
  await user.click(screen.getByRole("button", { name: "Registrar factura" }));
  const retryInvoice = await screen.findByRole("button", { name: "Reintentar el mismo envío" });
  expect(screen.getByRole("button", { name: "Volver a facturas" })).toBeDisabled();
  await user.click(retryInvoice);

  const card = within(await screen.findByRole("article", { name: `Factura ${invoice.documentNumber}` }));
  expect(card.getAllByText("$80.000")).toHaveLength(2);
  expect(card.getByText(supplierFixture.legalName)).toBeVisible();
  expect(fetcher.mock.calls.some(([input]) => String(input).includes("/payments"))).toBe(false);
  await user.click(card.getByRole("button", { name: /Registrar pago/ }));

  await screen.findByText("Sin pagos registrados.");
  fillField("Fecha del pago", payment.paidOn);
  fillField("Monto del pago (CLP)", "20000");
  fillField("Referencia", payment.reference);
  await user.click(screen.getByRole("button", { name: "Registrar pago" }));
  const replay = await screen.findByRole("button", { name: "Reintentar el mismo envío" });
  expect(screen.getByRole("button", { name: "Volver a facturas" })).toBeDisabled();
  expect(screen.getByLabelText("Referencia")).toBeDisabled();
  await user.click(replay);

  expect(await screen.findByText("Pago registrado.")).toBeVisible();
  expect(await screen.findByText(/Saldo \$60\.000/)).toBeVisible();
  expect(await screen.findAllByText(payment.reference)).toHaveLength(1);
  expect(screen.getByText(payment.registeredBy.displayName)).toBeVisible();
  expect(writes).toEqual([
    { path: "/api/payables", key: expect.stringMatching(/^[\da-f-]{36}$/i),
      payload: { supplierId: supplierFixture.id, documentNumber: invoice.documentNumber, amount: "80000.00", dueOn: invoice.dueOn } },
    writes[0],
    { path: "/api/payables/41/payments", key: expect.stringMatching(/^[\da-f-]{36}$/i),
      payload: { amount: "20000.00", paidOn: payment.paidOn, reference: payment.reference } },
    writes[2],
  ]);
  expect(writes[0].key).not.toBe(writes[2].key);
});

it("requests the selected state and next page from the server", async () => {
  const user = userEvent.setup();
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    const invoices = Array.from({ length: 21 }, (_, i) => ({ ...invoice, id: i + 1, documentNumber: `F-${i + 1}` }));
    return page(invoices.filter(item => !url.searchParams.has("status") || item.status === url.searchParams.get("status")), url);
  });
  vi.stubGlobal("fetch", fetcher);
  open();

  await screen.findByRole("article", { name: "Factura F-1" });
  await user.click(screen.getByRole("button", { name: /Estado de la factura/ }));
  await user.click(await screen.findByRole("option", { name: "Pendiente" }));
  const pages = await screen.findByRole("navigation", { name: "Páginas de facturas por pagar" });
  await user.click(within(pages).getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByRole("article", { name: "Factura F-21" })).toBeVisible();
  const urls = fetcher.mock.calls.map(([input]) => new URL(String(input)));
  expect(urls.map(url => [url.pathname, url.searchParams.get("status"), url.searchParams.get("offset")])).toEqual([
    ["/api/payables", null, "0"], ["/api/payables", "pending", "0"], ["/api/payables", "pending", "20"],
  ]);
});

it.each(["invoice", "payment"] as const)("ignores a late 401 for an unmounted %s form but reports a current one", async operation => {
  const user = userEvent.setup();
  const signals: (AbortSignal | null | undefined)[] = [];
  let finish!: (value: Response) => void;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === "POST") {
      signals.push(init.signal);
      return new Promise<Response>(resolve => { finish = resolve; });
    }
    if (url.pathname === "/api/suppliers") return page([supplierFixture], url);
    if (url.pathname === "/api/payables") return page([invoice], url);
    if (url.pathname === "/api/payables/41") return Response.json(invoice);
    if (url.pathname === "/api/payables/41/payments") return page([], url);
    throw new Error(`Unexpected path ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetcher);
  const sessionRequired = vi.fn();
  window.addEventListener("omega:session-required", sessionRequired);
  const expiration = () => Response.json({ code: "SESSION_REQUIRED" }, { status: 401 });

  async function submit() {
    if (operation === "invoice") {
      await user.click(await screen.findByRole("button", { name: "Nueva factura" }));
      await screen.findByText("Selecciona un proveedor");
      await user.click(screen.getByRole("button", { name: /Proveedor$/ }));
      await user.click(await screen.findByRole("option", { name: new RegExp(supplierFixture.legalName) }));
      fillField("Número de factura", invoice.documentNumber);
      fillField("Monto de la factura (CLP)", invoice.amount);
      fillField("Fecha de vencimiento", invoice.dueOn);
      await user.click(screen.getByRole("button", { name: "Registrar factura" }));
    } else {
      const card = within(await screen.findByRole("article", { name: `Factura ${invoice.documentNumber}` }));
      await user.click(card.getByRole("button", { name: /Registrar pago/ }));
      await screen.findByText("Sin pagos registrados.");
      fillField("Fecha del pago", payment.paidOn);
      fillField("Monto del pago (CLP)", payment.amount);
      fillField("Referencia", payment.reference);
      await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    }
  }

  try {
    const previous = open();
    await submit();
    expect(signals).toHaveLength(1);
    const finishPrevious = finish;
    previous.unmount();

    open();
    await submit();
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    await act(async () => finishPrevious(expiration()));
    expect(sessionRequired).not.toHaveBeenCalled();

    await act(async () => finish(expiration()));
    await waitFor(() => expect(sessionRequired).toHaveBeenCalledOnce());
  } finally {
    window.removeEventListener("omega:session-required", sessionRequired);
  }
});
