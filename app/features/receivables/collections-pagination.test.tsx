import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { fillField } from "../../../tests/date-fields";
import { clientFixture } from "../clients/client.fixtures";
import { CollectionsWorkspace } from "./collections-workspace";
import type { ReceivableDto, ReceivablePaymentDto } from "./receivables-api";

const invoice: ReceivableDto = {
  id: 41, documentNumber: "FV-PAG", clientId: clientFixture.id, clientName: clientFixture.legalName,
  jobId: null, jobName: null, currency: "CLP", amount: "100000.00", paidAmount: "0.00", balance: "100000.00",
  paymentCount: 0, dueOn: "2026-12-05", status: "overdue",
};

function page(items: unknown[], url: URL) {
  const limit = Number(url.searchParams.get("limit"));
  const offset = Number(url.searchParams.get("offset"));
  return Response.json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
}

function open() {
  const router = createMemoryRouter([{ path: "/panel/collections", Component: CollectionsWorkspace }],
    { initialEntries: ["/panel/collections"] });
  render(<RouterProvider router={router} />);
}

const pages = (name: string) => screen.findByRole("navigation", { name });
const unavailable = () => new Response(null, { status: 503 });

afterEach(() => vi.unstubAllGlobals());

const clientSelect = () => screen.getByRole("button", { name: /Cliente$/ });
const jobSelect = () => screen.getByRole("button", { name: /Obra \(opcional\)/ });

async function choose(user: ReturnType<typeof userEvent.setup>, field: () => HTMLElement, option: RegExp) {
  await waitFor(() => expect(field()).toBeEnabled());
  await user.click(field());
  await user.click(await screen.findByRole("option", { name: option }));
}

it("loads selector pages on demand, keeps off-page selections, and resets jobs for another client", async () => {
  const clients = Array.from({ length: 21 }, (_, index) => {
    // The short, synthetic RUTs contain one or two digits before the check digit.
    const number = index + 1;
    const verifier = (11 - ((number % 10) * 2 + Math.floor(number / 10) * 3) % 11) % 11;
    return { ...clientFixture, id: number, partyId: 100 + number,
      rut: `${number}-${verifier === 10 ? "K" : verifier}`, legalName: `Cliente ${String(number).padStart(2, "0")}` };
  });
  const jobs = (clientId: number) => Array.from({ length: 21 }, (_, index) => ({
    id: clientId * 100 + index + 1, jobCode: `OBR-${clientId}-${index + 1}`, name: `Obra ${index + 1}`,
    location: "Chillán", status: "finalizada", version: 2, startDate: "2026-11-20", endDate: "2026-12-03",
    client: { id: clientId, name: clients[clientId - 1].legalName },
  }));
  const reads: string[] = [];
  const writes: unknown[] = [];
  let created: ReceivableDto | undefined;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const offset = url.searchParams.get("offset");
    if (url.pathname === "/api/clients") {
      reads.push(`clients:${offset}`);
      return offset === "20" && reads.filter(call => call === "clients:20").length === 1
        ? unavailable() : page(clients, url);
    }
    if (url.pathname === "/api/jobs") {
      const clientId = Number(url.searchParams.get("clientId"));
      reads.push(`jobs:${clientId}:${offset}`);
      if (clientId === 1 && offset === "20" && reads.filter(call => call === "jobs:1:20").length === 1) return unavailable();
      return page(jobs(clientId), url);
    }
    if (url.pathname === "/api/receivables" && init?.method === "POST") {
      writes.push(JSON.parse(String(init.body)));
      created = { ...invoice, clientId: 21, clientName: clients[20].legalName, jobId: 2121, jobName: "Obra 21" };
      return Response.json(created, { status: 201 });
    }
    return page(created ? [created] : [], url);
  });
  vi.stubGlobal("fetch", fetcher);
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole("button", { name: "Nuevo documento" }));
  const clientPages = () => pages("Páginas de clientes");
  const jobPages = () => pages("Páginas de obras");
  await clientPages();
  expect(reads).toEqual(["clients:0"]);
  await choose(user, clientSelect, /Cliente 01 · /);
  await jobPages();
  expect(reads).toEqual(["clients:0", "jobs:1:0"]);
  await choose(user, jobSelect, /OBR-1-1 · Obra 1$/);
  await user.click(within(await jobPages()).getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(jobSelect()).toHaveTextContent("OBR-1-1");
  await user.click(screen.getByRole("button", { name: "Reintentar" }));
  await choose(user, jobSelect, /OBR-1-21 · Obra 21/);
  expect(reads).toEqual(["clients:0", "jobs:1:0", "jobs:1:20", "jobs:1:20"]);

  await user.click(within(await clientPages()).getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(clientSelect()).toHaveTextContent("Cliente 01");
  expect(jobSelect()).toHaveTextContent("OBR-1-21");
  await user.click(within(await clientPages()).getByRole("button", { name: "Anterior" }));
  await waitFor(() => expect(within(screen.getByRole("navigation", { name: "Páginas de clientes" }))
    .getByRole("button", { name: "Siguiente" })).toBeEnabled());
  await user.click(within(await clientPages()).getByRole("button", { name: "Siguiente" }));
  await choose(user, clientSelect, /Cliente 21 · /);
  expect(await jobPages()).toHaveTextContent("Página 1");
  expect(jobSelect()).toHaveTextContent("Sin obra asociada");
  expect(reads.slice(-4)).toEqual(["clients:20", "clients:0", "clients:20", "jobs:21:0"]);

  await user.click(within(await jobPages()).getByRole("button", { name: "Siguiente" }));
  await choose(user, jobSelect, /OBR-21-21 · Obra 21/);
  await user.click(within(await jobPages()).getByRole("button", { name: "Anterior" }));
  await user.click(within(await clientPages()).getByRole("button", { name: "Anterior" }));
  expect(clientSelect()).toHaveTextContent("Cliente 21");
  expect(jobSelect()).toHaveTextContent("OBR-21-21");

  fillField("Número de documento", invoice.documentNumber);
  fillField("Monto del documento (CLP)", invoice.amount);
  fillField("Fecha de vencimiento", invoice.dueOn);
  await user.click(screen.getByRole("button", { name: "Registrar documento" }));
  expect(await screen.findByText("Documento FV-PAG registrado.")).toBeVisible();
  expect(writes).toEqual([{ clientId: 21, jobId: 2121, documentNumber: "FV-PAG", amount: "100000.00", dueOn: "2026-12-05" }]);
});

it.each([
  ["CLIENT_INACTIVE", /El cliente ya no está activo/, "Selecciona un cliente", "Selecciona primero un cliente"],
  ["JOB_CLIENT_MISMATCH", /La obra ya no pertenece/, clientFixture.legalName, "Este cliente no tiene obras"],
] as const)("clears the rejected selection when the server returns %s", async (code, error, clientLabel, jobLabel) => {
  let rejected = false;
  const job = {
    id: 31, jobCode: "OBR-031", name: "Instalación", location: "Chillán", status: "finalizada", version: 2,
    client: { id: clientFixture.id, name: clientFixture.legalName }, startDate: "2026-11-20", endDate: "2026-12-03",
  };
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/clients") return page([clientFixture], url);
    if (url.pathname === "/api/jobs") return page(rejected ? [] : [job], url);
    if (init?.method === "POST") {
      rejected = true;
      return Response.json({ code }, { status: 409 });
    }
    return page([], url);
  }));
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole("button", { name: "Nuevo documento" }));
  await choose(user, clientSelect, /Empresa ficticia/);
  await choose(user, jobSelect, /OBR-031/);
  fillField("Número de documento", invoice.documentNumber);
  fillField("Monto del documento (CLP)", invoice.amount);
  fillField("Fecha de vencimiento", invoice.dueOn);
  await user.click(screen.getByRole("button", { name: "Registrar documento" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(error);
  expect(clientSelect()).toHaveTextContent(clientLabel);
  await waitFor(() => expect(jobSelect()).toHaveTextContent(jobLabel));
  expect(screen.getByLabelText("Número de documento")).toHaveValue(invoice.documentNumber);
});

it.each(["documents", "history"] as const)("can return to page one after page two of %s fails", async kind => {
  const invoiceWithHistory = { ...invoice, paymentCount: 21, paidAmount: "30000.00", balance: "70000.00" };
  const documents = Array.from({ length: 21 }, (_, index) => ({
    ...invoiceWithHistory, id: invoice.id + index, documentNumber: `FV-PAG-${index + 1}`,
  }));
  const payments = Array.from({ length: 21 }, (_, index): ReceivablePaymentDto => ({
    id: 21 - index, documentId: invoice.id, paidOn: "2026-12-04", amount: "30000.00", reference: `TR-${index + 1}`,
    registeredAt: "2026-12-04T16:00:00.000Z",
    registeredBy: { id: 8, username: "finance.demo", displayName: "Finanzas Demo" },
  }));
  const historyPath = `/api/receivables/${invoice.id}/payments`;
  const failedPath = kind === "documents" ? "/api/receivables" : historyPath;
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.pathname === failedPath && url.searchParams.get("offset") === "20") return unavailable();
    return page(url.pathname === historyPath ? payments : documents, url);
  });
  vi.stubGlobal("fetch", fetcher);
  const user = userEvent.setup();
  open();
  const first = await screen.findByRole("article", { name: "Documento FV-PAG-1" });
  if (kind === "history") {
    await user.click(within(first).getByRole("button", { name: "Abonos (21) del documento FV-PAG-1" }));
    await screen.findByText("TR-1");
  }
  const label = kind === "documents" ? "Páginas de documentos de cobro" : "Páginas de abonos";
  await user.click(within(await pages(label)).getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.getByRole("button", { name: "Reintentar" })).toBeEnabled();
  await user.click(within(await pages(label)).getByRole("button", { name: "Anterior" }));
  expect(kind === "documents" ? await screen.findByRole("article", { name: "Documento FV-PAG-1" })
    : await screen.findByText("TR-1")).toBeVisible();
  const offsets = fetcher.mock.calls.map(([input]) => new URL(String(input)))
    .filter(url => url.pathname === failedPath).map(url => url.searchParams.get("offset"));
  expect(offsets).toEqual(["0", "20", "0"]);
});
