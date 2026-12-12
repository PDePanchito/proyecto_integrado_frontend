import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import { SessionBoundary } from "../auth/session-boundary";
import ProtectedSection from "../navigation/protected-route";
import type { MovementInput } from "./movement-api";

const occurredAt = "2025-10-20T10:15";
const warehouse = "Bodega Central de prueba";
const supplier = "PRV-42 · Proveedor de prueba";
const job = "OBR-22 · Obra de prueba";
const panel = "Registrar movimiento";
const date = "Fecha y hora del movimiento";
const documentNumber = "Número de documento del proveedor";
const unitCost = "Costo unitario neto (CLP)";
const itemA = "ART-11 · Compresor";
const itemB = "ART-12 · Cañería";
const catalog = {
  warehouses: [{ id: 87, name: warehouse }],
  items: [
    { id: 315, itemCode: "ART-13", name: "Artículo inactivo", unit: "UN", isActive: false },
    { id: 314, itemCode: "ART-12", name: "Cañería", unit: "M", isActive: true },
    { id: 313, itemCode: "ART-11", name: "Compresor", unit: "UN", isActive: true },
  ],
  suppliers: [
    { id: 18, supplierCode: "PRV-43", legalName: "Proveedor inactivo", isActive: false },
    { id: 16, supplierCode: "PRV-42", legalName: "Proveedor de prueba", isActive: true },
  ],
  jobs: [
    { id: 19, jobCode: "OBR-23", name: "Obra cerrada", status: "finalizada" },
    { id: 13, jobCode: "OBR-22", name: "Obra de prueba", status: "en_proceso" },
  ],
};

function confirm(init?: RequestInit) {
  const body = JSON.parse(String(init?.body)) as MovementInput;
  const purchase = body.type === "ingreso_compra";
  return Response.json({
    id: 410, folio: "MOV-410", type: body.type, warehouseId: body.warehouseId, jobId: purchase ? null : body.jobId,
    supplierId: purchase ? body.supplierId : null, documentNumber: purchase ? body.documentNumber : null,
    purchaseOrderReference: purchase ? body.purchaseOrderReference ?? null : null, reason: null,
    occurredAt: body.occurredAt, createdAt: "2025-10-20T23:00:00.000Z", author: { id: 49, displayName: "Cuenta de prueba" },
    reversesId: null, countId: null,
    lines: body.lines.map(({ itemId, quantity: decimal }, index) => {
      const [whole, fraction = ""] = decimal.split(".");
      const quantity = `${whole.replace(/^0+(?=\d)/, "")}.${fraction.padEnd(3, "0")}`;
      return {
        id: 500 + index, itemId, lineNumber: index + 1, quantity, unit: itemId === 313 ? "UN" : "M",
        stockDelta: purchase ? quantity : `-${quantity}`, deliveredDelta: purchase ? "0.000" : quantity, reversesLineId: null,
      };
    }),
  }, { status: 201, headers: { Location: "/api/inventory/movements/410" } });
}

function open(role: SessionView["user"]["role"] = "warehouse", { boundary = false, paged = false } = {}) {
  const session: SessionView = {
    user: { id: 49, displayName: "Cuenta de prueba", role },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), expiresAt: new Date(Date.now() + 28_800_000).toISOString(),
  };
  const post = vi.fn<typeof fetch>(async (_input, init) => confirm(init));
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/auth/session") return Response.json(session);
    if (url.pathname === "/api/inventory/movements" && init?.method === "POST") return post(input, init);
    const kind = url.searchParams.get("kind") as keyof typeof catalog;
    if (url.pathname !== "/api/inventory/lookups" || !Object.hasOwn(catalog, kind)) throw new Error(`Unexpected request ${url.pathname}`);
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    const items = paged && kind === "items"
      ? [...Array.from({ length: 100 }, (_, i) => ({ ...catalog.items[0], id: 600 - i })), ...catalog.items]
      : catalog[kind];
    return Response.json({ items: items.slice(offset, offset + limit), total: items.length, offset, limit });
  });
  const router = createMemoryRouter([{
    path: "/", element: boundary ? <SessionBoundary /> : <Outlet context={session} />, children: [
      { path: "panel/:section", Component: ProtectedSection }, { index: true, element: <p>Inicio</p> },
    ],
  }], { initialEntries: ["/panel/movements"] });
  render(<RouterProvider router={router} />);
  return { post, fetcher, router };
}

async function choose(label: string, option: string) {
  await userEvent.click(await screen.findByRole("button", { name: new RegExp(label) }));
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

function fill(label: string, value: string, scope = within(document.body)) {
  fireEvent.change(scope.getByLabelText(label), { target: { value } });
}

function add(item: string) { return choose("Agregar artículo", item); }
function line(item: string) { return within(screen.getByRole("group", { name: item })); }
function submit() { fireEvent.submit(screen.getByRole("form", { name: panel })); }
function receipt() { return screen.findByRole("region", { name: "Comprobante de movimiento" }); }

async function purchase() {
  await choose("Bodega", warehouse);
  await choose("Proveedor", supplier);
  fill(date, occurredAt);
  fill(documentNumber, " FAC-513 ");
  await add(itemA);
  fill("Cantidad (UN)", "2", line(itemA));
  fill(unitCost, "85000.25", line(itemA));
}

async function output() {
  await choose("Tipo de movimiento", "Salida de materiales a obra");
  await choose("Bodega", warehouse);
  await choose("Obra en curso", job);
  fill(date, occurredAt);
  await add(itemB);
  fill("Cantidad (M)", "1.250", line(itemB));
}

afterEach(() => { vi.useRealTimers(); });

it.each(["management", "finance", "technician", "supervisor", "reader"] as const)(
  "keeps the movement form and API calls out of the %s workspace", async role => {
    const { fetcher } = open(role);
    expect(await screen.findByRole("heading", { name: "Acceso restringido" })).toBeVisible();
    expect(screen.queryByRole("form", { name: panel })).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it("registers a multi-line purchase with catalog IDs and exact CLP decimals, then shows its receipt", async () => {
  const { post, fetcher } = open("warehouse", { paged: true });
  await purchase();
  await userEvent.click(screen.getByRole("button", { name: /Agregar artículo/ }));
  expect(await screen.findByRole("option", { name: itemB })).toBeVisible();
  expect(screen.queryByRole("option", { name: /Compresor|inactivo/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("option", { name: itemB }));
  fill("Cantidad (M)", "3.012", line(itemB));
  fill(unitCost, "9007199254740993.44", line(itemB));
  fill("Referencia de orden de compra (opcional)", "OC-40");
  submit();
  const proof = within(await receipt());
  expect(proof.getByText(/MOV-410/)).toBeVisible();
  expect(proof.getByText(supplier)).toBeVisible();
  expect(proof.getByText("FAC-513")).toBeVisible();
  expect(proof.getByText("OC-40")).toBeVisible();
  expect(proof.getByText(`${itemB} · 3.012 M`)).toBeVisible();
  expect(proof.queryByText(/85000|9007199254740993/)).not.toBeInTheDocument();
  expect(post).toHaveBeenCalledOnce();
  const [url, init] = post.mock.calls[0];
  expect(new URL(String(url)).pathname).toBe("/api/inventory/movements");
  expect(init).toMatchObject({ method: "POST", credentials: "same-origin", cache: "no-store" });
  const headers = new Headers(init?.headers);
  expect(headers.get("Content-Type")).toBe("application/json");
  expect(headers.get("X-Omega-Request")).toBe("1");
  expect(headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(JSON.parse(String(init?.body))).toEqual({
    type: "ingreso_compra", warehouseId: 87, supplierId: 16, occurredAt: new Date(occurredAt).toISOString(),
    documentNumber: "FAC-513", purchaseOrderReference: "OC-40",
    lines: [{ itemId: 313, quantity: "2", unitCost: "85000.25" }, { itemId: 314, quantity: "3.012", unitCost: "9007199254740993.44" }],
  });
  expect(fetcher.mock.calls.filter(([, request]) => request?.method !== "POST")).toHaveLength(5);
});

it("registers a materials output for an open job without purchase fields and shows the confirmed delivery", async () => {
  const { post } = open();
  await choose("Tipo de movimiento", "Salida de materiales a obra");
  await choose("Bodega", warehouse);
  await userEvent.click(screen.getByRole("button", { name: /Obra en curso/ }));
  expect(await screen.findByRole("option", { name: job })).toBeVisible();
  expect(screen.queryByRole("option", { name: /Obra cerrada/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("option", { name: job }));
  fill(date, occurredAt);
  await add(itemB);
  fill("Cantidad (M)", "1.250", line(itemB));
  expect(screen.queryByLabelText(unitCost)).not.toBeInTheDocument();
  expect(screen.queryByLabelText(documentNumber)).not.toBeInTheDocument();
  submit();
  expect(within(await receipt()).getByText(job)).toBeVisible();
  expect(JSON.parse(String(post.mock.calls[0][1]?.body))).toEqual({
    type: "egreso_obra", warehouseId: 87, jobId: 13, occurredAt: new Date(occurredAt).toISOString(),
    lines: [{ itemId: 314, quantity: "1.250" }],
  });
});

it("rejects fractional UN, zero cost and a future date before sending", async () => {
  const { post } = open();
  await purchase();
  fill("Cantidad (UN)", "0.250", line(itemA));
  fill(unitCost, "0.00", line(itemA));
  fill(date, "2100-10-20T10:00");
  submit();
  expect(screen.getByText("Ingresa una cantidad positiva entera para unidades.")).toBeVisible();
  expect(screen.getByText("Ingresa un costo neto positivo con punto y hasta dos decimales.")).toBeVisible();
  expect(screen.getByText("Ingresa una fecha y hora válidas que no estén en el futuro.")).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it("keeps the original key and bytes on a lost response and collapses concurrent submissions", async () => {
  const { post, router } = open();
  await purchase();
  let reject!: (error: Error) => void;
  post.mockImplementationOnce(() => new Promise<Response>((_, no) => { reject = no; }));
  submit(); submit();
  expect(post).toHaveBeenCalledOnce();
  await act(async () => reject(new TypeError("Synthetic network failure")));
  const retry = await screen.findByRole("button", { name: "Reintentar envío original" });
  expect(screen.getByLabelText(documentNumber)).toBeDisabled();
  await act(() => { void router.navigate("/panel/inventory"); });
  expect(await screen.findByRole("alertdialog", { name: "¿Salir del movimiento?" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Seguir aquí" }));
  await userEvent.click(retry);
  await receipt();
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0][1]?.body).toBe(post.mock.calls[1][1]?.body);
  expect(new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key")).toBe(new Headers(post.mock.calls[1][1]?.headers).get("Idempotency-Key"));
});

it("holds a malformed confirmation as uncertain until the same request returns a valid receipt", async () => {
  const { post } = open();
  await output();
  post.mockImplementationOnce(async (_input, init) => Response.json(await confirm(init).json(), { status: 201 }));
  submit();
  const retry = await screen.findByRole("button", { name: "Reintentar envío original" });
  expect(screen.queryByRole("region", { name: "Comprobante de movimiento" })).not.toBeInTheDocument();
  await userEvent.click(retry);
  await receipt();
  expect(post.mock.calls[0][1]?.headers).toEqual(post.mock.calls[1][1]?.headers);
});

it("preserves draft after an insufficient-stock rejection and uses a new key for a corrected quantity", async () => {
  const { post } = open();
  await output();
  post.mockResolvedValueOnce(Response.json({ code: "INSUFFICIENT_STOCK" }, { status: 409 }));
  submit();
  expect(await screen.findByText(/No hay stock suficiente/)).toBeVisible();
  const quantity = line(itemB).getByLabelText("Cantidad (M)");
  expect(quantity).toHaveValue("1.250");
  expect(quantity).toBeEnabled();
  fill("Cantidad (M)", "0.750", line(itemB));
  submit();
  await receipt();
  expect(new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key")).not.toBe(new Headers(post.mock.calls[1][1]?.headers).get("Idempotency-Key"));
});

it("clears the protected form and returns to login after a 401", async () => {
  const { post } = open("warehouse", { boundary: true });
  await purchase();
  post.mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  submit();
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByRole("form", { name: panel })).not.toBeInTheDocument();
});
