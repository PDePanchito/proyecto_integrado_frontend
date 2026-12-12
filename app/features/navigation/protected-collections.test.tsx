import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import ProtectedSection from "./protected-route";

function open(role: SessionView["user"]["role"], path = "/panel/collections") {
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

afterEach(() => { vi.unstubAllGlobals(); });

it("opens collections from the Finance office and fetches the document page", async () => {
  const fetcher = open("finance", "/panel/office");
  expect(screen.getByRole("link", { name: /Presupuestos por obra/ })).toHaveAttribute("href", "/jobs?status=en_proceso");
  const link = screen.getByRole("link", { name: /Cuentas por cobrar/ });
  expect(link).toHaveAttribute("href", "/panel/collections");
  await userEvent.click(link);
  expect(await screen.findByRole("heading", { name: "Cobros", level: 1 })).toBeVisible();
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => new URL(String(url)).pathname === "/api/receivables")).toBe(true));
});

it("denies direct access before requesting documents for management", () => {
  const fetcher = open("management");
  expect(screen.getByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});
