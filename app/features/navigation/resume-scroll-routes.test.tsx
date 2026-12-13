import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import ClientRoute from "../clients/client-route";
import ItemRoute from "../items/item-route";
import ItemSearchRoute from "../items/item-search-route";
import SupplierRoute from "../suppliers/supplier-route";

function makeSession(): SessionView {
  return {
    user: { id: 1, displayName: "Gerencia Demo", role: "management" },
    idleExpiresAt: "2030-01-01T01:00:00Z",
    expiresAt: "2030-01-01T08:00:00Z",
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  { path: "/clients", pattern: "clients", Component: ClientRoute, heading: "Clientes" },
  { path: "/items", pattern: "items", Component: ItemRoute, heading: "Catálogo de artículos" },
  { path: "/search", pattern: "search", Component: ItemSearchRoute, heading: "Búsqueda por QR" },
  { path: "/suppliers", pattern: "suppliers", Component: SupplierRoute, heading: "Proveedores" },
])("restores heading focus with preventScroll on session refresh for /$pattern", async ({ path, pattern, Component, heading }) => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [], total: 0, limit: 20, offset: 0 })));
  const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
  let refreshSession!: () => void;

  function SessionHost() {
    const [session, setSession] = useState<SessionView>(() => makeSession());
    refreshSession = () => setSession(makeSession());
    return <Outlet context={session} />;
  }

  const router = createMemoryRouter([{
    Component: SessionHost,
    children: [{ path: pattern, Component }],
  }], { initialEntries: [path] });

  render(<RouterProvider router={router} />);
  const h1 = await screen.findByRole("heading", { level: 1, name: heading });
  expect(h1).toHaveFocus();

  focusSpy.mockClear();
  act(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  expect(document.activeElement).toBe(document.body);

  act(() => {
    refreshSession();
  });
  expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
  expect(h1).toHaveFocus();
});
