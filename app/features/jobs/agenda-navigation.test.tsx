import { fillField } from "../../../tests/date-fields";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type LoaderFunction } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { shouldRevalidate } from "../../root";
import { SessionBoundary } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import AgendaRoute from "./agenda-route";
import { createJobsMockFetch, createJobsMockHandler } from "./testing/job-mock";
import { createJobMockStore } from "./testing/job-store";
import { accountIds, createV1Seed } from "./testing/job.fixtures";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function open(path = "/agenda", role: "management" | "technician" = "management", stalled = false) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const rootGate = deferred<null>();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValue(rootGate.promise);
  const session: SessionView = {
    user: { id: accountIds[role === "management" ? "gerencia.demo" : "tecnico.demo"], role, displayName: "Persona demo" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), expiresAt: new Date(Date.now() + 28_800_000).toISOString(),
  };
  const seed = createV1Seed();
  seed.jobs = Array.from({ length: 21 }, (_, i) => ({ ...seed.jobs[0], id: i + 1, jobCode: `OBR-${101 + i}` }));
  const mock = createJobsMockFetch(createJobsMockHandler({ store: createJobMockStore(seed),
    allowedOrigin: window.location.origin, resolveActor: () => ({ accountId: session.user.id, role }) }));
  const agenda = vi.fn<typeof fetch>(mock);
  if (stalled) agenda.mockReturnValueOnce(deferred<Response>().promise);
  const fetcher = vi.fn<typeof fetch>((input, init) => new URL(String(input)).pathname === "/api/auth/session"
    ? Promise.resolve(Response.json(session)) : agenda(input, init));
  vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{ path: "/", Component: SessionBoundary, loader: rootLoader,
    shouldRevalidate, HydrateFallback: () => null, children: [
      { path: "agenda", Component: AgendaRoute }, { index: true, element: <p>Inicio</p> },
    ] }], { initialEntries: [path] });
  const view = render(<main id="contenido"><RouterProvider router={router} /></main>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(rootLoader).toHaveBeenCalledOnce();
  expect(agenda).toHaveBeenCalledOnce();
  return { router, agenda, fetcher, rootLoader, rootGate, ...view };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });
const sidebar = (label: string) => within(screen.getByRole("navigation", { name: /^Navegación de / }))
  .getByRole("link", { name: label });

async function deadlineAndRetry(agenda: Awaited<ReturnType<typeof open>>["agenda"]) {
  const call = agenda.mock.lastCall!;
  expect(screen.getByRole("status")).toHaveTextContent("Cargando agenda…");
  await act(async () => { await vi.advanceTimersByTimeAsync(3_999); });
  expect(screen.getByRole("status")).toHaveTextContent("Cargando agenda…");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("status")).toHaveTextContent("Omega está tardando en responder…");
  await act(async () => { await vi.advanceTimersByTimeAsync(10_999); });
  expect(screen.queryByRole("button", { name: "Reintentar" })).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("alert")).toHaveTextContent("Omega tardó demasiado en responder. Vuelve a intentarlo.");
  expect(call[1]?.signal?.aborted).toBe(true);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reintentar" })); });
  expect(String(agenda.mock.lastCall![0])).toBe(String(call[0]));
  expect(screen.queryByText("Cargando agenda…")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
}

it.each(["status", "dates", "page", "today", "clear", "back", "forward"] as const)(
  "keeps bounded API recovery when %s changes with a held root revalidation", async action => {
    const { router, agenda, rootLoader, rootGate } = await open("/agenda?status=en_proceso");
    if (action === "back" || action === "forward") {
      await act(async () => { void router.navigate("/agenda?status=finalizada"); });
      if (action === "forward") await act(async () => { void router.navigate(-1); });
      expect(router.state.navigation.state).toBe("idle");
    }
    act(() => { void router.revalidate(); });
    expect(router.state.revalidation).toBe("loading");
    expect(rootLoader).toHaveBeenCalledTimes(2);
    agenda.mockReturnValueOnce(deferred<Response>().promise);
    if (action === "dates") fillField("Desde", "2026-11-23");
    await act(async () => {
      if (action === "status") fireEvent.click(screen.getByRole("link", { name: "Finalizadas" }));
      if (action === "dates") {
        fireEvent.submit(screen.getByRole("form", { name: "Filtros de agenda" }));
      }
      if (action === "page") fireEvent.click(screen.getByRole("link", { name: "Siguiente" }));
      if (action === "today") fireEvent.click(screen.getByRole("button", { name: "Hoy" }));
      if (action === "clear") fireEvent.click(screen.getByRole("link", { name: "Limpiar filtros" }));
      if (action === "back" || action === "forward") void router.navigate(action === "back" ? -1 : 1);
    });
    expect(router.state.navigation.state).toBe("idle");
    expect(rootLoader).toHaveBeenCalledTimes(2);
    await deadlineAndRetry(agenda);
    await act(async () => { rootGate.resolve(null); });
  },
);

const agendaMenuCases = (["management", "technician"] as const).flatMap(role =>
  ["/agenda", "/agenda/"].flatMap(path =>
    ["", "?status=finalizada"].flatMap(query =>
      ["", "#contenido"].map(hash => ({ role, path, query, hash })),
    ),
  ),
);

it.each(agendaMenuCases)("preserves $role recovery with path=$path query=$query hash=$hash and a held root revalidation", async ({ role, path, query, hash }) => {
  const label = role === "management" ? "Agenda" : "Mi jornada";
  const { router, agenda, rootLoader, rootGate } = await open(`${path}${query}${hash}`, role, true);
  const original = agenda.mock.calls[0];
  const originalLocation = router.state.location;
  act(() => { void router.revalidate(); });
  if (query) {
    agenda.mockReturnValueOnce(deferred<Response>().promise);
    // Changing pathname also verifies the session and restarts the bounded read.
    if (path.endsWith("/")) agenda.mockReturnValueOnce(deferred<Response>().promise);
  }
  await act(async () => { fireEvent.click(sidebar(label)); });
  expect(router.state.navigation.state).toBe("idle");
  expect(rootLoader).toHaveBeenCalledTimes(2);
  if (!query) {
    expect(router.state.location).toBe(originalLocation);
    expect(original[1]?.signal?.aborted).toBe(false);
    expect(agenda).toHaveBeenCalledOnce();
  } else {
    expect(router.state.location.search).toBe("");
    expect(original[1]?.signal?.aborted).toBe(true);
    expect(agenda).toHaveBeenCalledTimes(path.endsWith("/") ? 3 : 2);
    for (const call of agenda.mock.calls.slice(0, -1)) expect(call[1]?.signal?.aborted).toBe(true);
  }
  await deadlineAndRetry(agenda);
  await act(async () => { rootGate.resolve(null); });
});

it.each([{ metaKey: true }, { altKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }])(
  "preserves browser handling for modified Agenda clicks %j from a trailing-slash URL", async modifiers => {
    const { router, agenda } = await open("/agenda/#contenido", "management", true);
    const location = router.state.location;
    const nativeClick = vi.fn((event: MouseEvent) => {
      const wasPrevented = event.defaultPrevented;
      // Avoid jsdom browser navigation after observing the event.
      event.preventDefault();
      return wasPrevented;
    });
    document.addEventListener("click", nativeClick, { once: true });
    fireEvent.click(sidebar("Agenda"), modifiers);
    expect(nativeClick).toHaveReturnedWith(false);
    expect(router.state.location).toBe(location);
    expect(router.state.navigation.state).toBe("idle");
    expect(agenda).toHaveBeenCalledOnce();
    expect(agenda.mock.calls[0][1]?.signal?.aborted).toBe(false);
  },
);

it("ends the real session on a current agenda 401 after filter navigation", async () => {
  const { router, agenda, rootLoader } = await open();
  expect(screen.getByRole("link", { name: "OBR-101" })).toBeVisible();
  agenda.mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  // The session-expiry redirect is a real path transition and must still revalidate.
  rootLoader.mockResolvedValue(null);
  await act(async () => { fireEvent.click(screen.getByRole("link", { name: "Finalizadas" })); });
  expect(screen.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.getByText("Tu sesión terminó. Inicia sesión de nuevo para continuar.")).toBeVisible();
  expect(screen.queryByRole("link", { name: "OBR-101" })).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/");
  expect(rootLoader).toHaveBeenCalledTimes(2);
});
