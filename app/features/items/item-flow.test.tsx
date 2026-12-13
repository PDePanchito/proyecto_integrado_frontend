import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "../auth/session-boundary";
import ItemRoute from "./item-route";
import { balanceFixture, itemFixture, warehouseFixture, warehouseItemFixture } from "./item.fixtures";

const session = (role: string) => ({
  user: { id: 1, role, displayName: "Persona ficticia" },
  idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(),
  expiresAt: new Date(Date.now() + 28_800_000).toISOString(),
});

function open(path: string, role = "management", withBoundary = false) {
  const router = createMemoryRouter([
    {
      path: "/",
      element: withBoundary ? <SessionBoundary /> : <Outlet context={session(role)} />,
      children: [
        { path: "items/:itemId?/:action?", Component: ItemRoute },
        { index: true, element: <p>Inicio</p> },
      ],
    },
  ], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

it("lists items with preselected single warehouse stock for management and creates a new item", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [itemFixture], total: 1, limit: 20, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [balanceFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ ...itemFixture, id: 102, itemCode: "ART-002", name: "Filtro secador" }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...itemFixture, id: 102, itemCode: "ART-002", name: "Filtro secador" }))
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [], total: 0, limit: 1, offset: 0 }));
  vi.stubGlobal("fetch", fetcher);

  open("/items", "management");

  const table = await screen.findByRole("grid", { name: "Catálogo de artículos" });
  expect(within(table).getByRole("link", { name: "ART-001" })).toHaveAttribute("href", "/items/101");
  expect(await within(table).findByText("23.000 UN")).toBeVisible();
  expect(within(table).getByText("85000.00 CLP")).toBeVisible();

  await userEvent.click(screen.getByRole("link", { name: "Nuevo artículo" }));
  await screen.findByRole("heading", { name: "Nuevo artículo" });

  await userEvent.type(screen.getByRole("textbox", { name: /Código del artículo/ }), "art-002");
  await userEvent.type(screen.getByRole("textbox", { name: /Nombre del artículo/ }), "Filtro secador");
  await userEvent.click(screen.getByRole("button", { name: /Unidad de medida/ }));
  await userEvent.click(await screen.findByRole("option", { name: "Metros (M)" }));
  await userEvent.type(screen.getByRole("textbox", { name: /Precio de lista actual/ }), "6500");
  await userEvent.type(screen.getByRole("textbox", { name: "Descripción" }), "Cañería de prueba");
  await userEvent.click(screen.getByRole("button", { name: "Guardar artículo" }));

  await screen.findByRole("heading", { name: "Ficha del artículo" });
  expect(await screen.findByText("0.000 UN")).toBeVisible();
  expect(JSON.parse(fetcher.mock.calls[3][1].body)).toMatchObject({
    itemCode: "ART-002",
    unit: "M",
    description: "Cañería de prueba",
  });
});

it("shows duplicate code error from backend and keeps form draft", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ code: "ITEM_CODE_TAKEN" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher);

  open("/items/new", "management");

  const code = await screen.findByRole("textbox", { name: /Código del artículo/ });
  await userEvent.type(code, "ART-001");
  await userEvent.type(screen.getByRole("textbox", { name: /Nombre del artículo/ }), "Duplicado Demo");
  await userEvent.type(screen.getByRole("textbox", { name: /Precio de lista actual/ }), "1000");
  await userEvent.click(screen.getByRole("button", { name: "Guardar artículo" }));

  const alerts = await screen.findAllByText("Este código ya está asignado a otro artículo.");
  expect(alerts.length).toBeGreaterThan(0);
  expect(code).toHaveValue("ART-001");
});

it("blocks invalid thresholds before transport and never allows editing stock", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(itemFixture));
  vi.stubGlobal("fetch", fetcher);

  open("/items/101/edit", "management");

  const min = await screen.findByRole("textbox", { name: /Stock mínimo/ });
  const crit = screen.getByRole("textbox", { name: /Stock crítico/ });
  expect(screen.queryByRole("textbox", { name: /Código del artículo/ })).toBeNull();
  expect(screen.queryByRole("textbox", { name: /Existencia/i })).toBeNull();

  await userEvent.clear(min);
  await userEvent.type(min, "5");
  await userEvent.clear(crit);
  await userEvent.type(crit, "8");
  await userEvent.click(screen.getByRole("button", { name: "Guardar artículo" }));

  expect(await screen.findByText("El stock crítico debe ser menor o igual al mínimo.")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(1);

  await userEvent.clear(min);
  await userEvent.type(min, "-1");
  await userEvent.clear(crit);
  await userEvent.type(crit, "0");
  await userEvent.click(screen.getByRole("button", { name: "Guardar artículo" }));

  expect(await screen.findByText(/número no negativo/i)).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("edits without sending itemCode and handles VERSION_CONFLICT safely", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(itemFixture))
    .mockResolvedValueOnce(Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher);

  open("/items/101/edit", "management");

  const name = await screen.findByRole("textbox", { name: /Nombre del artículo/ });
  await userEvent.clear(name);
  await userEvent.type(name, "Gas R-410A actualizado");
  await userEvent.click(screen.getByRole("button", { name: "Guardar artículo" }));

  expect(await screen.findByRole("link", { name: /Abrir versión actual/ })).toHaveAttribute("href", "/items/101");
  const save = screen.getByRole("button", { name: "Guardar artículo" });
  expect(save).toBeDisabled();
  expect(name).toHaveValue("Gas R-410A actualizado");

  const patchBody = JSON.parse(fetcher.mock.calls[1][1].body);
  expect(patchBody.expectedVersion).toBe(1);
  expect(patchBody).not.toHaveProperty("itemCode");
  expect(patchBody).not.toHaveProperty("stock");
});

it("allows warehouse to read catalog and switch warehouses without exposing prices or write actions", async () => {
  const secondWarehouse = { id: 8, name: "Bodega Norte Demo" };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [warehouseItemFixture], total: 1, limit: 20, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture, secondWarehouse], total: 2, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...balanceFixture, warehouseId: 8, quantity: "12.000" }], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json(warehouseItemFixture))
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [balanceFixture], total: 1, limit: 1, offset: 0 }));
  vi.stubGlobal("fetch", fetcher);

  const router = open("/items", "warehouse");

  const table = await screen.findByRole("grid", { name: "Catálogo de artículos" });
  expect(screen.queryByRole("link", { name: "Nuevo artículo" })).toBeNull();
  expect(within(table).queryByText("Precio lista")).toBeNull();

  const selector = await screen.findByRole("button", { name: /Bodega para consultar existencias/ });
  await userEvent.click(selector);
  await userEvent.click(await screen.findByRole("option", { name: secondWarehouse.name }));
  expect(await within(table).findByText("12.000 UN")).toBeVisible();

  await userEvent.click(within(table).getByRole("link", { name: "ART-001" }));
  await screen.findByRole("heading", { name: "Ficha del artículo" });
  expect(await screen.findByText("23.000 UN")).toBeVisible();
  expect(screen.queryByText(/Precio de lista/)).toBeNull();
  expect(screen.queryByRole("link", { name: "Editar artículo" })).toBeNull();

  await act(() => router.navigate("/items/new"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/no tiene permiso para crear artículos/);

  await act(() => router.navigate("/items/101/edit"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/no tiene permiso para editar artículos/);
});

it.each(["finance", "supervisor", "technician", "reader"])("denies %s all item routes before fetching", async role => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const router = open("/items", role);

  for (const path of ["/items", "/items/new", "/items/101", "/items/101/edit"]) {
    await act(() => router.navigate(path));
    expect(screen.getByRole("alert")).toHaveTextContent(/no tiene permiso/);
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["/items/0", "/items/01", "/items/new/edit", "/items?isActive=maybe", "/items?page=1&page=2"])(
  "rejects invalid item route or query %s before transport",
  async path => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    open(path, "management");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/no es válida/));
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it("shows empty warehouse message without querying balances when zero warehouses exist", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [itemFixture], total: 1, limit: 20, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [], total: 0, limit: 100, offset: 0 }));
  vi.stubGlobal("fetch", fetcher);

  open("/items", "warehouse");

  await screen.findByText("No hay bodegas registradas para consultar existencias.");
  expect(screen.getByText("Selecciona bodega")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("deactivates and reactivates an item via ConfirmAction", async () => {
  const deactivated = { ...itemFixture, isActive: false, version: 2 };
  const reactivated = { ...itemFixture, isActive: true, version: 3 };
  const patchBodies: unknown[] = [];
  let patchCount = 0;

  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/inventory/lookups")) {
      return Response.json({ items: [], total: 0, limit: 100, offset: 0 });
    }
    if (init?.method === "PATCH") {
      patchBodies.push(JSON.parse(String(init.body)));
      patchCount++;
      return Response.json(patchCount === 1 ? deactivated : reactivated);
    }
    return Response.json(itemFixture);
  });
  vi.stubGlobal("fetch", fetcher);

  open("/items/101", "management");

  await userEvent.click(await screen.findByRole("button", { name: "Desactivar artículo" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sí, desactivar" }));

  expect(await screen.findByText("Inactivo")).toBeVisible();
  expect(patchBodies[0]).toEqual({ expectedVersion: 1, isActive: false });

  await userEvent.click(screen.getByRole("button", { name: "Reactivar artículo" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sí, reactivar" }));

  expect(await screen.findByText("Activo")).toBeVisible();
  expect(patchBodies[1]).toEqual({ expectedVersion: 2, isActive: true });
});

it("recovers from a list read error via retry and discards out-of-order responses", async () => {
  let releaseFirst!: (res: Response) => void;
  const lateFirst = new Promise<Response>(resolve => { releaseFirst = resolve; });
  const fetcher = vi.fn()
    .mockReturnValueOnce(lateFirst)
    .mockResolvedValueOnce(Response.json({ code: "INTERNAL_ERROR" }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...itemFixture, id: 109, itemCode: "ART-109", name: "Artículo página 2" }], total: 21, limit: 20, offset: 20 }))
    .mockResolvedValueOnce(Response.json({ items: [], total: 0, limit: 100, offset: 0 }));
  vi.stubGlobal("fetch", fetcher);

  const router = open("/items", "management");
  await act(() => router.navigate("/items?page=2"));

  await userEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("link", { name: "ART-109" })).toBeVisible();

  await act(async () => { releaseFirst(Response.json({ items: [itemFixture], total: 1, limit: 20, offset: 0 })); });
  expect(screen.queryByRole("link", { name: "ART-001" })).toBeNull();
});

it("clears protected item detail through SessionBoundary when a 401 response body stalls", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let resolveItem!: (response: Response) => void;
  const pendingItem = new Promise<Response>(resolve => { resolveItem = resolve; });
  const stalledBody = new ReadableStream({
    start() {
      // Keep the 401 stream open so the client deadline triggers B1.
    },
  });
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(session("management")))
    .mockReturnValueOnce(pendingItem)
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(new Response(stalledBody, { status: 401 }));
  vi.stubGlobal("fetch", fetcher);

  await act(async () => { open("/items/101", "management", true); });
  // The route heading renders before the detail request has completed.
  expect(screen.getByRole("heading", { name: "Ficha del artículo" })).toBeVisible();
  expect(screen.queryByText(itemFixture.name)).toBeNull();
  await act(async () => { resolveItem(Response.json(itemFixture)); });
  expect(screen.getByText(itemFixture.name)).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(4);

  await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
  expect(screen.getByText(itemFixture.name)).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });

  expect(screen.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByText(itemFixture.name)).toBeNull();
});

it("displays stock alerts in catalog and detail only when warehouse balances succeed", async () => {
  const zeroItem = {
    ...warehouseItemFixture,
    id: 103,
    itemCode: "ART-003",
    name: "Artículo sin stock ni umbrales",
    minimumStock: "0.000",
    criticalStock: "0.000",
  };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [warehouseItemFixture, zeroItem], total: 2, limit: 20, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ code: "INTERNAL_ERROR" }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({
      items: [
        { ...balanceFixture, itemId: 101, quantity: "7.000" },
        { ...balanceFixture, itemId: 103, itemCode: "ART-003", quantity: "0.000" },
      ],
      total: 2,
      limit: 100,
      offset: 0,
    }));
  vi.stubGlobal("fetch", fetcher);

  open("/items", "warehouse");

  const table = await screen.findByRole("grid", { name: "Catálogo de artículos" });
  expect(await screen.findByRole("button", { name: "Reintentar existencias" })).toBeVisible();
  // API balance error must not render false 0.000 or critical alerts.
  expect(within(table).queryByText("Crítico / sin stock")).toBeNull();
  expect(within(table).queryByText("Bajo")).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Reintentar existencias" }));
  expect(await within(table).findByText("Bajo")).toBeVisible();
  expect(within(table).getByText("Crítico / sin stock")).toBeVisible();
});

it("keeps selected warehouse on detail refresh, refetches balance and thresholds, and updates stock alert", async () => {
  const secondWarehouse = { id: 8, name: "Bodega Norte Demo" };
  let itemReads = 0;
  let balanceReads = 0;

  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/inventory/lookups") {
      return Response.json({ items: [warehouseFixture, secondWarehouse], total: 2, limit: 100, offset: 0 });
    }
    if (url.pathname === "/api/items/101") {
      itemReads++;
      return Response.json(
        itemReads === 1
          ? { ...itemFixture, version: 1, minimumStock: "10.000", criticalStock: "3.000" }
          : { ...itemFixture, version: 2, minimumStock: "15.000", criticalStock: "5.000" },
      );
    }
    if (url.pathname === "/api/inventory/balances") {
      expect(url.searchParams.get("warehouseId")).toBe("8");
      balanceReads++;
      return Response.json({
        items: [{ ...balanceFixture, warehouseId: 8, quantity: balanceReads === 1 ? "12.000" : "4.500" }],
        total: 1,
        limit: 1,
        offset: 0,
      });
    }
    throw new Error(`Unexpected fetch: ${url.pathname}${url.search}`);
  });
  vi.stubGlobal("fetch", fetcher);

  open("/items/101", "management");

  const selector = await screen.findByRole("button", { name: /Bodega para consultar existencias/ });
  await userEvent.click(selector);
  await userEvent.click(await screen.findByRole("option", { name: secondWarehouse.name }));

  expect(await screen.findByText("12.000 UN")).toBeVisible();
  expect(screen.getByText("Normal")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Actualizar consulta" }));

  expect(await screen.findByText("4.500 UN")).toBeVisible();
  expect(await screen.findByText("Crítico")).toBeVisible();
  expect(screen.getByRole("button", { name: /Bodega para consultar existencias/ })).toHaveTextContent(secondWarehouse.name);
  expect(screen.getByText("15.000")).toBeVisible();
  expect(screen.getByText("5.000")).toBeVisible();
  expect(itemReads).toBe(2);
  expect(balanceReads).toBe(2);
});

it("waits for both refreshed item thresholds and balance before displaying updated stock alert", async () => {
  const secondWarehouse = { id: 8, name: "Bodega Norte Demo" };
  let itemReads = 0;
  let balanceReads = 0;
  let releaseItemRefresh!: (res: Response) => void;
  const deferredItemRefresh = new Promise<Response>(resolve => { releaseItemRefresh = resolve; });

  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/inventory/lookups") {
      return Response.json({ items: [warehouseFixture, secondWarehouse], total: 2, limit: 100, offset: 0 });
    }
    if (url.pathname === "/api/items/101") {
      itemReads++;
      if (itemReads === 1) {
        return Response.json({ ...itemFixture, version: 1, minimumStock: "10.000", criticalStock: "3.000" });
      }
      return deferredItemRefresh;
    }
    if (url.pathname === "/api/inventory/balances") {
      balanceReads++;
      return Response.json({
        items: [{ ...balanceFixture, warehouseId: 8, quantity: balanceReads === 1 ? "12.000" : "4.500" }],
        total: 1,
        limit: 1,
        offset: 0,
      });
    }
    throw new Error(`Unexpected fetch: ${url.pathname}${url.search}`);
  });
  vi.stubGlobal("fetch", fetcher);

  open("/items/101", "management");

  const selector = await screen.findByRole("button", { name: /Bodega para consultar existencias/ });
  await userEvent.click(selector);
  await userEvent.click(await screen.findByRole("option", { name: secondWarehouse.name }));
  expect(await screen.findByText("12.000 UN")).toBeVisible();
  expect(screen.getByText("Normal")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Actualizar consulta" }));

  // Even after balance 4.500 arrives first, stale "Bajo" (against old critical 3.000) must not appear yet.
  expect(await screen.findByText(/Actualizando datos y umbrales/)).toBeVisible();
  expect(screen.queryByText("Bajo")).toBeNull();
  expect(screen.queryByText("Normal")).toBeNull();
  expect(screen.getByRole("button", { name: /Bodega para consultar existencias/ })).toHaveTextContent(secondWarehouse.name);

  await act(async () => {
    releaseItemRefresh(Response.json({ ...itemFixture, version: 2, minimumStock: "15.000", criticalStock: "5.000" }));
  });

  expect(await screen.findByText("4.500 UN")).toBeVisible();
  expect(screen.getByText("Crítico")).toBeVisible();
  expect(screen.getByRole("button", { name: /Bodega para consultar existencias/ })).toHaveTextContent(secondWarehouse.name);
  expect(itemReads).toBe(2);
  expect(balanceReads).toBe(2);
});
