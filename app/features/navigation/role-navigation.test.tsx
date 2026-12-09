import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, isRouteErrorResponse, RouterProvider } from "react-router";
import { expect, it } from "vitest";
import NavigationPreview, { loader } from "./preview-route";

function openPreview(path: string) {
  const router = createMemoryRouter([{
    path: "/vista-previa/:role/:section?",
    loader,
    Component: NavigationPreview,
    ErrorBoundary: () => <h1>Página no encontrada</h1>,
    HydrateFallback: () => null,
  }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

it.each([
  ["management", ["Resumen", "Clientes", "Proveedores", "Obras", "Correcciones", "Usuarios", "Auditoría"]],
  ["finance", ["Oficina", "Clientes", "Proveedores", "Obras", "Cobros", "Usuarios"]],
  ["warehouse", ["Inventario", "Movimientos", "Búsqueda por QR", "Proveedores"]],
  ["supervisor", ["Mi equipo", "Obras", "Hojas de servicio"]],
  ["technician", ["Mi jornada", "Mis obras", "Hojas de servicio", "Registrar servicio"]],
  ["reader", ["Registros autorizados"]],
] as const)("opens the %s landing page and exposes its destinations", async (role, labels) => {
  openPreview(`/vista-previa/${role}`);
  const nav = await screen.findByRole("navigation");
  const links = within(nav).getAllByRole("link");
  expect(links.map(link => link.textContent)).toEqual(labels);
  expect(links[0]).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("heading", { name: labels[0] })).toHaveFocus();
});

it("moves focus and the active link after keyboard navigation", async () => {
  openPreview("/vista-previa/technician/day");
  const user = userEvent.setup();
  const link = await screen.findByRole("link", { name: "Mis obras" });
  link.focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("heading", { name: "Mis obras" })).toHaveFocus();
  expect(link).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "Mi jornada" })).not.toHaveAttribute("aria-current");
});

it.each(["supervisor/collections", "reader/service", "unknown/jobs", "constructor"])(
  "returns 404 for an unavailable preview destination (%s)", async path => {
    const router = openPreview(`/vista-previa/${path}`);
    await screen.findByRole("heading", { name: "Página no encontrada" });
    const [error] = Object.values(router.state.errors ?? {});
    expect(isRouteErrorResponse(error) && error.status).toBe(404);
  },
);
