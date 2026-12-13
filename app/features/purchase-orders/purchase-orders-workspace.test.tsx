import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { fillField } from "../../../tests/date-fields";
import { SessionRuntime } from "../auth/session-runtime";
import { supplierFixture } from "../suppliers/supplier.fixtures";
import {
  copperPipe, purchaseOrderFixture as order, purchaseOrderPayload as payload, serviceValve, summaryOf, withoutPrices,
} from "./purchase-order.fixtures";
import type { PurchaseOrder, PurchaseOrderPayload } from "./purchase-orders-api";
import { PurchaseOrdersWorkspace, type PurchaseOrderRole } from "./purchase-orders-workspace";

type Store = { orders: PurchaseOrder[] };
type Post = (body: PurchaseOrderPayload, count: number, store: Store) => Response | Promise<Response>;

const page = <T,>(items: T[], url: URL) => {
  const limit = Number(url.searchParams.get("limit") ?? 20);
  const offset = Number(url.searchParams.get("offset") ?? 0);
  return Response.json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
};

const created = (store: Store, stored = order) => {
  store.orders.push(stored);
  return Response.json(stored, { status: 201 });
};
const duplicate = () => Response.json({ code: "VALIDATION_FAILED", details: [{ field: "orderNumber", code: "DUPLICATE" }] }, { status: 400 });

function server(post: Post, orders: PurchaseOrder[] = [], prices = true) {
  const store: Store = { orders: [...orders] };
  let posts = 0;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/suppliers") return page([supplierFixture], url);
    if (url.pathname === "/api/purchase-orders/item-options") return page([copperPipe, serviceValve], url);
    const shown = (stored: PurchaseOrder) => prices ? stored : withoutPrices(stored);
    if (url.pathname === "/api/purchase-orders") {
      if (init?.method === "POST") return post(JSON.parse(String(init.body)) as PurchaseOrderPayload, ++posts, store);
      const number = url.searchParams.get("orderNumber");
      return page(store.orders.filter(stored => !number || stored.orderNumber === number).map(stored => summaryOf(shown(stored))), url);
    }
    const id = /^\/api\/purchase-orders\/(\d+)$/.exec(url.pathname)?.[1];
    const found = store.orders.find(stored => String(stored.id) === id);
    return found ? Response.json(shown(found)) : Response.json({ code: "NOT_FOUND" }, { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);
  return { fetcher, store, posts: () => fetcher.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body))) };
}

const calls = (fetcher: ReturnType<typeof vi.fn<typeof fetch>>, path: string) =>
  fetcher.mock.calls.filter(([url, init]) => new URL(String(url)).pathname === path && init?.method !== "POST").length;

function held() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

const sessionRequired = () => Response.json({ code: "SESSION_REQUIRED" }, { status: 401 });
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 50)));
const pendingLine = "Tienes un artículo sin agregar. Agrégalo a la orden o descártalo antes de revisar.";

// The runtime closes the session on "omega:session-required", like the app shell does.
async function activeSession(fetcher: ReturnType<typeof vi.fn<typeof fetch>>, id: number) {
  const base = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input, init) => new URL(String(input)).pathname === "/api/auth/session"
    ? Response.json({ user: { id, displayName: "Finanzas Demo", role: "finance" },
        idleExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString() })
    : base(input, init));
  const runtime = new SessionRuntime();
  const stop = runtime.start();
  await waitFor(() => expect(runtime.snapshot().state).toBe("active"));
  return { runtime, stop };
}

function open(role: PurchaseOrderRole) {
  const router = createMemoryRouter([
    { path: "/panel/purchases", element: <PurchaseOrdersWorkspace role={role} /> },
    { path: "/panel/office", element: <h1>Oficina</h1> },
  ], { initialEntries: ["/panel/purchases"] });
  return { ...render(<RouterProvider router={router} />), router };
}

async function choose(user: UserEvent, trigger: RegExp, option: string) {
  const select = await screen.findByRole("button", { name: trigger });
  await waitFor(() => expect(select).toBeEnabled());
  await user.click(select);
  await user.click(await screen.findByRole("option", { name: option }));
}

async function addLine(user: UserEvent, option: string, quantity: string, price: string) {
  await choose(user, /Selecciona un artículo activo/, option);
  fillField("Cantidad", quantity);
  fillField("Precio unitario neto (CLP)", price);
  await user.click(screen.getByRole("button", { name: "Agregar a la orden" }));
}

async function fillOrder(user: UserEvent, number = " oc-demo-0001 ") {
  await user.click(await screen.findByRole("button", { name: "Nueva orden de compra" }));
  fillField("Número de orden", number);
  fillField("Fecha de la orden", "2026-12-12");
  await choose(user, /Selecciona un proveedor activo/, "PRV-01 · Refrigeración Sur Demo SpA");
  fillField("Notas (opcional)", " Entrega en bodega central ");
  await addLine(user, "CU-14 · Cañería de cobre 1/4 (M)", "12,5", "1990,50");
  await addLine(user, "VAL-01 · Válvula de servicio (UN)", "4", "3500");
}

async function review(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Revisar orden" }));
  expect(await screen.findByRole("heading", { name: "Revisa la orden antes de registrarla" })).toHaveFocus();
}

afterEach(() => vi.unstubAllGlobals());

it("validates the draft, previews the net total and registers the order for Finanzas", async () => {
  const { posts } = server((_body, _count, store) => created(store));
  const user = userEvent.setup();
  open("finance");
  expect(await screen.findByText("Aún no hay órdenes de compra")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Nueva orden de compra" }));
  await user.click(screen.getByRole("button", { name: "Revisar orden" }));
  expect(await screen.findByText("Revisa los campos señalados antes de continuar.")).toHaveFocus();
  expect(screen.getByText("Ingresa el número de la orden.")).toBeVisible();
  expect(screen.getByText("Selecciona un proveedor activo.")).toBeVisible();
  expect(screen.getByText("Agrega al menos un artículo.")).toBeVisible();

  await choose(user, /Selecciona un artículo activo/, "VAL-01 · Válvula de servicio (UN)");
  expect(screen.getByText("Unidades enteras, sin puntos ni comas.")).toBeVisible();
  for (const [quantity, message] of [
    ["1.000", "Para artículos en unidades (UN) ingresa un número entero, sin puntos ni comas."],
    ["1,5", "Para artículos en unidades (UN) ingresa un número entero, sin puntos ni comas."],
    ["0", "Ingresa una cantidad mayor que cero, con hasta tres decimales y sin separador de miles."],
  ]) {
    fillField("Cantidad", quantity);
    fillField("Precio unitario neto (CLP)", "3500");
    await user.click(screen.getByRole("button", { name: "Agregar a la orden" }));
    expect(screen.getByText(message)).toBeVisible();
  }
  fillField("Precio unitario neto (CLP)", "15.000");
  fillField("Cantidad", "4");
  await user.click(screen.getByRole("button", { name: "Agregar a la orden" }));
  expect(screen.getByText("Ingresa un precio igual o mayor que cero, con hasta dos decimales.")).toBeVisible();
  expect(screen.getByText("Aún no agregas artículos a la orden.")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Volver a órdenes" }));
  await fillOrder(user);
  await addLine(user, "CU-14 · Cañería de cobre 1/4 (M)", "1", "1");
  expect(screen.getByText(/Este artículo ya está en la orden/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Descartar artículo" }));
  const draft = within(screen.getByRole("table", { name: "Artículos de la orden (2)" }));
  expect(draft.getByText("12,5")).toBeVisible();
  expect(draft.getByText("$1.990,50")).toBeVisible();
  expect(draft.getByText("$24.881,25")).toBeVisible();
  expect(draft.getByText("$38.881,25")).toBeVisible();

  await review(user);
  const preview = within(screen.getByRole("table", { name: "Artículos (2)" }));
  expect(preview.getByRole("rowheader", { name: "Total neto estimado (vista previa)" })).toBeVisible();
  expect(preview.getByText("$38.881,25")).toBeVisible();
  expect(screen.getByText("OC-DEMO-0001")).toBeVisible();
  expect(screen.getByText("12-12-2026")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Volver a editar" }));
  expect(screen.getByLabelText("Número de orden", { exact: true })).toHaveValue(" oc-demo-0001 ");
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));

  expect(await screen.findByText("Orden OC-DEMO-0001 registrada.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Orden OC-DEMO-0001" })).toHaveFocus();
  expect(screen.getByText("Finanzas Demo")).toBeVisible();
  expect(within(screen.getByRole("table", { name: "Artículos (2)" })).getByText("$38.881,25")).toBeVisible();
  expect(screen.getByRole("region", { name: "Artículos (2)" })).toHaveAttribute("tabindex", "0");
  expect(posts()).toEqual([payload]);

  await user.click(screen.getByRole("button", { name: "Volver a órdenes" }));
  const card = within(await screen.findByRole("article", { name: "Orden OC-DEMO-0001" }));
  expect(card.getByText("$38.881,25")).toBeVisible();
});

it("confirms a lost response by the order number without sending twice", async () => {
  const { posts } = server((_body, _count, store) => {
    store.orders.push(order);
    throw new TypeError("Response lost after commit");
  });
  const user = userEvent.setup();
  open("finance");
  await fillOrder(user);
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  expect(await screen.findByText("Confirmamos que la orden OC-DEMO-0001 quedó registrada.")).toBeVisible();
  expect(posts()).toHaveLength(1);
});

it("keeps the user on the page until a missing order is resent and confirmed", async () => {
  let pending = false;
  const { posts } = server((_body, count, store) => {
    if (count === 1) {
      pending = true;
      throw new TypeError("Request lost before commit");
    }
    // The first send commits late, so the resend finds the number taken by the same order.
    if (pending) {
      store.orders.push(order);
      pending = false;
      return duplicate();
    }
    return created(store);
  });
  const user = userEvent.setup();
  const { router } = open("finance");
  await fillOrder(user);
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  expect(await screen.findByText(/No encontramos la orden OC-DEMO-0001/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Volver a órdenes" })).toBeDisabled();
  await act(async () => { await router.navigate("/panel/office"); });
  expect(screen.getByText("Confirma el resultado del envío antes de salir de Órdenes de compra.")).toBeVisible();
  expect(router.state.location.pathname).toBe("/panel/purchases");

  await user.click(screen.getByRole("button", { name: "Reenviar la misma orden" }));
  expect(await screen.findByText("Confirmamos que la orden OC-DEMO-0001 quedó registrada.")).toBeVisible();
  expect(posts()).toEqual([payload, payload]);
  await act(async () => { await router.navigate("/panel/office"); });
  expect(await screen.findByRole("heading", { name: "Oficina" })).toBeVisible();
});

it("asks to verify again when the lookup fails after an uncertain send", async () => {
  let lookups = 0;
  const { fetcher } = server((_body, _count, store) => {
    store.orders.push(order);
    return new Response("<h1>Bad gateway</h1>", { status: 502 });
  });
  const base = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.searchParams.has("orderNumber") && ++lookups === 1) throw new TypeError("offline");
    return base(input, init);
  });
  const user = userEvent.setup();
  open("finance");
  await fillOrder(user);
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  expect(await screen.findByText(/No pudimos confirmar si la orden quedó registrada/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Reenviar la misma orden" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Verificar de nuevo" }));
  expect(await screen.findByText("Confirmamos que la orden OC-DEMO-0001 quedó registrada.")).toBeVisible();
});

it("shows a different order stored under the same number and keeps the draft", async () => {
  const other: PurchaseOrder = {
    ...order, id: 9, supplier: { id: 22, supplierCode: "PRV-02", legalName: "Otro Proveedor Demo", isActive: false },
    lineCount: 1, lines: [order.lines[0]], totalAmount: "24881.25000", notes: null,
  };
  const { posts } = server((body, count, store) => {
    if (count === 1) {
      store.orders.push(other);
      throw new TypeError("Response lost");
    }
    return created(store, { ...order, id: 10, orderNumber: body.orderNumber });
  });
  const user = userEvent.setup();
  open("finance");
  await fillOrder(user);
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  const existing = within(await screen.findByRole("region", { name: "Orden existente" }));
  expect(existing.getByText(/La orden OC-DEMO-0001 ya existe con otro contenido/)).toBeVisible();
  expect(existing.getByText("PRV-02 · Otro Proveedor Demo (inactivo)")).toBeVisible();
  expect(screen.getByText(/Ya existe otra orden con este número y un contenido distinto/)).toBeVisible();
  expect(screen.getByRole("table", { name: "Artículos de la orden (2)" })).toBeVisible();

  fillField("Número de orden", "OC-DEMO-0002");
  expect(screen.queryByRole("region", { name: "Orden existente" })).not.toBeInTheDocument();
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  expect(await screen.findByText("Orden OC-DEMO-0002 registrada.")).toBeVisible();
  expect(posts()).toEqual([payload, { ...payload, orderNumber: "OC-DEMO-0002" }]);
});

it("returns server rejections to the draft and reloads the affected options", async () => {
  const { fetcher, posts } = server((_body, count) => count === 1
    ? duplicate()
    : Response.json({ code: "VALIDATION_FAILED", details: [{ field: "lines.1.itemId", code: "OUT_OF_RANGE" }] }, { status: 400 }));
  const user = userEvent.setup();
  open("finance");
  await fillOrder(user);
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  expect(await screen.findByRole("alert", { name: "" })).toBeVisible();
  expect(screen.getAllByText("Este número de orden ya existe. Revisa la orden existente antes de crear otra.")).toHaveLength(2);
  expect(calls(fetcher, "/api/purchase-orders")).toBe(1);

  fillField("Número de orden", "OC-DEMO-0003");
  const before = calls(fetcher, "/api/purchase-orders/item-options");
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  expect(await screen.findByText("El artículo está inactivo. Quita la línea o selecciona otro artículo.")).toBeVisible();
  expect(screen.getByText("Revisa los campos señalados de la orden y vuelve a intentarlo.")).toBeVisible();
  await waitFor(() => expect(calls(fetcher, "/api/purchase-orders/item-options")).toBe(before + 1));
  await user.click(screen.getByRole("button", { name: "Quitar VAL-01 de la orden" }));
  expect(screen.queryByText("El artículo está inactivo. Quita la línea o selecciona otro artículo.")).not.toBeInTheDocument();
  expect(posts()).toHaveLength(2);
});

it("lets Bodega read orders without prices or a create action", async () => {
  const { fetcher } = server(() => { throw new Error("Bodega cannot create"); }, [order], false);
  const user = userEvent.setup();
  open("warehouse");
  const card = within(await screen.findByRole("article", { name: "Orden OC-DEMO-0001" }));
  expect(card.queryByText("Total neto")).not.toBeInTheDocument();
  expect(screen.getByText(/Usa el número de la orden como referencia/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Nueva orden de compra" })).not.toBeInTheDocument();
  await user.click(card.getByRole("button", { name: "Ver detalle de la orden OC-DEMO-0001" }));
  const lines = within(await screen.findByRole("table", { name: "Artículos (2)" }));
  expect(lines.getByText("12,5")).toBeVisible();
  expect(lines.queryByRole("columnheader", { name: "Precio unitario neto" })).not.toBeInTheDocument();
  expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  expect(screen.getByText("Bodega no ve precios ni montos de las órdenes.")).toBeVisible();
  expect(fetcher.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
});

it("shows totals to Gerencia without a create action and searches by number or supplier", async () => {
  const { fetcher } = server(() => { throw new Error("Gerencia cannot create"); }, [order]);
  const user = userEvent.setup();
  open("management");
  const card = within(await screen.findByRole("article", { name: "Orden OC-DEMO-0001" }));
  expect(card.getByText("$38.881,25")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Nueva orden de compra" })).not.toBeInTheDocument();
  await user.type(screen.getByLabelText("Buscar por número o proveedor", { exact: true }), "  PRV-01 {Enter}");
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => new URL(String(url)).searchParams.get("q") === "PRV-01")).toBe(true));
});

it("asks to add or discard an article still being edited before the review", async () => {
  const { posts } = server((_body, _count, store) => created(store));
  const user = userEvent.setup();
  open("finance");
  await user.click(await screen.findByRole("button", { name: "Nueva orden de compra" }));
  fillField("Número de orden", "OC-DEMO-0001");
  fillField("Fecha de la orden", "2026-12-12");
  await choose(user, /Selecciona un proveedor activo/, "PRV-01 · Refrigeración Sur Demo SpA");
  fillField("Notas (opcional)", "Entrega en bodega central");
  expect(screen.getByRole("button", { name: "Descartar artículo" })).toBeDisabled();
  await addLine(user, "CU-14 · Cañería de cobre 1/4 (M)", "12,5", "1990,50");

  fillField("Precio unitario neto (CLP)", "100");
  await user.click(screen.getByRole("button", { name: "Revisar orden" }));
  expect(await screen.findByText("Revisa los campos señalados antes de continuar.")).toHaveFocus();
  expect(screen.getByText(pendingLine)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Descartar artículo" }));
  expect(screen.getByLabelText("Precio unitario neto (CLP)", { exact: true })).toHaveValue("");
  expect(screen.queryByText(pendingLine)).not.toBeInTheDocument();
  await review(user);
  expect(screen.getByRole("table", { name: "Artículos (1)" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Volver a editar" }));

  await choose(user, /Selecciona un artículo activo/, "VAL-01 · Válvula de servicio (UN)");
  fillField("Cantidad", "4");
  fillField("Precio unitario neto (CLP)", "3500");
  await user.click(screen.getByRole("button", { name: "Revisar orden" }));
  expect(await screen.findByText(pendingLine)).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Revisa la orden antes de registrarla" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Agregar a la orden" }));
  await review(user);
  expect(screen.getByRole("table", { name: "Artículos (2)" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  expect(await screen.findByText("Orden OC-DEMO-0001 registrada.")).toBeVisible();
  expect(posts()).toEqual([payload]);
});

it("keeps a newer session when a closed form gets a late 401 and still ends the current one", async () => {
  const late = held();
  const { fetcher, posts } = server((_body, count) => count === 1 ? late.promise : sessionRequired());
  const user = userEvent.setup();
  const first = open("finance");
  await fillOrder(user);
  await review(user);
  await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  first.unmount();

  const { runtime, stop } = await activeSession(fetcher, 9);
  try {
    late.resolve(sessionRequired());
    await settle();
    expect(runtime.snapshot()).toMatchObject({ state: "active", session: { user: { id: 9 } } });

    open("finance");
    await fillOrder(user);
    await review(user);
    await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
    expect(await screen.findByText("Tu sesión terminó. Inicia sesión de nuevo para continuar.")).toBeVisible();
    expect(runtime.snapshot().state).toBe("anonymous");
  } finally {
    stop();
    localStorage.clear();
  }
});

it("starts no order read once the form closes during a lookup", async () => {
  const lookup = held();
  const { fetcher } = server((_body, _count, store) => {
    store.orders.push(order);
    throw new TypeError("Response lost after commit");
  });
  const base = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input, init) => new URL(String(input)).searchParams.has("orderNumber") ? lookup.promise : base(input, init));
  const expired = vi.fn();
  window.addEventListener("omega:session-required", expired);
  try {
    const user = userEvent.setup();
    const view = open("finance");
    await fillOrder(user);
    await review(user);
    await user.click(screen.getByRole("button", { name: "Confirmar y registrar" }));
    expect(await screen.findByText("Verificando si la orden quedó registrada…")).toBeVisible();
    view.unmount();
    lookup.resolve(Response.json({ items: [summaryOf(order)], total: 1, limit: 20, offset: 0 }));
    await settle();
    expect(calls(fetcher, "/api/purchase-orders/7")).toBe(0);
    expect(expired).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("omega:session-required", expired);
  }
});
