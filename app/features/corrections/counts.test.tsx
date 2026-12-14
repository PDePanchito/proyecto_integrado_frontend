import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";
import type { Count } from "./count-api";
import { Counts } from "./counts";

const recordedAt = "2026-11-24T13:00:00.000Z";
const warehouse = { id: 7, name: "Bodega de prueba" };
const initialBalance = {
  itemId: 102, warehouseId: warehouse.id, itemCode: "ART-002", name: "Filtro de prueba",
  quantity: "7.000", version: "3", unit: "UN",
};
const existing: Count = {
  id: 71, itemId: 102, warehouseId: warehouse.id, unit: "UN", countedQuantity: "4.000",
  expectedQuantity: "7.000", expectedVersion: "3", difference: "-3.000", recordedBy: 12, recordedAt,
  status: "pending", decidedBy: null, decidedAt: null, decisionReason: null, adjustmentMovementId: null,
};
const countRoute = "/api/inventory/counts";
const reason = "Conteo verificado en terreno";

function closed() {
  return { ...existing, status: "closed" as const, countedQuantity: existing.expectedQuantity, difference: "0.000" };
}

function decided(count: Count, decision: { action: "authorize" | "reject"; reason: string }): Count {
  const authorized = decision.action === "authorize";
  return { ...count, status: authorized ? "authorized" : "rejected", decidedBy: 23, decisionReason: decision.reason,
    decidedAt: "2026-11-24T13:05:00.000Z", adjustmentMovementId: authorized ? 417 : null };
}

function difference(countedQuantity: string, expectedQuantity: string) {
  const delta = BigInt(countedQuantity.replace(".", "")) - BigInt(expectedQuantity.replace(".", ""));
  const digits = (delta < 0n ? -delta : delta).toString().padStart(4, "0");
  return `${delta < 0n ? "-" : ""}${digits.slice(0, -3)}.${digits.slice(-3)}`;
}

function open(role: "warehouse" | "management" = "warehouse", counts: Count[] = [existing]) {
  const rows = [...counts];
  let balance = { ...initialBalance };
  const post = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body));
    if (url.pathname === countRoute) {
      const delta = difference(body.countedQuantity, balance.quantity);
      const count: Count = { ...existing, id: 100, expectedVersion: body.expectedVersion, countedQuantity: body.countedQuantity,
        expectedQuantity: balance.quantity, difference: delta, unit: balance.unit as Count["unit"], status: delta === "0.000" ? "closed" : "pending" };
      rows.unshift(count);
      return Response.json(count, { status: 201, headers: { Location: `${countRoute}/100` } });
    }
    const id = Number(url.pathname.split("/")[4]);
    const row = rows.findIndex(count => count.id === id);
    if (row < 0) throw new Error("Unexpected decision target");
    rows[row] = decided(rows[row], body);
    return Response.json(rows[row]);
  });
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const limit = Number(url.searchParams.get("limit"));
    const offset = Number(url.searchParams.get("offset"));
    if (init?.method === "POST") return post(input, init);
    let items: unknown[];
    if (url.pathname === "/api/inventory/lookups" && url.searchParams.get("kind") === "warehouses") items = [warehouse];
    else if (url.pathname === "/api/inventory/balances") items = [role === "management"
      ? { ...balance, currentListPrice: "98765.43" } : balance];
    else if (url.pathname === countRoute) {
      const status = url.searchParams.get("status");
      items = status ? rows.filter(row => row.status === status) : rows;
    } else throw new Error("Unexpected route");
    return Response.json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
  });
  const router = createMemoryRouter([
    { path: "/", element: <Counts role={role} actorId={role === "warehouse" ? 12 : 23} /> },
    { path: "/other", element: <p>Otra página</p> },
  ]);
  render(<RouterProvider router={router} />);
  return { fetcher, post, router, setBalance: (next: Partial<typeof initialBalance>) => { balance = { ...balance, ...next }; } };
}

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.submit(screen.getByRole("form", { name: "Registrar conteo físico" }));
const receipt = () => screen.findByRole("region", { name: "Comprobante de conteo" });
const sentKey = (call: [RequestInfo | URL, RequestInit?]) => new Headers(call[1]?.headers).get("Idempotency-Key");

async function consult(code = " art-002 ") {
  await screen.findByText(warehouse.name);
  fill("Código del artículo", code);
  await userEvent.click(screen.getByRole("button", { name: "Consultar saldo" }));
  await screen.findByRole("heading", { name: "ART-002 · Filtro de prueba" });
}

async function review(id = 71) {
  await userEvent.click(await screen.findByRole("button", { name: `Revisar conteo #${id}` }));
  fill("Motivo de la decisión", reason);
}

async function confirm(action: "Autorización" | "Rechazo") {
  await userEvent.click(screen.getByRole("button", { name: action === "Autorización" ? "Autorizar conteo" : "Rechazar conteo" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  await userEvent.click(dialog.getByRole("button", { name: `Confirmar ${action.toLowerCase()}` }));
}

it("does not expose counts or issue requests for an unsupported role", () => {
  const { fetcher } = open("reader" as "warehouse");
  expect(screen.queryByRole("heading", { name: "Conteos físicos" })).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  ["7", "Cerrado sin diferencia"], ["0", "Pendiente"],
])("registers physical quantity %s with the displayed balance version and shows the %s receipt", async (quantity, outcome) => {
  const { fetcher, post } = open();
  expect(screen.queryByRole("button", { name: "Autorizar conteo" })).not.toBeInTheDocument();
  await consult();
  expect(screen.getByText("Saldo consultado: 7 UN")).toBeVisible();
  fill("Cantidad física (UN)", quantity);
  submit();
  expect(within(await receipt()).getByRole("heading", { name: `Conteo #100 · ${outcome}` })).toBeVisible();
  const [url, init] = post.mock.calls[0];
  expect(new URL(String(url)).pathname).toBe(countRoute);
  expect(init).toMatchObject({ method: "POST", credentials: "same-origin", cache: "no-store" });
  expect(new Headers(init?.headers).get("X-Omega-Request")).toBe("1");
  expect(sentKey(post.mock.calls[0])).toMatch(/^[0-9a-f-]{36}$/);
  expect(JSON.parse(String(init?.body))).toEqual({ warehouseId: 7, itemId: 102, expectedVersion: "3", countedQuantity: `${quantity}.000` });
  const lookup = fetcher.mock.calls.find(([input]) => new URL(String(input)).pathname === "/api/inventory/balances")!;
  expect(Object.fromEntries(new URL(String(lookup[0])).searchParams)).toEqual({ warehouseId: "7", itemCode: "ART-002", limit: "1", offset: "0" });
});

it("rejects fractional units and refuses to use a Bodega balance that contains a price", async () => {
  const { post, setBalance } = open();
  await consult();
  fill("Cantidad física (UN)", "0.500");
  submit();
  expect(screen.getByText("Ingresa una cantidad entera igual o mayor que cero.")).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  setBalance({ currentListPrice: "98765.43" } as Partial<typeof initialBalance>);
  await userEvent.click(screen.getByRole("button", { name: "Consultar saldo" }));
  await screen.findByText(/No pudimos completar la solicitud/);
  expect(screen.queryByText(/98765\.43/)).not.toBeInTheDocument();
  expect(screen.queryByRole("form", { name: "Registrar conteo físico" })).not.toBeInTheDocument();
});

it("keeps a count from using a new version until Bodega explicitly checks the new balance", async () => {
  const { fetcher, post, setBalance } = open();
  await consult();
  fill("Cantidad física (UN)", "4");
  post.mockResolvedValueOnce(Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }));
  setBalance({ quantity: "8.000", version: "4" });
  submit();
  expect(await screen.findByText(/El saldo cambió. Consulta las existencias vigentes/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Registrar conteo" })).not.toBeInTheDocument();
  expect(fetcher.mock.calls.filter(([url]) => /\/balances/.test(String(url)))).toHaveLength(1);
  await consult("ART-002");
  expect(screen.getByText("Saldo consultado: 8 UN")).toBeVisible();
  expect(screen.getByLabelText("Cantidad física (UN)")).toHaveValue("4");
  submit();
  await receipt();
  expect(JSON.parse(String(post.mock.calls[1][1]?.body)).expectedVersion).toBe("4");
  expect(sentKey(post.mock.calls[0])).not.toBe(sentKey(post.mock.calls[1]));
});

it("retries an uncertain count with the exact original snapshot and key after a double submit", async () => {
  const { post, setBalance, router } = open();
  await consult();
  fill("Cantidad física (UN)", "4");
  let fail!: (error: Error) => void;
  post.mockImplementationOnce(() => new Promise<Response>((_, reject) => { fail = reject; }));
  submit(); submit();
  expect(post).toHaveBeenCalledOnce();
  await act(async () => fail(new TypeError("Simulated network failure")));
  const retry = await screen.findByRole("button", { name: "Reintentar envío original" });
  expect(screen.getByLabelText("Cantidad física (UN)")).toBeDisabled();
  await act(() => { void router.navigate("/other"); });
  expect(await screen.findByRole("alertdialog", { name: "¿Salir del conteo?" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Seguir aquí" }));
  setBalance({ version: "4" });
  post.mockResolvedValueOnce(Response.json(existing, { status: 201, headers: { Location: `${countRoute}/71` } }));
  await userEvent.click(retry);
  await receipt();
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0][1]?.body).toBe(post.mock.calls[1][1]?.body);
  expect(sentKey(post.mock.calls[0])).toBe(sentKey(post.mock.calls[1]));
});

it("rejects a Bodega receipt containing prices without rendering its payload", async () => {
  const { post } = open();
  await consult();
  fill("Cantidad física (UN)", "4");
  post.mockResolvedValueOnce(Response.json({ ...existing, currentListPrice: "98765.43" },
    { status: 201, headers: { Location: `${countRoute}/71` } }));
  submit();
  expect(await screen.findByRole("button", { name: "Reintentar envío original" })).toBeEnabled();
  expect(screen.queryByRole("region", { name: "Comprobante de conteo" })).not.toBeInTheDocument();
  expect(screen.queryByText(/98765\.43/)).not.toBeInTheDocument();
});

it("paginates pending counts without catalog fan-out and confirms the selected row's stock impact", async () => {
  const rows = Array.from({ length: 21 }, (_, index) => ({ ...existing, id: 91 - index }));
  const { fetcher, post } = open("management", [...rows, { ...closed(), id: 60 }]);
  expect(await screen.findByText("Página 1 · 21 conteos")).toBeVisible();
  expect(screen.queryByRole("form", { name: "Registrar conteo físico" })).not.toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByText("Página 2 · 21 conteos")).toBeVisible();
  await review(71);
  expect(await screen.findByText(/ART-002 · Filtro de prueba/)).toBeVisible();
  expect(fetcher.mock.calls.filter(([url]) => /\/balances/.test(String(url)))).toHaveLength(1);
  expect(screen.queryByText(/98765\.43/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Autorizar conteo" }));
  const dialog = within(await screen.findByRole("alertdialog", { name: "¿Autorizar el conteo #71?" }));
  expect(dialog.getByText(/Se aplicará una diferencia de -3 UN y el saldo quedará en 4 UN\./)).toBeVisible();
  expect(dialog.getByText(`Motivo de la decisión: ${reason}`)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(dialog.getByRole("button", { name: "Confirmar autorización" }));
  expect(within(await receipt()).getByText(/MOV-417/)).toBeVisible();
  expect(new URL(String(post.mock.calls[0][0])).pathname).toBe(`${countRoute}/71/decision`);
  expect(JSON.parse(String(post.mock.calls[0][1]?.body))).toEqual({ action: "authorize", reason });
  await userEvent.click(screen.getByRole("button", { name: "Volver a los conteos" }));
  await userEvent.selectOptions(screen.getByLabelText("Estado del conteo"), "closed");
  expect(await screen.findByText("Conteo #60 · Cerrado sin diferencia")).toBeVisible();
});

it("shows account IDs and Chilean times in decision history", async () => {
  open("management", [decided(existing, { action: "authorize", reason })]);
  await userEvent.selectOptions(screen.getByLabelText("Estado del conteo"), "authorized");
  const row = within(await screen.findByRole("listitem"));
  expect(row.getByText(/Registrado por cuenta #12/)).toBeVisible();
  expect(row.getByText(/Decisión registrada por cuenta #23/)).toBeVisible();
  expect(row.getByText(/10:00/)).toHaveAttribute("datetime", recordedAt);
  expect(row.getByText(/10:05/)).toHaveAttribute("datetime", "2026-11-24T13:05:00.000Z");
});

it("keeps a version-conflicted decision pending and permits only an explicit rejection", async () => {
  const { post } = open("management");
  await review();
  post.mockResolvedValueOnce(Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }));
  await confirm("Autorización");
  expect(await screen.findByText(/Sigue pendiente. Recházalo/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Autorizar conteo" })).toBeDisabled();
  expect(post).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Volver a los conteos" }));
  await review();
  expect(screen.getByRole("button", { name: "Autorizar conteo" })).toBeDisabled();
  await confirm("Rechazo");
  const confirmation = within(await receipt());
  expect(confirmation.getByRole("heading", { name: "Conteo #71 · Rechazado" })).toBeVisible();
  expect(confirmation.getByText("El conteo no modificó las existencias.")).toBeVisible();
  expect(JSON.parse(String(post.mock.calls[1][1]?.body))).toEqual({ action: "reject", reason });
  expect(sentKey(post.mock.calls[0])).not.toBe(sentKey(post.mock.calls[1]));
});

it("describes a zero-price rejection without showing prices or considering the count decided", async () => {
  const { post } = open("management");
  await review();
  post.mockResolvedValueOnce(Response.json({
    code: "VALIDATION_FAILED", details: [{ field: "itemId", code: "OUT_OF_RANGE" }],
  }, { status: 400 }));
  await confirm("Autorización");
  expect(await screen.findByText("El ajuste requiere un precio vigente positivo para el artículo. El conteo sigue pendiente.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Conteo #71 · Pendiente" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "Comprobante de conteo" })).not.toBeInTheDocument();
});

it("rejects a decision receipt for another count and retries only the original selected target", async () => {
  const { post } = open("management", [existing, { ...existing, id: 70 }]);
  await review(70);
  post.mockResolvedValueOnce(Response.json(decided(existing, { action: "authorize", reason })));
  await confirm("Autorización");
  const retry = await screen.findByRole("button", { name: "Reintentar envío original" });
  expect(screen.queryByRole("region", { name: "Comprobante de conteo" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Volver a los conteos" })).toBeDisabled();
  await userEvent.click(retry);
  expect(within(await receipt()).getByRole("heading", { name: "Conteo #70 · Autorizado" })).toBeVisible();
  expect(post.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(Array(2).fill(`${countRoute}/70/decision`));
  expect(post.mock.calls[0][1]?.body).toBe(post.mock.calls[1][1]?.body);
  expect(sentKey(post.mock.calls[0])).toBe(sentKey(post.mock.calls[1]));
});

it("shows count quantities and the signed difference in Chilean format", async () => {
  const meters: Count = { ...existing, unit: "M", expectedQuantity: "1250.500", countedQuantity: "1248.250", difference: "-2.250" };
  open("management", [meters]);
  await review();
  const section = within(screen.getByRole("region", { name: "Conteo #71" }));
  expect(section.getByText("1.250,5 M")).toBeVisible();
  expect(section.getByText("1.248,25 M")).toBeVisible();
  expect(section.getByText("-2,25 M")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Autorizar conteo" }));
  const dialog = within(await screen.findByRole("alertdialog", { name: "¿Autorizar el conteo #71?" }));
  expect(dialog.getByText(/Se aplicará una diferencia de -2,25 M y el saldo quedará en 1\.248,25 M\./)).toBeVisible();
});
