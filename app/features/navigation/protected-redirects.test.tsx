import { render, screen } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { expect, it } from "vitest";
import Index from "../../routes/_index";
import type { SessionView } from "../auth/session";
import ProtectedSection from "./protected-route";
import type { NavigationRole } from "./role-navigation";

function sessionFor(role: NavigationRole): SessionView {
  return {
    user: { id: 12, displayName: "Usuario Demo", role },
    idleExpiresAt: "2030-01-01T01:00:00Z",
    expiresAt: "2030-01-01T08:00:00Z",
  };
}

function open(role: NavigationRole, initialPath: string) {
  const router = createMemoryRouter([{
    element: <Outlet context={sessionFor(role)} />,
    children: [
      { index: true, Component: Index },
      { path: "panel/:section", Component: ProtectedSection },
      { path: "items", element: <h1>Catálogo de artículos</h1> },
      { path: "clients", element: <h1>Clientes</h1> },
      { path: "suppliers", element: <h1>Proveedores</h1> },
      { path: "search", element: <h1>Búsqueda por QR</h1> },
      { path: "agenda", element: <h1>Mi jornada</h1> },
    ],
  }], { initialEntries: [initialPath] });
  render(<RouterProvider router={router} />);
  return router;
}

it.each([
  ["warehouse", "/items", "Catálogo de artículos"],
  ["technician", "/agenda", "Mi jornada"],
  ["management", "/panel/summary", "Resumen"],
] as const)("redirects signed-in %s from / directly to %s", async (role, expectedPath, heading) => {
  const router = open(role, "/");
  expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
  expect(router.state.location.pathname).toBe(expectedPath);
  expect(router.state.historyAction).toBe("REPLACE");
});

it.each([
  ["warehouse", "/panel/inventory", "/items", "Catálogo de artículos"],
  ["warehouse", "/panel/search", "/search", "Búsqueda por QR"],
  ["finance", "/panel/clients", "/clients", "Clientes"],
  ["management", "/panel/suppliers", "/suppliers", "Proveedores"],
] as const)("redirects %s from legacy %s shell to %s", async (role, legacyPath, targetPath, heading) => {
  const router = open(role, legacyPath);
  expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
  expect(router.state.location.pathname).toBe(targetPath);
  expect(router.state.historyAction).toBe("REPLACE");
});

it("keeps /panel/inventory restricted for roles without inventory access", () => {
  const router = open("technician", "/panel/inventory");
  expect(screen.getByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(router.state.location.pathname).toBe("/panel/inventory");
});
