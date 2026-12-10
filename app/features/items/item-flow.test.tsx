import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import ItemRoute from "./item-route";
import { balanceFixture, itemFixture, warehouseFixture, warehouseItemFixture } from "./item.fixtures";

const session = (role: string) => ({
  user: { id: 1, role, displayName: "Persona ficticia" },
  idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(),
  expiresAt: new Date(Date.now() + 28_800_000).toISOString(),
});

function open(path: string, role = "management") {
  const router = createMemoryRouter([
    {
      path: "/",
      element: <Outlet context={session(role)} />,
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
  await userEvent.selectOptions(screen.getByLabelText(/Unidad de medida/), "M");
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

  const selector = await screen.findByLabelText("Bodega para consultar existencias");
  await userEvent.selectOptions(selector, "8");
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
