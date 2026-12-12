import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { fillField } from "../../../tests/date-fields";
import { clientFixture } from "../clients/client.fixtures";
import { CollectionsWorkspace } from "./collections-workspace";
import type { ReceivableDto, ReceivablePaymentDto } from "./receivables-api";

const document: ReceivableDto = {
  id: 41, documentNumber: "FV-1041", clientId: clientFixture.id, clientName: clientFixture.legalName,
  jobId: 31, jobName: "Instalación", currency: "CLP", amount: "100000.00",
  paidAmount: "0.00", balance: "100000.00", paymentCount: 0, dueOn: "2026-12-05", status: "overdue",
};

const payment: ReceivablePaymentDto = {
  id: 73, documentId: document.id, paidOn: "2026-12-04", amount: "30000.00", reference: "TR-4012",
  registeredAt: "2026-12-04T16:00:00.000Z",
  registeredBy: { id: 8, username: "finance.demo", displayName: "Finanzas Demo" },
};

const page = <T,>(items: T[], url: URL) => {
  const limit = Number(url.searchParams.get("limit"));
  const offset = Number(url.searchParams.get("offset"));
  return Response.json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
};

function open() {
  const router = createMemoryRouter([
    { path: "/panel/collections", Component: CollectionsWorkspace },
    { path: "/panel/office", element: <h1>Oficina</h1> },
  ], { initialEntries: ["/panel/collections"] });
  return { ...render(<RouterProvider router={router} />), router };
}

const postCalls = (fetcher: ReturnType<typeof vi.fn<typeof fetch>>) =>
  fetcher.mock.calls.flatMap(([, init]) => init?.method === "POST"
    ? [{ body: JSON.parse(String(init.body)), key: new Headers(init.headers).get("Idempotency-Key") }]
    : []);

afterEach(() => vi.unstubAllGlobals());

it("replays a lost payment response once and reads the persisted balance and history after reload", async () => {
  let current = document;
  let storedKey: string | null = null;
  const payments: ReceivablePaymentDto[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/receivables") return page([current], url);
    if (url.pathname === "/api/receivables/41") return Response.json(current);
    if (url.pathname === "/api/receivables/41/payments") {
      if (init?.method !== "POST") return page(payments, url);
      const key = new Headers(init.headers).get("Idempotency-Key");
      if (storedKey === key) return Response.json({ payment, balance: "70000.00" }, { status: 201 });
      storedKey = key;
      payments.unshift(payment);
      current = { ...current, paidAmount: "30000.00", balance: "70000.00", paymentCount: payments.length };
      throw new TypeError("Response lost after commit");
    }
    return Response.json({}, { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);

  const user = userEvent.setup();
  const { router, unmount } = open();
  const invoice = await screen.findByRole("article", { name: "Documento FV-1041" });
  expect(within(invoice).getAllByText("$100.000")).toHaveLength(2);
  expect(fetcher.mock.calls.map(([request]) => new URL(String(request)).pathname)).toEqual(["/api/receivables"]);

  await user.click(within(invoice).getByRole("button", { name: /Registrar abono/ }));
  await screen.findByText("Sin abonos registrados.");
  fillField("Fecha del abono", payment.paidOn);
  fillField("Monto del abono (CLP)", "30000");
  fillField("Referencia", " TR-4012 ");
  await user.click(screen.getByRole("button", { name: "Registrar abono" }));

  const replay = await screen.findByRole("button", { name: "Reintentar el mismo envío" });
  expect(screen.getByLabelText("Monto del abono (CLP)")).toBeDisabled();
  expect(screen.getByLabelText("Referencia")).toHaveValue(" TR-4012 ");
  expect(screen.getByRole("button", { name: "Volver a documentos" })).toBeDisabled();
  await act(async () => { await router.navigate("/panel/office"); });
  expect(screen.getByText("Confirma el envío antes de salir de Cobros.")).toBeVisible();
  expect(router.state.location.pathname).toBe("/panel/collections");

  await user.click(replay);
  expect(await screen.findByText("Abono registrado.")).toBeVisible();
  expect(await screen.findByText(/Saldo \$70\.000/)).toBeVisible();
  expect(await screen.findByText("Finanzas Demo")).toBeVisible();
  expect(screen.getByText("TR-4012")).toBeVisible();
  expect(payments).toHaveLength(1);
  const payload = { paidOn: payment.paidOn, amount: "30000.00", reference: "TR-4012" };
  expect(postCalls(fetcher)).toEqual([{ body: payload, key: storedKey }, { body: payload, key: storedKey }]);
  expect(storedKey).toMatch(/^[a-f\d-]{36}$/i);

  unmount();
  open();
  const persisted = within(await screen.findByRole("article", { name: "Documento FV-1041" }));
  expect(persisted.getByText("$70.000")).toBeVisible();
  expect(screen.queryByText("TR-4012")).not.toBeInTheDocument();
  await user.click(persisted.getByRole("button", { name: "Abonos (1) del documento FV-1041" }));
  expect(await screen.findByText("TR-4012")).toBeVisible();
  expect(screen.getByText("$30.000")).toBeVisible();
  expect(screen.getByText("04-12-2026")).toBeVisible();
});

it("loads the active client and finalized job, then retries document creation with the original key", async () => {
  let created: ReceivableDto | undefined;
  const job = {
    id: 31, jobCode: "OBR-031", name: "Instalación", location: "Chillán", status: "finalizada", version: 2,
    client: { id: clientFixture.id, name: clientFixture.legalName }, startDate: "2026-11-20", endDate: "2026-12-03",
  };
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/clients") return page([clientFixture], url);
    if (url.pathname === "/api/jobs" && url.searchParams.get("clientId") === String(clientFixture.id)) {
      return page([job], url);
    }
    if (url.pathname === "/api/receivables") {
      if (init?.method !== "POST") return page(created ? [created] : [], url);
      if (created) return Response.json(created, { status: 201 });
      created = document;
      throw new TypeError("Response lost after commit");
    }
    return Response.json({}, { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);

  const user = userEvent.setup();
  open();
  expect(await screen.findByText("Aún no hay documentos por cobrar.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Nuevo documento" }));
  const client = await screen.findByRole("button", { name: /Selecciona un cliente Cliente/ });
  await user.click(client);
  await user.click(await screen.findByRole("option", { name: /Empresa ficticia/ }));
  const jobSelect = screen.getByRole("button", { name: /Obra \(opcional\)/ });
  await waitFor(() => expect(jobSelect).toBeEnabled());
  await user.click(jobSelect);
  await user.click(await screen.findByRole("option", { name: "OBR-031 · Instalación" }));
  fillField("Número de documento", " FV-1041 ");
  fillField("Monto del documento (CLP)", "100000");
  fillField("Fecha de vencimiento", "2026-12-05");
  await user.click(screen.getByRole("button", { name: "Registrar documento" }));

  const replay = await screen.findByRole("button", { name: "Reintentar el mismo envío" });
  expect(screen.getByLabelText("Número de documento")).toHaveValue(" FV-1041 ");
  expect(screen.getByRole("button", { name: "Volver a documentos" })).toBeDisabled();
  await user.click(replay);
  expect(await screen.findByText("Documento FV-1041 registrado.")).toBeVisible();
  expect(await screen.findByRole("article", { name: "Documento FV-1041" })).toHaveTextContent("Instalación");
  const writes = postCalls(fetcher);
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
  expect(writes[0].body).toEqual({
    clientId: clientFixture.id, jobId: 31, documentNumber: "FV-1041", amount: "100000.00", dueOn: "2026-12-05",
  });
});

it("requests filtered document and expanded history pages from the server", async () => {
  const documents = Array.from({ length: 21 }, (_, index) => ({
    ...document, id: index + 1, documentNumber: `FV-${index + 1}`,
    paidAmount: "30000.00", balance: "70000.00", paymentCount: 21,
  }));
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.pathname === "/api/receivables/21/payments") {
      return page(Array.from({ length: 21 }, (_, index) => ({
        ...payment, documentId: 21, id: 21 - index, reference: `TR-${index + 1}`,
      })), url);
    }
    return page(url.searchParams.get("status") === "overdue" ? documents : [], url);
  });
  vi.stubGlobal("fetch", fetcher);

  const user = userEvent.setup();
  open();
  await screen.findByText("Aún no hay documentos por cobrar.");
  await user.click(screen.getByRole("button", { name: /Estado del documento/ }));
  await user.click(await screen.findByRole("option", { name: "Vencido" }));
  const documentPages = await screen.findByRole("navigation", { name: "Páginas de documentos de cobro" });
  await user.click(within(documentPages).getByRole("button", { name: "Siguiente" }));
  const invoice = await screen.findByRole("article", { name: "Documento FV-21" });
  await user.click(within(invoice).getByRole("button", { name: "Abonos (21) del documento FV-21" }));
  const historyPages = await screen.findByRole("navigation", { name: "Páginas de abonos" });
  await user.click(within(historyPages).getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByText("TR-21")).toBeVisible();
  expect(screen.queryByText("TR-20")).not.toBeInTheDocument();
  expect(fetcher.mock.calls.map(([request]) => new URL(String(request)).search)).toEqual([
    "?limit=20&offset=0", "?limit=20&offset=0&status=overdue", "?limit=20&offset=20&status=overdue",
    "?limit=20&offset=0", "?limit=20&offset=20",
  ]);
});
