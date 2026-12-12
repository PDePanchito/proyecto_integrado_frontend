import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import ProtectedSection from "./protected-route";

const reversalsPath = "/panel/corrections";
const countsPath = "/panel/corrections?view=counts";

function open(role: SessionView["user"]["role"], start = reversalsPath) {
  const session: SessionView = {
    user: { id: 41, displayName: "Persona de prueba", role },
    idleExpiresAt: "2030-01-01T01:00:00Z",
    expiresAt: "2030-01-01T08:00:00Z",
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation((input, init) => {
    const url = new URL(String(input));
    const limit = Number(url.searchParams.get("limit") ?? 20), offset = Number(url.searchParams.get("offset") ?? 0);
    if (init?.method === "POST") return Promise.reject(new TypeError("Synthetic network failure"));
    const items = url.pathname === "/api/inventory/lookups" && url.searchParams.get("kind") === "warehouses"
      ? [{ id: 7, name: "Bodega de prueba" }]
      : url.pathname === "/api/inventory/balances" ? [{
        warehouseId: 7, itemId: 102, itemCode: "ART-002", name: "Filtro de prueba",
        quantity: "7.000", unit: "UN", version: "3",
      }] : [];
    return Promise.resolve(Response.json({ items, total: items.length, limit, offset }));
  });
  vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{
    element: <Outlet context={session} />,
    children: [{ path: "/panel/:section", Component: ProtectedSection }],
  }], { initialEntries: [start] });
  render(<RouterProvider router={router} />);
  return { fetcher, router };
}

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["warehouse", "management"] as const)("mounts real reversals for %s", async role => {
  const { fetcher } = open(role);
  expect(await screen.findByRole("heading", { name: "Correcciones", level: 1 })).toBeVisible();
  expect(screen.getByRole("link", { name: "Correcciones", current: "page" })).toHaveAttribute("href", "/panel/corrections");
  const resource = role === "warehouse" ? "movements" : "reversal-requests";
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => new URL(String(url)).pathname === `/api/inventory/${resource}`)).toBe(true));
  expect(fetcher.mock.calls.every(([url, init]) => !new URL(String(url)).pathname.endsWith("/counts") && init?.method === "GET")).toBe(true);
  expect(screen.getByRole("link", { name: "Reversas", current: "page" })).toHaveAttribute("href", reversalsPath);
  expect(screen.queryByRole("region", { name: "Conteos físicos" })).not.toBeInTheDocument();
});

it.each(["warehouse", "management"] as const)("opens the count URL directly and switches between views for %s", async role => {
  const { fetcher, router } = open(role, countsPath);
  expect(await screen.findByRole("heading", { name: "Conteos físicos" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Conteos físicos", current: "page" })).toHaveAttribute("href", countsPath);
  expect(screen.queryByRole("region", { name: "Reversas de inventario" })).not.toBeInTheDocument();
  const resource = role === "warehouse" ? "/api/inventory/lookups" : "/api/inventory/counts";
  await waitFor(() => expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([resource]));
  await userEvent.click(screen.getByRole("link", { name: "Reversas" }));
  expect(await screen.findByRole("region", { name: "Reversas de inventario" })).toBeVisible();
  expect(router.state.location.search).toBe("");
  expect(screen.queryByRole("region", { name: "Conteos físicos" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("link", { name: "Conteos físicos" }));
  expect(await screen.findByRole("region", { name: "Conteos físicos" })).toBeVisible();
  expect(router.state.location.search).toBe("?view=counts");
  expect(screen.queryByRole("region", { name: "Reversas de inventario" })).not.toBeInTheDocument();
});

it.each((["finance", "supervisor", "technician", "reader"] as const).flatMap(role =>
  [reversalsPath, countsPath].map(url => ({ role, url })),
))("denies $url for $role without API requests", async ({ role, url }) => {
  const { fetcher } = open(role, url);
  expect(await screen.findByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Correcciones" })).not.toBeInTheDocument();
  expect(screen.queryByRole("navigation", { name: "Vistas de correcciones" })).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
});

it("blocks the Correcciones view link while a count receipt is uncertain", async () => {
  const { fetcher, router } = open("warehouse", countsPath);
  await screen.findByText("Bodega de prueba");
  fireEvent.change(screen.getByLabelText("Código del artículo"), { target: { value: "ART-002" } });
  await userEvent.click(screen.getByRole("button", { name: "Consultar saldo" }));
  fireEvent.change(await screen.findByLabelText("Cantidad física (UN)"), { target: { value: "4" } });
  await userEvent.click(screen.getByRole("button", { name: "Registrar conteo" }));
  await screen.findByRole("button", { name: "Reintentar envío original" });
  const nav = within(screen.getByRole("navigation", { name: "Vistas de correcciones" }));
  const reversals = nav.getByRole("link", { name: "Reversas" });
  await userEvent.click(reversals);
  const dialog = within(await screen.findByRole("alertdialog", { name: "¿Salir del conteo?" }));
  expect(router.state.location.search).toBe("?view=counts");
  expect(fetcher.mock.calls.some(([url]) => new URL(String(url)).pathname === "/api/inventory/movements")).toBe(false);
  await userEvent.click(dialog.getByRole("button", { name: "Seguir aquí" }));
  expect(await screen.findByRole("button", { name: "Reintentar envío original" })).toBeEnabled();
  await userEvent.click(reversals);
  const leaving = within(await screen.findByRole("alertdialog", { name: "¿Salir del conteo?" }));
  await userEvent.click(leaving.getByRole("button", { name: "Salir" }));
  expect(await screen.findByRole("region", { name: "Reversas de inventario" })).toBeVisible();
  expect(router.state.location.search).toBe("");
  expect(screen.queryByRole("region", { name: "Conteos físicos" })).not.toBeInTheDocument();
});
