import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "./session-boundary";

const view = (ttl = 30 * 60_000) => ({ user: { id: 1, displayName: "Técnica de prueba", role: "technician" },
  idleExpiresAt: new Date(Date.now() + ttl).toISOString(), expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString() });
function open() {
  const router = createMemoryRouter([{ path: "/", Component: SessionBoundary, children: [
    { index: true, element: <input aria-label="Borrador de prueba" /> },
  ] }]);
  return render(<RouterProvider router={router} />);
}
const expired = () => Response.json({ code: "SESSION_REQUIRED" }, { status: 401 });
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); vi.useRealTimers(); });

it("unmounts a dirty protected form at the deadline, including during a slow session check", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  let release!: (response: Response) => void;
  const late = new Promise<Response>(resolve => { release = resolve; });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(view(1200))).mockReturnValueOnce(late));
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const draft = screen.getByRole("textbox", { name: "Borrador de prueba" });
  draft.setAttribute("value", "texto sin guardar");
  act(() => { window.dispatchEvent(new Event("focus")); });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1200);
    release(Response.json(view()));
  });
  expect(draft.isConnected).toBe(false);
  expect(screen.getByText(/Tu sesión terminó/)).toBeVisible();
  expect(screen.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
});

it("retries an unconfirmed logout before reading any session after remount", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(view()))
    .mockRejectedValueOnce(new TypeError("connection lost"))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  const page = open();
  await userEvent.click(await screen.findByRole("button", { name: "Cerrar sesión" }));
  expect(await screen.findByText(/No se ha confirmado/)).toBeVisible();
  expect(screen.queryByLabelText("Borrador de prueba")).toBeNull();
  page.unmount();
  open();
  await screen.findByText("Cerraste sesión.");
  expect(fetcher.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/api/auth/session", "/api/auth/logout", "/api/auth/logout",
  ]);
});

it("preserves edits while verifying a resumed session but clears them on revocation", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(view())).mockResolvedValueOnce(expired());
  vi.stubGlobal("fetch", fetcher);
  open();
  const draft = await screen.findByLabelText("Borrador de prueba");
  await userEvent.type(draft, "en curso");
  act(() => { window.dispatchEvent(new Event("offline")); });
  expect(draft).not.toBeVisible();
  act(() => { window.dispatchEvent(new Event("online")); });
  await waitFor(() => expect(draft.isConnected).toBe(false));
  expect(screen.getByText(/Tu sesión terminó/)).toBeVisible();
});
