import { fieldControl, fillField } from "../../../tests/date-fields";
import userEvent from "@testing-library/user-event";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { previewClients } from "../../../examples/jobs/clients";
import type { SessionView } from "../auth/session";
import { SessionBoundary } from "../auth/session-boundary";
import JobRoute, { loader, shouldRevalidate } from "./job-route";
import { accountIds, createV1Seed, type AccountRole } from "./testing/job.fixtures";
import { createJobMockStore } from "./testing/job-store";
import { createJobsMockFetch, createJobsMockHandler } from "./testing/job-mock";

function open(role: AccountRole = "management", boundary = false, seed = createV1Seed()) {
  const session: SessionView = { user: { id: accountIds["gerencia.demo"], role, displayName: "Persona demo" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), expiresAt: new Date(Date.now() + 28_800_000).toISOString() };
  const store = createJobMockStore(seed);
  const mock = createJobsMockFetch(createJobsMockHandler({ store, allowedOrigin: window.location.origin,
    resolveActor: () => ({ role, accountId: session.user.id }) }));
  const post = vi.fn<typeof fetch>(mock);
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/auth/session") return Promise.resolve(Response.json(session));
    if (url.pathname === "/api/clients") return Promise.resolve(previewClients(new Request(input, init), role));
    return init?.method === "POST" ? post(input, init) : mock(input, init);
  });
  vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{ path: "/", element: boundary ? <SessionBoundary /> : <Outlet context={session} />,
    children: [{ path: "jobs/:jobId?/:action?", Component: JobRoute, loader, shouldRevalidate }, { index: true, element: <p>Inicio</p> }],
    HydrateFallback: () => null,
  }], { initialEntries: ["/jobs/new"] });
  const view = render(<main id="contenido"><RouterProvider router={router} /></main>);
  return { router, fetcher, post, mock, store, ...view };
}
const fill = fillField;
async function valid() {
  fireEvent.click(await screen.findByRole("button", { name: "Agrícola Los Aromos Demo SpA · 77777777-7" }));
  fireEvent.click(await screen.findByRole("button", { name: "Supervisora Demo Uno" }));
  fill("Código de obra", "OBR-NEW"); fill("Nombre de obra", "Obra de prueba"); fill("Ubicación", "Chillán");
  fill("Inicio planificado", "2026-12-09"); fill("Término planificado", "2026-12-10");
}
function submit() { fireEvent.submit(screen.getByRole("form", { name: "Crear obra" })); }
const created = () => screen.findByText("Obra creada correctamente.");
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });

it.each(["finance", "warehouse", "supervisor", "technician", "reader"] as const)("denies creation to %s without lookup or mutation", async role => {
  const { fetcher } = open(role);
  expect(await screen.findByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});

it("creates with named client/team selections and reloads the saved detail", async () => {
  const { post, router, mock } = open(); await valid();
  expect(screen.getByText(/La obra no aparecerá en Mi jornada/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Técnica de prueba" }));
  expect(screen.getByText("1 técnico seleccionado")).toBeVisible();
  expect(screen.getByRole("list", { name: "Selección de técnicos (opcional)" })).toHaveTextContent("Técnica de prueba");
  expect(screen.queryByText(/La obra no aparecerá en Mi jornada/)).not.toBeInTheDocument();
  submit(); await created();
  const [url, init] = post.mock.calls[0];
  expect(new URL(String(url)).pathname).toBe("/api/jobs");
  expect(JSON.parse(String(init?.body))).toMatchObject({ jobCode: "OBR-NEW", supervisorId: accountIds["supervisor.demo"], technicianIds: [accountIds["tecnico.demo"]] });
  expect(new Headers(init?.headers).get("Idempotency-Key")).toMatch(/^[a-f0-9-]{36}$/);
  await userEvent.click(screen.getByRole("link", { name: "Ver obra creada" }));
  expect(await screen.findByRole("heading", { name: "Datos de la obra" })).toBeVisible();
  expect(screen.getByText("Obra de prueba")).toBeVisible();
  const response = await mock(new URL(`/api${router.state.location.pathname}`, window.location.origin));
  expect(await response.json()).toMatchObject({ jobCode: "OBR-NEW", technicians: [{ id: accountIds["tecnico.demo"] }] });
  expect(post).toHaveBeenCalledOnce();
});

it.each(["desktop", "iOS"])("requires both selections, validates dates/code and focuses the first invalid input (%s)", async platform => {
  if (platform === "iOS") vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
  const { post } = open();
  expect(await screen.findByRole("button", { name: "Crear obra" })).toBeDisabled();
  await valid(); fill("Código de obra", "lowercase"); fill("Término planificado", "2026-12-08"); submit();
  expect(screen.getByLabelText("Código de obra")).toHaveFocus();
  expect(fieldControl("Término planificado")).toHaveAttribute("aria-invalid", "true");
  expect(post).not.toHaveBeenCalled();
  fill("Código de obra", "OBR-NEW"); submit();
  expect(fieldControl("Término planificado")).toHaveFocus();
  expect(post).not.toHaveBeenCalled();
  fill("Término planificado", "2026-12-09"); submit(); await created();
  expect(JSON.parse(String(post.mock.calls[0][1]?.body)).technicianIds).toEqual([]);
});

it("deduplicates double submit and retries a lost success with the exact original key and payload", async () => {
  const { post, mock } = open(); await valid();
  let release!: () => void;
  post.mockImplementationOnce(async (input, init) => {
    const gate = new Promise<void>(resolve => { release = resolve; });
    await mock(input, init); // server committed, but the receipt was lost
    await gate;
    throw new TypeError("Synthetic network failure");
  });
  submit(); submit();
  expect(post).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Nombre de obra")).toBeDisabled();
  await act(async () => { release(); });
  expect(await screen.findByRole("button", { name: "Reintentar envío original" })).toBeEnabled();
  expect(screen.getByLabelText("Nombre de obra")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Reintentar envío original" })); await created();
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1][1]?.body).toBe(post.mock.calls[0][1]?.body);
  expect(new Headers(post.mock.calls[1][1]?.headers).get("Idempotency-Key"))
    .toBe(new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key"));
});

it.each([500, 502, 503, 504])("keeps the original intent after uncertain %s", async status => {
  const { post } = open(); await valid();
  post.mockResolvedValueOnce(Response.json({ code: "INTERNAL_ERROR" }, { status }));
  submit(); await screen.findByRole("button", { name: "Reintentar envío original" });
  expect(post).toHaveBeenCalledOnce(); submit(); await created();
  expect(post.mock.calls[1][1]?.body).toBe(post.mock.calls[0][1]?.body);
  expect(new Headers(post.mock.calls[1][1]?.headers).get("Idempotency-Key")).toBe(new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key"));
});

it("allows correction after rejected input and offers existing-code lookup", async () => {
  const { post } = open(); await valid(); fill("Código de obra", "OBR-001"); submit();
  const lookup = await screen.findByRole("link", { name: "Buscar obra existente" });
  expect(lookup).toHaveAttribute("href", "/jobs?q=OBR-001");
  expect(screen.getByLabelText("Código de obra")).toBeEnabled();
  fill("Código de obra", "OBR-NEW"); submit(); await created();
  expect(new Headers(post.mock.calls[1][1]?.headers).get("Idempotency-Key")).not.toBe(new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key"));
});

it("asks before abandoning a draft and retains it when staying", async () => {
  const { router } = open(); await valid(); fireEvent.click(screen.getByRole("link", { name: "Cancelar" }));
  expect(await screen.findByRole("alertdialog", { name: "Salir de la creación" })).toHaveFocus();
  expect(router.state.location.pathname).toBe("/jobs/new");
  fireEvent.click(screen.getByRole("button", { name: "Seguir aquí" }));
  expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Obra de prueba");
  fireEvent.click(screen.getByRole("link", { name: "Cancelar" }));
  fireEvent.click(screen.getByRole("button", { name: "Salir sin conservar el formulario" }));
  expect(await screen.findByRole("heading", { name: "Obras" })).toBeVisible();
});

it("clears the draft through the real session boundary on 401", async () => {
  const { post } = open("management", true); await valid();
  post.mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })); submit();
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByRole("form", { name: "Crear obra" })).not.toBeInTheDocument();
});

it("keeps required submission disabled when no supervisors are available", async () => {
  const seed = createV1Seed(); seed.accounts = seed.accounts.filter(account => account.role !== "supervisor");
  open("management", false, seed);
  expect(await screen.findByText("No hay registros disponibles para seleccionar.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Crear obra" })).toBeDisabled();
});

it("searches accounts explicitly, keeps selections and never creates on search Enter", async () => {
  const { post, fetcher } = open(); await valid();
  const initial = fetcher.mock.calls.length;
  fill("Buscar supervisor", "Dos"); expect(fetcher).toHaveBeenCalledTimes(initial);
  fireEvent.keyDown(screen.getByLabelText("Buscar supervisor"), { key: "Enter" });
  expect(await screen.findByRole("button", { name: "Supervisor Demo Dos" })).toBeVisible();
  expect(within(screen.getByRole("list", { name: "Selección de supervisor" })).getByText("Supervisora Demo Uno")).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Supervisor Demo Dos" }));
  submit(); await created();
  expect(JSON.parse(String(post.mock.calls[0][1]?.body)).supervisorId).toBe(accountIds["supervisor2.demo"]);
});

it.each([
  ["Código de obra", "A".repeat(41)], ["Nombre de obra", "   "], ["Nombre de obra", "x".repeat(201)],
  ["Ubicación", "x".repeat(501)], ["Descripción (opcional)", "x".repeat(501)], ["Inicio planificado", ""],
])("rejects invalid %s before sending", async (label, value) => {
  const { post } = open(); await valid(); fill(label, value); submit();
  expect(fieldControl(label)).toHaveAttribute("aria-invalid", "true");
  expect(fieldControl(label)).toHaveFocus(); expect(post).not.toHaveBeenCalled();
});

it("locks the original create after an invalid success receipt and safely retries it", async () => {
  const { post } = open(); await valid();
  post.mockResolvedValueOnce(Response.json({ id: 1 }, { status: 201 })); submit();
  await screen.findByRole("button", { name: "Reintentar envío original" });
  expect(screen.queryByRole("link", { name: "Ver obra creada" })).not.toBeInTheDocument();
  submit(); await created();
  expect(new Headers(post.mock.calls[1][1]?.headers).get("Idempotency-Key")).toBe(new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key"));
});

it("times out a stalled create and offers an explicit original-request retry", async () => {
  const { post } = open(); await valid();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  post.mockReturnValueOnce(new Promise(() => {})); submit();
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(screen.getByRole("button", { name: "Reintentar envío original" })).toBeEnabled();
  expect(post.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(post).toHaveBeenCalledOnce();
  await act(async () => { submit(); });
  expect(screen.getByText("Obra creada correctamente.")).toBeVisible();
});

it("shows an inactive-assignee validation and allows changing the team before retry", async () => {
  const { post } = open(); await valid();
  post.mockResolvedValueOnce(Response.json({ code: "VALIDATION_FAILED", details: [{ field: "supervisorId", code: "OUT_OF_RANGE" }] }, { status: 400 }));
  submit(); expect(await screen.findByText("Selecciona una cuenta activa del perfil indicado.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Supervisor Demo Dos" }));
  submit(); await created();
  expect(JSON.parse(String(post.mock.calls[1][1]?.body)).supervisorId).toBe(accountIds["supervisor2.demo"]);
});

it("paginates account choices without losing the selected supervisor", async () => {
  const seed = createV1Seed();
  seed.accounts.push(...Array.from({ length: 21 }, (_, i) => ({ id: 3000 + i, username: `synthetic${i}`, displayName: `Z Supervisor ${String(i).padStart(2, "0")}`, role: "supervisor" as const, isActive: true })));
  open("management", false, seed); await valid();
  const pages = screen.getByRole("navigation", { name: "Páginas de supervisor" });
  fireEvent.click(within(pages).getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByRole("button", { name: "Z Supervisor 20" })).toBeVisible();
  expect(screen.getByRole("list", { name: "Selección de supervisor" })).toHaveTextContent("Supervisora Demo Uno");
  fireEvent.click(within(screen.getByRole("navigation", { name: "Páginas de supervisor" })).getByRole("button", { name: "Anterior" }));
  expect(await screen.findByRole("button", { name: "Supervisora Demo Uno" })).toBeDisabled();
});

it("keeps synthetic clients local and displays only their selection projection", async () => {
  const { fetcher } = open(); await valid();
  expect(screen.queryByText("prueba@example.test")).not.toBeInTheDocument();
  fill("Buscar cliente", "88.888.888-8");
  fireEvent.click(screen.getByRole("button", { name: "Buscar cliente" }));
  expect(await screen.findByRole("button", { name: "Frutícola Valle Itata Demo Ltda. · 88888888-8" })).toBeVisible();
  const requests = fetcher.mock.calls.filter(([input]) => new URL(String(input)).pathname === "/api/clients");
  expect(new URL(String(requests.at(-1)![0])).searchParams.get("q")).toBe("88888888-8");
});

it.each([undefined, "finance", "technician"])("keeps preview client data protected for %s", role => {
  const response = previewClients(new Request("http://localhost/api/clients?limit=20&offset=0"), role);
  expect(response.status).toBe(role ? 403 : 401);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});


it("removes selections and does not submit duplicate or removed technicians", async () => {
  const { post } = open(); await valid();
  fireEvent.click(screen.getByRole("button", { name: "Técnica de prueba" }));
  expect(screen.getByRole("button", { name: "Técnica de prueba" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Quitar Técnica de prueba" }));
  expect(screen.getByRole("button", { name: "Técnica de prueba" })).toBeEnabled();
  expect(screen.getByText("0 técnicos seleccionados")).toBeVisible();
  expect(screen.getByText(/La obra no aparecerá en Mi jornada/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Crear obra" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Quitar Supervisora Demo Uno" }));
  expect(screen.getByRole("button", { name: "Crear obra" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Supervisor Demo Dos" }));
  submit(); await created();
  expect(JSON.parse(String(post.mock.calls[0][1]?.body)).technicianIds).toEqual([]);
});

it("rejects an oversized search locally and recovers after correction", async () => {
  const { fetcher, post } = open(); await valid();
  const count = fetcher.mock.calls.length;
  fill("Buscar supervisor", "x".repeat(101));
  fireEvent.click(screen.getByRole("button", { name: "Buscar supervisor" }));
  expect(screen.getByText("Usa hasta 100 caracteres sin caracteres de control.")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(count);
  fill("Buscar supervisor", "   Dos   ");
  fireEvent.click(screen.getByRole("button", { name: "Buscar supervisor" }));
  expect(await screen.findByRole("button", { name: "Supervisor Demo Dos" })).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it("aborts a pending create when its form unmounts", async () => {
  const { post, unmount } = open(); await valid();
  post.mockReturnValueOnce(new Promise(() => {})); submit();
  const signal = post.mock.calls[0][1]?.signal;
  expect(signal?.aborted).toBe(false);
  unmount(); expect(signal?.aborted).toBe(true);
});
