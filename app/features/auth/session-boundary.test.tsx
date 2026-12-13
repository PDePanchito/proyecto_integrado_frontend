import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "./session-boundary";

const view = (ttl = 30 * 60_000) => ({ user: { id: 1, displayName: "Técnica de prueba", role: "technician" },
  idleExpiresAt: new Date(Date.now() + ttl).toISOString(), expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString() });
function open(path = "/") {
  const router = createMemoryRouter([{ path: "/", Component: SessionBoundary, children: [
    { index: true, element: <input aria-label="Borrador de prueba" /> },
    { path: "panel/:section", element: <input aria-label="Borrador de prueba" /> },
  ] }], { initialEntries: [path] });
  return { ...render(<RouterProvider router={router} />), router };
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
  expect(screen.queryByText("Conexión restablecida")).toBeNull();
});

function pendingResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(release => { resolve = release; });
  return { promise, resolve };
}

it("shows a loading indicator while the initial session is pending", async () => {
  const pending = pendingResponse();
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(pending.promise));
  open();
  expect(screen.getByRole("status")).toHaveTextContent("Cargando…");
  expect(screen.queryByText(/Necesitas conexión/)).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  await act(async () => { pending.resolve(expired()); });
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByText("Cargando…")).toBeNull();
});

it("shows loading during route verification and restores the protected form after success", async () => {
  const pending = pendingResponse();
  const session = view();
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(session)).mockReturnValueOnce(pending.promise);
  vi.stubGlobal("fetch", fetcher);
  const { router } = open("/panel/summary");
  const draft = await screen.findByRole("textbox", { name: "Borrador de prueba" });
  await userEvent.type(draft, "en curso");
  await act(async () => { await router.navigate("/panel/jobs"); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("status")).toHaveTextContent("Verificando tu sesión…");
  expect(screen.queryByText(/Necesitas conexión/)).toBeNull();
  expect(draft).not.toBeVisible();
  await act(async () => { pending.resolve(Response.json(session)); });
  expect(draft).toBeVisible();
  expect(draft).toHaveValue("en curso");
  expect(screen.queryByText("Verificando tu sesión…")).toBeNull();
});

it("distinguishes offline suspension from a pending check and recovers on reconnect", async () => {
  const pending = pendingResponse();
  const session = view();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(session)).mockReturnValueOnce(pending.promise));
  open();
  const draft = await screen.findByRole("textbox", { name: "Borrador de prueba" });
  act(() => { window.dispatchEvent(new Event("offline")); });
  expect(draft).not.toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Conéctate a internet para continuar.");
  expect(screen.queryByText("Verificando tu sesión…")).toBeNull();
  act(() => { window.dispatchEvent(new Event("online")); });
  expect(screen.getByRole("status")).toHaveTextContent("Verificando tu sesión…");
  expect(screen.queryByText("Conexión restablecida")).toBeNull();
  await act(async () => { pending.resolve(Response.json(session)); });
  expect(draft).toBeVisible();
  expect(await screen.findByText("Conexión restablecida")).toBeVisible();
});

it("replaces loading with a recoverable error after a failed navigation check", async () => {
  const pending = pendingResponse();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(view())).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(Response.json(view())));
  const { router } = open("/panel/summary");
  await screen.findByRole("textbox", { name: "Borrador de prueba" });
  await act(async () => { await router.navigate("/panel/jobs"); });
  await act(async () => { pending.resolve(Response.json({}, { status: 503 })); });
  expect(screen.queryByText("Verificando tu sesión…")).toBeNull();
  expect(screen.getByRole("heading", { name: "Sesión sin verificar" })).toBeVisible();
  expect(screen.queryByLabelText("Borrador de prueba")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Volver a intentar" }));
  expect(await screen.findByRole("textbox", { name: "Borrador de prueba" })).toBeVisible();
});

it("restores the same draft and reading position after the session is verified", async () => {
  const pending = pendingResponse();
  const session = view();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(session)).mockReturnValueOnce(pending.promise));
  const scroll = vi.fn();
  vi.stubGlobal("scrollTo", scroll);
  const height = vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(3000);
  try {
    open("/panel/jobs");
    const draft = await screen.findByRole("textbox");
    await userEvent.type(draft, "prueba");
    vi.stubGlobal("scrollY", 560.5);
    vi.stubGlobal("innerHeight", 2440);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(draft).not.toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Verificando tu sesión…");
    expect(scroll).not.toHaveBeenCalled();
    vi.stubGlobal("scrollY", 0);
    await act(async () => { pending.resolve(Response.json(session)); });
    expect(draft).toBeVisible();
    expect(draft).toHaveValue("prueba");
    expect(screen.queryByText("Conexión restablecida")).toBeNull();
    expect(scroll).toHaveBeenCalledWith({ top: 560.5, behavior: "instant" });
  } finally {
    height.mockRestore();
  }
});
