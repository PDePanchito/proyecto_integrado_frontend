import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import ProtectedSection from "./protected-route";

function open(role: SessionView["user"]["role"], path = "/panel/purchases") {
  const session: SessionView = {
    user: { id: 41, displayName: "Persona de prueba", role },
    idleExpiresAt: "2030-01-01T01:00:00Z", expiresAt: "2030-01-01T08:00:00Z",
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
    Response.json({ items: [], total: 0, limit: 20, offset: 0 }));
  vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{
    element: <Outlet context={session} />,
    children: [{ path: "/panel/:section", Component: ProtectedSection }],
  }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return fetcher;
}

const listed = (fetcher: ReturnType<typeof open>) =>
  fetcher.mock.calls.some(([url]) => new URL(String(url)).pathname === "/api/purchase-orders");

afterEach(() => { vi.unstubAllGlobals(); });

it("opens purchase orders from the Finance office with the create action", async () => {
  const fetcher = open("finance", "/panel/office");
  const link = screen.getByRole("link", { name: /Registra pedidos a proveedores/ });
  expect(link).toHaveAttribute("href", "/panel/purchases");
  await userEvent.click(link);
  expect(await screen.findByRole("heading", { name: "Órdenes de compra", level: 1 })).toBeVisible();
  expect(await screen.findByRole("button", { name: "Nueva orden de compra" })).toBeVisible();
  await waitFor(() => expect(listed(fetcher)).toBe(true));
});

it.each(["management", "warehouse"] as const)("lets %s read the list without the create action", async role => {
  const fetcher = open(role);
  expect(await screen.findByRole("heading", { name: "Listado de órdenes" })).toBeVisible();
  await waitFor(() => expect(listed(fetcher)).toBe(true));
  expect(screen.queryByRole("button", { name: "Nueva orden de compra" })).not.toBeInTheDocument();
});

it.each(["supervisor", "technician", "reader"] as const)("denies %s before requesting orders", role => {
  const fetcher = open(role);
  expect(screen.getByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});
