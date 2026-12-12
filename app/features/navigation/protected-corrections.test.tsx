import { render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import ProtectedSection from "./protected-route";

function open(role: SessionView["user"]["role"]) {
  const session: SessionView = {
    user: { id: 41, displayName: "Persona de prueba", role },
    idleExpiresAt: "2030-01-01T01:00:00Z",
    expiresAt: "2030-01-01T08:00:00Z",
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(input => {
    const url = new URL(String(input));
    const limit = Number(url.searchParams.get("limit") ?? 20), offset = Number(url.searchParams.get("offset") ?? 0);
    return Promise.resolve(Response.json({ items: [], total: 0, limit, offset }));
  });
  vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{
    element: <Outlet context={session} />,
    children: [{ path: "/panel/:section", Component: ProtectedSection }],
  }], { initialEntries: ["/panel/corrections"] });
  render(<RouterProvider router={router} />);
  return fetcher;
}

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["warehouse", "management"] as const)("mounts real reversals for %s", async role => {
  const fetcher = open(role);
  expect(await screen.findByRole("heading", { name: "Correcciones", level: 1 })).toBeVisible();
  expect(screen.getByRole("link", { name: "Correcciones", current: "page" })).toHaveAttribute("href", "/panel/corrections");
  const resource = role === "warehouse" ? "movements" : "reversal-requests";
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => new URL(String(url)).pathname === `/api/inventory/${resource}`)).toBe(true));
  expect(fetcher.mock.calls.every(([url, init]) => !new URL(String(url)).pathname.endsWith("/counts") && init?.method === "GET")).toBe(true);
});

it.each(["finance", "supervisor", "technician", "reader"] as const)("denies a direct corrections URL for %s", async role => {
  const fetcher = open(role);
  expect(await screen.findByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Correcciones" })).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
});
