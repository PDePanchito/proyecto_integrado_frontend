import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type Dispatch, type SetStateAction } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { SessionReadContext } from "../auth/session-boundary";
import { SessionRuntime } from "../auth/session-runtime";
import { Reversals } from "./reversals";
import type { ReversalRole } from "./reversal-api";

const when = "2026-12-12T16:00:00.000Z";
const pending = { id: 61, movementId: 401, status: "pending", reason: "Salida ingresada dos veces", requestedBy: 49,
  requestedAt: when, decisionReason: null, decidedBy: null, decidedAt: null, reversalMovementId: null };
const requestReason = "Corrección de registro";
const actorId = 49;
const movement = (id = 401, manager = false) => ({
  id, folio: `MOV-${id}`, type: "egreso_obra", warehouseId: 7, jobId: 31, occurredAt: when, reversesId: null,
  lines: [{ id: 501, itemId: 101, unit: "UN", quantity: "2.000", stockDelta: "-2.000", deliveredDelta: "2.000",
    ...(manager && { unitCost: "6500.00", lineAmount: "13000.00000" }) }],
});

function page(url: URL, items: unknown[]) {
  const offset = Number(url.searchParams.get("offset")), limit = Number(url.searchParams.get("limit"));
  return Response.json({ items: items.slice(offset, offset + limit), total: items.length, offset, limit });
}

function open(role: ReversalRole, handler: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  const fetcher = vi.fn<typeof fetch>((input, init) => Promise.resolve(handler(new URL(String(input)), init)));
  vi.stubGlobal("fetch", fetcher);
  const runtime = new SessionRuntime();
  vi.spyOn(runtime, "snapshot").mockReturnValue({ state: "active", suspended: false,
    session: { user: { id: actorId, displayName: "Cuenta ficticia", role }, idleExpiresAt: when, expiresAt: when } });
  let setSuspended!: Dispatch<SetStateAction<boolean>>;
  function Workspace() {
    const [suspended, suspend] = useState(false);
    setSuspended = suspend;
    return <SessionReadContext.Provider value={{ runtime, suspended }}><Reversals role={role} actorId={actorId} /></SessionReadContext.Provider>;
  }
  const router = createMemoryRouter([{ path: "/", Component: Workspace },
    { path: "/salir", element: <h1>Inicio</h1> }]);
  render(<RouterProvider router={router} />);
  return { fetcher, router, setSuspended };
}

const fillReason = () => fireEvent.change(screen.getByRole("textbox", { name: "Motivo" }), { target: { value: ` ${requestReason} ` } });
const pathname = (value: URL | RequestInfo) => new URL(String(value)).pathname;
afterEach(() => vi.unstubAllGlobals());

function expectBefore(first: HTMLElement, second: HTMLElement) {
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it("loads warehouse movements by page and retries only the unchanged uncertain request", async () => {
  const rows = Array.from({ length: 21 }, (_, index) => movement(401 - index));
  const created = { ...pending, movementId: 381, reason: requestReason };
  const timeout = deferred<Response>();
  const post = vi.fn<typeof fetch>().mockReturnValueOnce(timeout.promise).mockResolvedValueOnce(Response.json(created, { status: 201 }));
  const { fetcher, router } = open("warehouse", (url, init) => {
    if (init?.method === "POST") return post(url, init);
    if (url.pathname === "/api/inventory/movements") return page(url, rows);
    if (url.pathname === "/api/inventory/movements/381") return Response.json(movement(381));
    return page(url, []);
  });
  await screen.findByRole("button", { name: "Ver MOV-401" });
  expect(fetcher.mock.calls.map(([url]) => pathname(url))).toEqual(["/api/inventory/movements"]);
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  await userEvent.click(await screen.findByRole("button", { name: "Ver MOV-381" }));
  expect(await screen.findByRole("columnheader", { name: "Cambio de stock" })).toBeVisible();
  expect(screen.queryByRole("columnheader", { name: "Costo unitario" })).not.toBeInTheDocument();
  expect(fetcher.mock.calls.map(([url]) => pathname(url))).toEqual([
    "/api/inventory/movements", "/api/inventory/movements", "/api/inventory/movements/381", "/api/inventory/reversal-requests",
  ]);
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Solicitar reversa" }));
  submit();
  expect(screen.getByRole("textbox", { name: "Motivo" })).toHaveAttribute("aria-invalid", "true");
  expect(post).not.toHaveBeenCalled();
  fillReason();
  act(() => { submit(); submit(); });
  expect(post).toHaveBeenCalledTimes(1);
  await act(async () => timeout.resolve(Response.json({ code: "UPSTREAM_TIMEOUT" }, { status: 504 })));
  await screen.findByText(/No pudimos confirmar el envío/);
  expect(screen.getByRole("textbox", { name: "Motivo" })).toHaveAttribute("readonly");
  await act(async () => { await router.navigate("/salir"); });
  expect(await screen.findByRole("alertdialog", { name: "Hay un envío por confirmar" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Seguir aquí" }));
  await userEvent.click(screen.getByRole("button", { name: "Reintentar envío original" }));
  expect(await screen.findByRole("region", { name: "Comprobante de reversa" })).toHaveTextContent("Solicitud registrada");
  expect(post).toHaveBeenCalledTimes(2);
  const [[url, first], [, retry]] = post.mock.calls;
  expect(pathname(url)).toBe("/api/inventory/movements/381/reversal-requests");
  expect(first?.body).toBe(JSON.stringify({ reason: requestReason }));
  expect(retry?.body).toBe(first?.body);
  expect(new Headers(first?.headers).get("Idempotency-Key")).toMatch(/^[a-f0-9-]{36}$/i);
  expect(new Headers(retry?.headers).get("Idempotency-Key")).toBe(new Headers(first?.headers).get("Idempotency-Key"));
});

it.each([
  ["authorize", "Autorizar reversa", "Confirmar autorización", "authorized", 416],
  ["reject", "Rechazar solicitud", "Confirmar rechazo", "rejected", null],
] as const)("reviews the original lines and explicitly confirms the %s decision", async (action, button, confirm, status, resultId) => {
  const result = { ...pending, status, decidedBy: actorId, decidedAt: when, decisionReason: requestReason, reversalMovementId: resultId };
  const post = vi.fn<typeof fetch>().mockResolvedValue(Response.json(result));
  const { fetcher } = open("management", (url, init) => {
    if (init?.method === "POST") return post(url, init);
    if (url.pathname.endsWith("/movements/401")) return Response.json(movement(401, true));
    return page(url, url.searchParams.has("status") ? [pending] : [result]);
  });
  await userEvent.click(await screen.findByRole("button", { name: "Revisar solicitud #61" }));
  expect(await screen.findByRole("grid", { name: "Líneas del movimiento" })).toHaveTextContent("6500.00 CLP");
  await userEvent.click(screen.getByRole("button", { name: button }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  fillReason();
  await userEvent.click(screen.getByRole("button", { name: button }));
  const dialog = await screen.findByRole("alertdialog", { name: confirm });
  expect(dialog).toHaveTextContent("Solicitud #61 · MOV-401");
  const displayedReason = within(dialog).getByText(`Motivo de la decisión: ${requestReason}`);
  expect(post).not.toHaveBeenCalled();
  if (action === "authorize") {
    const effect = within(dialog).getByRole("grid", { name: "Cambios al autorizar la reversa" });
    expect(effect).toHaveTextContent("+2.000");
    expect(effect).toHaveTextContent("-2.000");
    expectBefore(effect, displayedReason);
    const scroll = within(dialog).getByRole("region", { name: "Cambios al autorizar la reversa" });
    expect(scroll).toHaveAttribute("tabindex", "0");
    expectBefore(within(dialog).getByText("Desplaza la tabla horizontalmente para ver todas las columnas."), scroll);
  } else expectBefore(within(dialog).getByText(/El stock y lo entregado a obra se mantendrán/), displayedReason);
  await userEvent.click(within(dialog).getByRole("button", { name: confirm }));
  const receipt = await screen.findByRole("region", { name: "Comprobante de reversa" });
  expect(receipt).toHaveTextContent(action === "authorize" ? "Movimiento resultante MOV-416" : "Reversa rechazada");
  expect(receipt).toHaveTextContent("Solicitada por cuenta #49");
  expect(receipt).toHaveTextContent("Decisión registrada por cuenta #49");
  if (action === "authorize") {
    const originalReason = within(receipt).getByText(`Motivo de la solicitud: ${pending.reason}`);
    expectBefore(within(receipt).getByText("Movimiento resultante MOV-416"), originalReason);
    expectBefore(within(receipt).getByRole("button", { name: "Ver MOV-416" }), originalReason);
  }
  expect(post).toHaveBeenCalledTimes(1);
  const [url, request] = post.mock.calls[0];
  expect(pathname(url)).toBe("/api/inventory/reversal-requests/61/decision");
  expect(request?.body).toBe(JSON.stringify({ action, reason: requestReason }));
  await userEvent.click(within(receipt).getByRole("button", { name: "Ver historial del movimiento" }));
  await waitFor(() => expect(fetcher.mock.calls.some(([value]) => {
    const query = new URL(String(value)).searchParams;
    return query.get("movementId") === "401" && !query.has("status");
  })).toBe(true));
});

it("shows the existing pending request after a known conflict", async () => {
  let conflicted = false;
  open("warehouse", (url, init) => {
    if (init?.method === "POST") {
      conflicted = true;
      return Response.json({ code: "REVERSAL_PENDING", message: "Private diagnostics" }, { status: 409 });
    }
    if (url.pathname.endsWith("/movements/401")) return Response.json(movement());
    if (url.pathname.endsWith("/movements")) return page(url, [movement()]);
    return page(url, conflicted ? [pending] : []);
  });
  expect(await screen.findByRole("button", { name: "Ver MOV-401" })).toHaveClass("min-h-11");
  await userEvent.click(screen.getByRole("button", { name: "Ver MOV-401" }));
  await screen.findByRole("textbox", { name: "Motivo" });
  fillReason();
  expect(screen.getByRole("button", { name: "Solicitar reversa" })).toHaveClass("min-h-11");
  await userEvent.click(screen.getByRole("button", { name: "Solicitar reversa" }));
  expect(await screen.findByRole("button", { name: "Revisar solicitud #61" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Revisar solicitud #61" })).toHaveClass("min-h-11");
  expect(screen.getByRole("alert")).toHaveTextContent("solicitud de reversa pendiente");
  expect(screen.queryByText("Private diagnostics")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reintentar envío original" })).not.toBeInTheDocument();
});

it("disables an open decision while refreshing the session and after detecting a reversal as its target", async () => {
  const refreshed = deferred<Response>();
  let revalidating = false;
  const { fetcher, setSuspended } = open("management", url => {
    if (url.pathname.endsWith("/movements/401")) return revalidating ? refreshed.promise : Response.json(movement(401, true));
    return page(url, [pending]);
  });
  await userEvent.click(await screen.findByRole("button", { name: "Revisar solicitud #61" }));
  const motive = "x".repeat(1000);
  fireEvent.change(await screen.findByRole("textbox", { name: "Motivo" }), { target: { value: motive } });
  await userEvent.click(screen.getByRole("button", { name: "Autorizar reversa" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Confirmar autorización" });
  const confirm = () => within(dialog).getByRole("button", { name: "Confirmar autorización" });
  expect(confirm()).toBeEnabled();
  expect(within(dialog).getByText(`Motivo de la decisión: ${motive}`).parentElement).toHaveClass("min-w-0", "wrap-anywhere");
  revalidating = true;
  act(() => setSuspended(true));
  expect(confirm()).toBeDisabled();
  act(() => setSuspended(false));
  expect(confirm()).toBeDisabled();
  await act(async () => refreshed.resolve(Response.json({ ...movement(401, true), type: "reversa", reversesId: 400 })));
  expect(confirm()).toBeDisabled();
  expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
});
