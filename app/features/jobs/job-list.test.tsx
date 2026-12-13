import { fieldControl, fillField } from "../../../tests/date-fields";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect, useState } from "react";
import { createMemoryRouter, Outlet, RouterProvider, useNavigation, type LoaderFunction } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { shouldRevalidate as shouldRevalidateRoot } from "../../root";
import { SessionBoundary } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import ProtectedSection from "../navigation/protected-route";
import JobRoute, { loader, shouldRevalidate } from "./job-route";
import type { JobsApi, JobPage, JobSummary } from "./job";
import { accountIds, clientIds, createV1Seed, jobIds, type JobMockSeed } from "./testing/job.fixtures";
import { createJobsMockFetch, createJobsMockHandler } from "./testing/job-mock";
import { createJobMockStore } from "./testing/job-store";

// Keep the real adapter in every test except the state-boundary race, which needs a
// promise that resolves even after the caller aborts it.
const adapter = vi.hoisted(() => ({ instances: [] as JobsApi[] }));
vi.mock("./job-api", async importOriginal => {
  const actual = await importOriginal<typeof import("./job-api")>();
  return { ...actual, createJobsApi: () => {
    const instance = actual.createJobsApi();
    adapter.instances.push(instance);
    return instance;
  } };
});

const profiles = {
  management: "gerencia.demo", finance: "finanzas.demo", supervisor: "supervisor.demo",
  technician: "tecnico.demo", reader: "consulta.demo", warehouse: "bodega.demo",
} as const;
const searchLabel = "Buscar por código, nombre o cliente";
const loading = "Cargando obras…";
const slow = "Omega está tardando en responder…";
const connection = "No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo.";
const timeout = "Omega tardó demasiado en responder. Vuelve a intentarlo.";
const serverError = "No pudimos completar la solicitud. Inténtalo más tarde.";
const invalid = "Revisa los filtros indicados.";

function sessionFor(role: keyof typeof profiles, id = accountIds[profiles[role]]): SessionView {
  return { user: { role, id, displayName: "Persona de prueba" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    expiresAt: new Date(Date.now() + 28_800_000).toISOString() };
}

function open(path: string, role: keyof typeof profiles = "management", boundary = false, rootLoader?: LoaderFunction,
  rootRevalidation?: typeof shouldRevalidateRoot, routeLoader: LoaderFunction = loader) {
  let changeSession!: (session: SessionView) => void;
  function Context() {
    const [session, setSession] = useState(() => sessionFor(role));
    changeSession = setSession;
    return <Outlet context={session} />;
  }
  const navigationCommitted = vi.fn();
  function Root() {
    const navigation = useNavigation();
    useLayoutEffect(() => { navigationCommitted(navigation.state); }, [navigation]);
    return boundary ? <SessionBoundary /> : <Context />;
  }
  const router = createMemoryRouter([{ path: "/", Component: Root,
    loader: rootLoader, shouldRevalidate: rootRevalidation, children: [
    { path: "jobs/:jobId?/:action?", Component: JobRoute, loader: routeLoader, shouldRevalidate, HydrateFallback: () => null },
    { path: "panel/:section", Component: ProtectedSection },
    { index: true, element: <h1>Inicio</h1> },
  ], HydrateFallback: () => null }], { initialEntries: [path] });
  const view = render(<RouterProvider router={router} />);
  return { router, navigationCommitted, ...view, changeSession: (session: SessionView) => act(() => changeSession(session)) };
}

function mockFetch(role: keyof typeof profiles = "management", seed = createV1Seed()) {
  const fetcher = vi.fn(createJobsMockFetch(createJobsMockHandler({
    store: createJobMockStore(seed),
    allowedOrigin: window.location.origin,
    resolveActor: () => ({ role, accountId: accountIds[profiles[role]] }),
  })));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function deferred<T = Response>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { resolve, promise };
}

function lastQuery(fetcher: ReturnType<typeof mockFetch>) {
  const [url, request] = fetcher.mock.lastCall!;
  expect(new URL(String(url)).pathname).toBe("/api/jobs");
  expect(request).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store" });
  return Object.fromEntries(new URL(String(url)).searchParams);
}

const empty = (offset = 0) => Response.json({ items: [], total: 0, limit: 20, offset });
const problem = (status: number, code: string) => Response.json({ code, message: "Private server message" }, { status });
const field = fieldControl;
const fill = fillField;
const apply = () => fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

it.each([
  ["management", true, ["OBR-001", "OBR-002", "OBR-003"]],
  ["finance", false, ["OBR-001", "OBR-002", "OBR-003"]],
  ["supervisor", true, ["OBR-001", "OBR-003"]],
  ["technician", false, ["OBR-001", "OBR-003"]],
  ["reader", false, ["OBR-001", "OBR-002", "OBR-003"]],
] as const)("renders the server's %s projection in its original order", async (role, team, codes) => {
  const fetcher = mockFetch(role);
  open("/jobs", role);
  const table = await screen.findByRole("grid", { name: "Registro de obras" });
  expect((await within(table).findAllByRole("columnheader")).map(cell => cell.textContent)).toEqual([
    "Código", "Nombre", "Cliente", "Ubicación", "Fechas planificadas", "Estado", ...(team ? ["Supervisor"] : []),
  ]);
  expect(within(table).getAllByRole("rowheader").map(cell => cell.textContent)).toEqual(codes);
  expect(within(table).getByText(/Mantención de cámara de frío/)).toBeVisible();
  expect(within(table).getAllByText("Agrícola Los Aromos Demo SpA")).toHaveLength(2);
  expect(within(table).getAllByText("Camino Demo km 3, Chillán")).toHaveLength(2);
  expect(within(table).getByRole("gridcell", { name: "23-11-2026 – 04-12-2026" })).toBeVisible();
  expect(within(table).getByText("Finalizada")).toBeVisible();
  expect(within(table).queryAllByText("Supervisora Demo Uno")).toHaveLength(team ? 2 : 0);
  expect(within(table).getAllByRole("link").map(link => link.textContent)).toEqual(codes);
  const scrollRegion = screen.getByRole("region", { name: "Registro de obras" });
  expect(scrollRegion).toContainElement(table);
  expect(scrollRegion).toHaveClass("overflow-x-auto");
  expect(scrollRegion).toHaveAttribute("tabindex", "0");
  screen.getByRole("button", { name: "Aplicar filtros" }).focus();
  await userEvent.tab();
  expect(scrollRegion).toHaveFocus();
  for (const cell of within(table).getAllByRole("gridcell")) {
    expect(cell).toHaveClass("break-normal");
    expect(cell).not.toHaveClass("wrap-anywhere");
  }
  expect(screen.queryByLabelText("ID de supervisor") !== null).toBe(role === "management");
  expect(screen.queryByLabelText("ID de técnico") !== null).toBe(role === "management");
  expect(Boolean(screen.queryByRole("button", { name: "Tarifas de mano de obra" }))).toBe(role === "management");
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("/costing/labor-rates"))).toBe(false);
  expect(lastQuery(fetcher)).toEqual({ limit: "20", offset: "0" });
});

it("keeps the rate draft and uncertain POST review across register navigation, scoped to the session", async () => {
  const jobs = mockFetch();
  const post = deferred();
  const rates = vi.fn<typeof fetch>(async (_url, init) => init?.method === "POST" ? post.promise : empty());
  vi.stubGlobal("fetch", (url: URL, init: RequestInit) => new URL(String(url)).pathname === "/api/costing/labor-rates"
    ? rates(url, init) : jobs(url, init));
  const { router, changeSession } = open("/jobs");
  await screen.findByRole("rowheader", { name: "OBR-001" });
  fireEvent.click(screen.getByRole("button", { name: "Tarifas de mano de obra" }));
  await screen.findByText("Sin tarifas registradas");
  fill("Tarifa por hora (CLP)", "18000.00");
  fill("Motivo", "Tarifa autorizada para verificación");
  const submit = () => fireEvent.submit(screen.getByRole("form", { name: "Registrar tarifa global" }));
  const postCalls = () => rates.mock.calls.filter(([, init]) => init?.method === "POST");
  submit();
  expect(postCalls()).toHaveLength(1);
  const postSignal = postCalls()[0][1]?.signal;

  fill(searchLabel, "OBR-001");
  apply();
  await waitFor(() => expect(router.state.location.search).toBe("?q=OBR-001"));
  expect(screen.getByRole("button", { name: "Registrando tarifa…" })).toBeDisabled();
  expect(field("Tarifa por hora (CLP)")).toHaveValue("18000.00");
  expect(postSignal?.aborted).toBe(false);

  await act(async () => post.resolve(problem(504, "UPSTREAM_TIMEOUT")));
  await screen.findByRole("button", { name: "La tarifa no aparece en el historial" });
  expect(screen.getByText(/No pudimos confirmar el registro/)).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "En proceso" }));
  await waitFor(() => expect(new URLSearchParams(router.state.location.search).get("status")).toBe("en_proceso"));
  await act(() => router.navigate("/jobs?status=en_proceso&q=OBR-001&page=2"));
  await screen.findByRole("button", { name: "La tarifa no aparece en el historial" });
  expect(field("Motivo")).toHaveValue("Tarifa autorizada para verificación");
  expect(screen.getByRole("button", { name: "Registrar tarifa" })).toBeDisabled();
  submit();
  expect(postCalls()).toHaveLength(1);

  changeSession({ ...sessionFor("management"), expiresAt: "2099-01-01T00:00:00Z" });
  fireEvent.click(screen.getByRole("button", { name: "Tarifas de mano de obra" }));
  await screen.findByText("Sin tarifas registradas");
  expect(field("Tarifa por hora (CLP)")).toHaveValue("");
  expect(screen.getByRole("button", { name: "Registrar tarifa" })).toBeEnabled();
  expect(postCalls()).toHaveLength(1);
});

it("gives a one-character job code a minimum 44 by 44 pixel link target", async () => {
  const seed = createV1Seed();
  seed.jobs[0].jobCode = "A";
  mockFetch("management", seed);
  open("/jobs");
  expect(await screen.findByRole("link", { name: "A" })).toHaveClass("min-w-11", "min-h-11");
});

it("keeps the register and jobs endpoint unavailable to warehouse", async () => {
  const fetcher = mockFetch("warehouse");
  open("/jobs?status=en_proceso", "warehouse");
  expect(await screen.findByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(screen.queryByRole("form", { name: "Filtros de obras" })).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["finance", "supervisor", "technician", "reader"] as const)(
  "blocks tampered assignment filters for %s and retains the other filters when explicitly removed", async role => {
    const fetcher = mockFetch(role);
    const { router } = open("/jobs?status=en_proceso&supervisorId=1&technicianId=2147483647", role);
    expect(await screen.findByRole("alert")).toHaveTextContent(invalid);
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("ID de supervisor")).not.toBeInTheDocument();
    apply();
    expect(screen.getByRole("alert")).toHaveTextContent(invalid);
    expect(fetcher).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("link", { name: "Quitar filtros inválidos" }));
    await screen.findByRole("grid");
    expect(router.state.location.search).toBe("?status=en_proceso");
    expect(lastQuery(fetcher)).toEqual({ status: "en_proceso", limit: "20", offset: "0" });
  },
);

it.each([
  "status=inventada", "q=a&q=b", "clientId=0", "clientId=2147483648", "page=0", "page=107374184",
  "page=2&offset=20", "limit=10", "offset=20", "sort=name", "to=2026-11-23&from=2026-11-24",
  "from=2026-02-30", "clientId=+1", "accountId=1", "q=%20", "supervisorId=0", "technicianId=2147483648",
])("blocks invalid URL parameters (%s) until the user removes them", async search => {
  const fetcher = mockFetch();
  open(`/jobs?${search}`);
  expect(await screen.findByRole("alert")).toHaveTextContent(invalid);
  expect(fetcher).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("link", { name: "Quitar filtros inválidos" }));
  await screen.findByRole("grid");
  expect(lastQuery(fetcher)).not.toHaveProperty("page");
});

it("retains unrelated filters when removing invalid query parameters", async () => {
  const fetcher = mockFetch();
  open("/jobs?status=finalizada&clientId=0&unknown=yes&q=Revisión&page=3");
  expect(await screen.findByRole("alert")).toHaveTextContent(invalid);
  expect(field("ID de cliente")).toHaveAccessibleDescription("Revisa el largo o rango permitido.");
  expect(fetcher).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("link", { name: "Quitar filtros inválidos" }));
  expect(await screen.findByRole("rowheader", { name: "OBR-003" })).toBeVisible();
  expect(lastQuery(fetcher)).toEqual({ status: "finalizada", q: "Revisión", limit: "20", offset: "0" });
});

it.each([
  ["clientId=&clientId=41", "ID de cliente"],
  ["q=&q=Demo", searchLabel],
  ["from=2026-11-23&from=2026-11-24", "Desde"],
  ["to=2026-11-23&to=2026-11-24", "Hasta"],
  ["supervisorId=&supervisorId=1913", "ID de supervisor"],
  ["technicianId=&technicianId=1721", "ID de técnico"],
  ["clientId=", "ID de cliente"],
  ["q=De%0Amo", searchLabel],
])("does not replace untouched URL values on Apply (%s)", async (search, label) => {
  const fetcher = mockFetch();
  const { router } = open(`/jobs?${search}`);
  await screen.findByRole("alert");
  apply();
  expect(field(label)).toHaveFocus();
  expect(router.state.location.search).toBe(`?${search}`);
  expect(fetcher).not.toHaveBeenCalled();

  // Editing a different field does not authorize replacing the invalid one.
  if (label === searchLabel) fill("ID de cliente", "41");
  else fill(searchLabel, "Demo");
  apply();
  expect(router.state.location.search).toBe(`?${search}`);
  expect(fetcher).not.toHaveBeenCalled();
});

it("only replaces an edited parameter and keeps untouched URL spelling", async () => {
  const fetcher = mockFetch();
  const { router } = open("/jobs?clientId=&clientId=41&supervisorId=0001&q=+Demo+&page=2");
  await screen.findByRole("alert");
  fill("ID de cliente", "41");
  apply();
  await screen.findByText("No hay obras que coincidan con los filtros.");
  expect(router.state.location.search).toBe("?clientId=41&supervisorId=0001&q=+Demo+");
  expect(lastQuery(fetcher)).toEqual({ clientId: "41", supervisorId: "1", q: "Demo", limit: "20", offset: "0" });
});

it("resets the page on Apply even when the applied filters are untouched", async () => {
  const fetcher = mockFetch();
  const { router } = open("/jobs?q=Demo&page=2");
  await screen.findByText(/Página 2 de 1/);
  apply();
  expect(await screen.findByText(/Página 1 de 1/)).toBeVisible();
  expect(screen.queryByText(/Página 2 de 1/)).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(router.state.location.search).toBe("?q=Demo");
  expect(lastQuery(fetcher)).toEqual({ q: "Demo", limit: "20", offset: "0" });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("rejects an invalid page before Apply can remove it", async () => {
  const fetcher = mockFetch();
  const { router } = open("/jobs?q=Demo&page=0");
  await screen.findByRole("alert");
  apply();
  expect(screen.getByRole("alert")).toHaveTextContent(invalid);
  expect(router.state.location.search).toBe("?q=Demo&page=0");
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["correct", "remove"] as const)("does not drop a sanitized invalid URL date on Apply (%s)", async action => {
  const fetcher = mockFetch();
  open("/jobs?from=2026-02-30");
  await screen.findByRole("alert");
  expect(field("Desde")).toHaveAttribute("data-placeholder", "true");
  apply();
  expect(screen.getByRole("alert")).toHaveTextContent(invalid);
  expect(field("Desde")).toHaveFocus();
  expect(fetcher).not.toHaveBeenCalled();

  if (action === "correct") {
    fill("Desde", "2026-02-28");
    apply();
  } else {
    await userEvent.click(screen.getByRole("link", { name: "Quitar filtros inválidos" }));
  }
  await screen.findByRole("grid");
  expect(lastQuery(fetcher)).toEqual({
    limit: "20", offset: "0", ...(action === "correct" ? { from: "2026-02-28" } : {}),
  });
});

it("rejects a partially entered segmented date, then accepts an explicitly cleared bound", async () => {
  const fetcher = mockFetch();
  open("/jobs?to=2026-12-07");
  await screen.findByRole("grid");
  const input = field("Hasta");
  fireEvent.keyDown(input, { key: "Backspace" });
  apply();
  expect(screen.getByRole("alert")).toHaveTextContent(invalid);
  expect(input).toHaveFocus();
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(fetcher).toHaveBeenCalledOnce();

  fill("Hasta", "");
  apply();
  await screen.findByRole("grid");
  expect(lastQuery(fetcher)).toEqual({ limit: "20", offset: "0" });
});

it("switches status immediately, discards unapplied drafts, resets the page and keeps browser history", async () => {
  const fetcher = mockFetch();
  const { router } = open(`/jobs?status=en_proceso&clientId=${clientIds["CLI-01"]}&page=2`);
  await screen.findByText("Página 2 de 1 · Total de obras: 1");
  const tabs = () => within(screen.getByRole("navigation", { name: "Estado de las obras" }));
  expect(tabs().getByRole("link", { name: "En proceso" })).toHaveAttribute("aria-current", "page");
  fill("ID de cliente", "1");
  const completed = tabs().getByRole("link", { name: "Finalizadas" });
  completed.focus();
  await userEvent.keyboard("{Enter}");
  expect(await screen.findByRole("rowheader", { name: "OBR-003" })).toBeVisible();
  expect(field("ID de cliente")).toHaveValue(String(clientIds["CLI-01"]));
  expect(lastQuery(fetcher)).toMatchObject({ status: "finalizada", clientId: String(clientIds["CLI-01"]), offset: "0" });
  expect(tabs().getByRole("link", { name: "Finalizadas" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "Obras" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("heading", { name: "Obras" })).toHaveFocus();
  await userEvent.click(tabs().getByRole("link", { name: "Todas" }));
  expect(await screen.findByRole("rowheader", { name: "OBR-001" })).toBeVisible();
  expect(lastQuery(fetcher)).not.toHaveProperty("status");
  await act(() => router.navigate(-1));
  expect(await screen.findByRole("rowheader", { name: "OBR-003" })).toBeVisible();
  await act(() => router.navigate(1));
  expect(await screen.findByRole("rowheader", { name: "OBR-001" })).toBeVisible();
  await userEvent.click(screen.getByRole("link", { name: "Limpiar filtros" }));
  expect(router.state.location.search).toBe("");
  expect(await screen.findByRole("rowheader", { name: "OBR-002" })).toBeVisible();
  expect(lastQuery(fetcher)).toEqual({ limit: "20", offset: "0" });
});

it("shows linked field errors, focuses the first, then applies the inclusive date and ID boundaries", async () => {
  const fetcher = mockFetch();
  const { router } = open("/jobs?page=2");
  await screen.findByText("Página 2 de 1 · Total de obras: 3");
  fill(searchLabel, "x".repeat(101));
  fill("ID de cliente", "0");
  fill("Desde", "2026-11-25");
  fill("Hasta", "2026-11-24");
  fill("ID de supervisor", "2147483648");
  fill("ID de técnico", "0");
  apply();
  expect(screen.getByRole("alert")).toHaveTextContent(invalid);
  expect(field(searchLabel)).toHaveFocus();
  for (const name of [searchLabel, "ID de cliente", "Hasta", "ID de supervisor", "ID de técnico"]) {
    expect(field(name)).toHaveAttribute("aria-invalid", "true");
    expect(field(name)).toHaveAccessibleDescription(/.{5}/);
  }
  expect(fetcher).toHaveBeenCalledTimes(1);
  fill(searchLabel, "x".repeat(100));
  fill("ID de cliente", "1");
  fill("Hasta", "2026-11-25");
  fill("ID de supervisor", "2147483647");
  fill("ID de técnico", "1");
  apply();
  expect(await screen.findByText("No hay obras que coincidan con los filtros.")).toBeVisible();
  expect(lastQuery(fetcher)).toEqual({
    q: "x".repeat(100), clientId: "1", from: "2026-11-25", to: "2026-11-25",
    supervisorId: "2147483647", technicianId: "1", limit: "20", offset: "0",
  });
  expect(new URLSearchParams(router.state.location.search).has("page")).toBe(false);
});

it("submits literal wildcards and lets management filter retained inactive assignments", async () => {
  const seed = createV1Seed();
  seed.jobs[0].name = "Obra de prueba %_";
  seed.jobs[0].technicianIds.push(accountIds["tecnico.inactivo.demo"]);
  const fetcher = mockFetch("management", seed);
  open("/jobs");
  await screen.findByRole("rowheader", { name: "OBR-002" });
  fill(searchLabel, " %_ ");
  fill("Desde", "2026-12-04");
  fill("Hasta", "2026-12-04");
  fill("ID de técnico", String(accountIds["tecnico.inactivo.demo"]));
  apply();
  expect(await screen.findByText("Obra de prueba %_")).toBeVisible();
  expect(screen.getAllByRole("rowheader").map(cell => cell.textContent)).toEqual(["OBR-001"]);
  expect(lastQuery(fetcher)).toMatchObject({ q: "%_", technicianId: "1987", offset: "0" });
});

it("paginates 20 rows at a time, preserving filters, and recovers from a page past the end", async () => {
  const seed = createV1Seed();
  const first = seed.jobs[0];
  seed.jobs = Array.from({ length: 23 }, (_, n) => ({ ...first, id: n + 1, jobCode: `PAG-${n + 1}` }));
  const fetcher = mockFetch("management", seed);
  const { router } = open("/jobs?q=PAG");
  expect(await screen.findByText("Página 1 de 2 · Total de obras: 23")).toBeVisible();
  expect(screen.getAllByRole("rowheader")).toHaveLength(20);
  expect(screen.queryByRole("link", { name: "Anterior" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("link", { name: "Siguiente" }));
  expect(await screen.findByText("Página 2 de 2 · Total de obras: 23")).toBeVisible();
  expect(screen.getAllByRole("rowheader")).toHaveLength(3);
  expect(screen.queryByRole("link", { name: "Siguiente" })).not.toBeInTheDocument();
  expect(router.state.location.search).toBe("?q=PAG&page=2");
  expect(lastQuery(fetcher)).toEqual({ q: "PAG", limit: "20", offset: "20" });
  await userEvent.click(screen.getByRole("link", { name: "Anterior" }));
  expect(await screen.findByText("Página 1 de 2 · Total de obras: 23")).toBeVisible();
  await act(() => router.navigate("/jobs?q=PAG&page=3"));
  expect(await screen.findByText("Página 3 de 2 · Total de obras: 23")).toBeVisible();
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(lastQuery(fetcher)).toMatchObject({ offset: "40" });
  await userEvent.click(screen.getByRole("link", { name: "Ir a la última página con obras" }));
  expect(await screen.findByText("Página 2 de 2 · Total de obras: 23")).toBeVisible();
});

it.each([
  ["/jobs?page=2", "No hay obras para mostrar."],
  ["/jobs?status=en_proceso", "No hay obras que coincidan con los filtros."],
])("shows the correct zero-total message for %s", async (path, message) => {
  const seed: JobMockSeed = { ...createV1Seed(), jobs: [] };
  mockFetch("management", seed);
  open(path);
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.queryByRole("navigation", { name: "Páginas de obras" })).not.toBeInTheDocument();
});

it("shows timeout feedback when the initial register GET reaches its 15-second deadline", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const fetcher = mockFetch().mockReturnValueOnce(deferred().promise);
  const spies = adapter.instances.map(instance => vi.spyOn(instance, "listJobs"));
  open("/jobs");
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(lastQuery(fetcher)).toEqual({ limit: "20", offset: "0" });
  const listJobs = spies.find(spy => spy.mock.calls.length)!;
  const rejection = expect(listJobs.mock.results[0].value).rejects.toMatchObject({ code: "TIMEOUT" });
  await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await rejection;
  expect(screen.getByRole("alert")).toHaveTextContent(timeout);
});

it("announces slowness at 4 seconds, times out a stalled body at 15 seconds, and retries the same GET", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const cancel = vi.fn();
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(new ReadableStream({ cancel })))
    .mockResolvedValueOnce(empty(20));
  vi.stubGlobal("fetch", fetcher);
  open("/jobs?status=en_proceso&q=Demo&page=2");
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(fetcher).toHaveBeenCalledOnce();
  await act(async () => { await vi.advanceTimersByTimeAsync(3999); });
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  await act(async () => { await vi.advanceTimersByTimeAsync(10999); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("alert")).toHaveTextContent(timeout);
  expect(cancel).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("No hay obras que coincidan con los filtros.")).toBeVisible();
  expect(String(fetcher.mock.calls[1][0])).toBe(String(fetcher.mock.calls[0][0]));
  expect(fetcher).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(screen.queryByText(slow)).not.toBeInTheDocument();
});

it.each([
  [() => problem(400, "BAD_REQUEST"), "La solicitud no tiene un formato válido."],
  [() => problem(403, "FORBIDDEN"), "Tu perfil no tiene permiso para realizar esta acción."],
  [() => problem(500, "INTERNAL_ERROR"), serverError],
  [() => new Response("Bad upstream", { status: 500 }), serverError],
  [() => problem(502, "UPSTREAM"), serverError],
  [() => problem(503, "UPSTREAM"), serverError],
  [() => problem(504, "UPSTREAM"), connection],
  [() => Promise.reject(new TypeError("network failed")), connection],
  [() => new Response("{broken"), "La respuesta de Omega no tiene el formato esperado."],
])("shows safe retryable feedback for a failed GET (%#)", async (response, message) => {
  const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(async () => response()).mockResolvedValueOnce(empty());
  vi.stubGlobal("fetch", fetcher);
  open("/jobs");
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(message);
  expect(alert).not.toHaveTextContent(timeout);
  expect(screen.queryByText("Private server message")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Quitar filtros de asignación" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("No hay obras para mostrar.")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(String(fetcher.mock.calls[1][0])).toBe(String(fetcher.mock.calls[0][0]));
});

it("shows the server validation error and focuses the corresponding control after Apply", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(empty()).mockResolvedValueOnce(Response.json({
    code: "VALIDATION_FAILED", details: [{ field: "query.to", code: "OUT_OF_RANGE" }],
  }, { status: 400 }));
  vi.stubGlobal("fetch", fetcher);
  open("/jobs");
  await screen.findByText("No hay obras para mostrar.");
  fill("Hasta", "2026-12-07");
  apply();
  expect(await screen.findByRole("alert")).toHaveTextContent(invalid);
  expect(field("Hasta")).toHaveAccessibleDescription(/La fecha final debe ser igual o posterior a la inicial./);
  expect(field("Hasta")).toHaveFocus();
});

it("keeps keyboard focus on Apply when there is no change to submit", async () => {
  const fetcher = mockFetch();
  const { router } = open("/jobs?q=Demo");
  await screen.findByRole("grid");
  const submit = screen.getByRole("button", { name: "Aplicar filtros" });
  submit.focus();
  await userEvent.keyboard("{Enter}");
  expect(fetcher).toHaveBeenCalledOnce();
  expect(router.state.location.search).toBe("?q=Demo");
  expect(submit).toHaveFocus();
  fill(searchLabel, "x".repeat(101));
  apply();
  expect(screen.getByRole("alert")).toBeVisible();
  fill(searchLabel, "Demo");
  submit.focus();
  await userEvent.keyboard("{Enter}");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(submit).toHaveFocus();
});

it("keeps keyboard focus on the results region during and after retry", async () => {
  const pending = deferred();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(problem(500, "INTERNAL_ERROR"))
    .mockReturnValueOnce(pending.promise);
  vi.stubGlobal("fetch", fetcher);
  open("/jobs");
  (await screen.findByRole("button", { name: "Reintentar" })).focus();
  await userEvent.keyboard("{Enter}");
  const region = screen.getByRole("region", { name: "Resultados de obras" });
  expect(within(region).getByRole("status")).toHaveTextContent(loading);
  expect(region).toHaveFocus();
  await act(async () => { pending.resolve(empty()); });
  expect(within(region).getByRole("status")).toHaveTextContent("No hay obras para mostrar.");
  expect(region).toHaveFocus();
});

it.each(["FORBIDDEN", "REQUEST_ORIGIN_REJECTED"])("only offers explicit assignment removal for a filter-related 403 (%s)", async code => {
  const fetcher = mockFetch();
  fetcher.mockResolvedValueOnce(problem(403, code));
  open("/jobs?supervisorId=1913&technicianId=1721&q=Demo");
  await screen.findByRole("alert");
  const remove = screen.queryByRole("link", { name: "Quitar filtros de asignación" });
  expect(fetcher).toHaveBeenCalledOnce();
  if (code === "FORBIDDEN") {
    await userEvent.click(remove!);
    await screen.findByRole("grid");
    expect(lastQuery(fetcher)).toEqual({ q: "Demo", limit: "20", offset: "0" });
  } else {
    expect(remove).not.toBeInTheDocument();
  }
});

it("uses the existing session boundary on a live 401", async () => {
  const fetcher = mockFetch();
  fetcher.mockResolvedValueOnce(Response.json(sessionFor("management"))).mockResolvedValueOnce(problem(401, "SESSION_REQUIRED"));
  const { router } = open("/jobs", "management", true);
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.getByText(/Tu sesión terminó/)).toBeVisible();
  expect(screen.queryByRole("form", { name: "Filtros de obras" })).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/");
});

function sessionNotifications() {
  let receive!: (data: string) => void;
  vi.stubGlobal("BroadcastChannel", class {
    onmessage!: (event: MessageEvent) => void;
    constructor(name: string) {
      expect(name).toBe("omega.session");
      receive = data => this.onmessage(new MessageEvent("message", { data }));
    }
    close() {}
  });
  return (data: string) => receive(data);
}

it.each(["replacement", "same", "rejected", "unavailable"] as const)(
  "ignores a stale jobs 401 while verifying a cross-tab login (%s)", async outcome => {
  const notify = sessionNotifications();
  const session = sessionFor("management");
  const old = deferred();
  const verification = deferred();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session)).mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(verification.promise).mockResolvedValue(empty());
  vi.stubGlobal("fetch", fetcher);
  const { router } = open("/jobs?status=en_proceso", "management", true);
  await screen.findByText(loading);
  const oldSignal = fetcher.mock.calls[1][1]?.signal;
  expect(oldSignal?.aborted).toBe(false);

  const dispatch = vi.spyOn(window, "dispatchEvent");
  await act(async () => {
    notify("login");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(new URL(String(fetcher.mock.calls[2][0])).pathname).toBe("/api/auth/session");
    expect(oldSignal?.aborted).toBe(true);
    old.resolve(problem(401, "SESSION_REQUIRED"));
    await old.promise;
  });
  expect(screen.getByRole("status")).toHaveTextContent(/^Verificando tu sesión…$/);
  expect(fetcher.mock.calls[2][1]?.signal?.aborted).toBe(false);
  expect(dispatch.mock.calls.some(([event]) => event.type === "omega:session-required")).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(router.state.location.pathname).toBe("/jobs");

  await act(async () => {
    if (outcome === "rejected") verification.resolve(problem(401, "SESSION_REQUIRED"));
    else if (outcome === "unavailable") verification.resolve(problem(503, "UPSTREAM"));
    else verification.resolve(Response.json(outcome === "same" ? session : sessionFor("reader")));
  });
  if (outcome === "rejected") {
    expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
    expect(fetcher).toHaveBeenCalledTimes(3);
  } else if (outcome === "unavailable") {
    expect(await screen.findByRole("heading", { name: "Sesión sin verificar" })).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("form", { name: "Filtros de obras" })).not.toBeInTheDocument();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByText("Cerraste sesión.")).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(new URL(String(fetcher.mock.calls[3][0])).pathname).toBe("/api/auth/logout");
  } else {
    expect(await screen.findByText("No hay obras que coincidan con los filtros.")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument();
    expect(router.state.location.search).toBe("?status=en_proceso");
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls[3][0]).toEqual(fetcher.mock.calls[1][0]);
    expect(screen.queryByLabelText("ID de supervisor") !== null).toBe(outcome === "same");
  }
});

it("keeps a jobs read running during a non-suspending session refresh", async () => {
  const notify = sessionNotifications();
  const session = sessionFor("management");
  const read = deferred();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session)).mockReturnValueOnce(read.promise)
    .mockResolvedValueOnce(Response.json(session));
  vi.stubGlobal("fetch", fetcher);
  open("/jobs", "management", true);
  await screen.findByText(loading);
  await act(async () => { notify("changed"); });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(false);
  await act(async () => { read.resolve(empty()); });
  expect(screen.getByText("No hay obras para mostrar.")).toBeVisible();
});

it.each(["tab", "filter"] as const)("aborts the old GET before React commits a %s change, so a stale 401 cannot end the session", async action => {
  const root = deferred();
  const old = deferred();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValueOnce(root.promise);
  const fetcher = mockFetch();
  fetcher.mockResolvedValueOnce(Response.json(sessionFor("management"))).mockReturnValueOnce(old.promise);
  const { router, navigationCommitted } = open("/jobs?status=en_proceso", "management", true, rootLoader);
  const tab = await screen.findByRole("link", { name: "Finalizadas" });
  const submit = screen.getByRole("button", { name: "Aplicar filtros" });
  if (action === "filter") fill(searchLabel, "Demo");
  expect(fetcher).toHaveBeenCalledTimes(2);
  const signal = fetcher.mock.calls[1][1]!.signal;
  const required = vi.fn();
  window.addEventListener("omega:session-required", required);
  try {
    await act(async () => {
      // Keep React from committing the pending screen while the obsolete response arrives.
      (action === "tab" ? tab : submit).click();
      expect(router.state.navigation.state).toBe("loading");
      expect(signal?.aborted).toBe(true);
      await new Promise<void>(resolve => setTimeout(() => {
        old.resolve(problem(401, "SESSION_REQUIRED"));
        resolve();
      }, 0));
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      expect(navigationCommitted).not.toHaveBeenCalledWith("loading");
      expect(required).not.toHaveBeenCalled();
    });
    await act(async () => { root.resolve(Response.json(null)); });
    await screen.findByRole("grid");
    expect(router.state.location.pathname).toBe("/jobs");
    expect(screen.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument();
  } finally {
    window.removeEventListener("omega:session-required", required);
  }
});

it.each(["tab", "trailing slash", "active page two", "filter", "back"] as const)(
  "bypasses held root and route loaders and enforces both GET deadlines on %s", async action => {
  const root = deferred();
  const route = deferred();
  const stalled = deferred();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValue(root.promise);
  const routeLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValue(route.promise);
  const fetcher = mockFetch();
  const path = action === "trailing slash" ? "/jobs/" : "/jobs";
  const suffix = action === "active page two" ? "&page=2" : "";
  const { router } = open(`${path}?status=en_proceso${suffix}`, "management", false, rootLoader, shouldRevalidateRoot, routeLoader);
  await screen.findByText(action === "active page two" ? /Página 2 de 1/ : /Página 1 de 1/);
  if (action === "back") {
    await act(() => router.navigate("/jobs?status=finalizada"));
    await screen.findByRole("rowheader", { name: "OBR-003" });
  }
  expect(rootLoader).toHaveBeenCalledOnce();
  expect(routeLoader).toHaveBeenCalledOnce();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  act(() => { void router.revalidate(); });
  expect(rootLoader).toHaveBeenCalledTimes(2);
  expect(routeLoader).toHaveBeenCalledTimes(2);
  const rootSignal = rootLoader.mock.lastCall![0].request.signal;
  const routeSignal = routeLoader.mock.lastCall![0].request.signal;
  expect(rootSignal.aborted).toBe(false);
  expect(routeSignal.aborted).toBe(false);
  fetcher.mockReturnValueOnce(stalled.promise).mockResolvedValueOnce(empty());

  if (action === "back") await act(() => router.navigate(-1));
  else if (action !== "filter") fireEvent.click(screen.getByRole("link", {
    name: action === "active page two" ? "En proceso" : "Finalizadas",
  }));
  else {
    fill(searchLabel, "Demo");
    apply();
  }
  expect(rootSignal.aborted).toBe(true);
  expect(routeSignal.aborted).toBe(true);
  expect(router.state.location.search).toBe({
    back: "?status=en_proceso", tab: "?status=finalizada", "trailing slash": "?status=finalizada",
    "active page two": "?status=en_proceso", filter: "?status=en_proceso&q=Demo",
  }[action]);
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  const timedOut = fetcher.mock.lastCall!;
  await act(async () => { await vi.advanceTimersByTimeAsync(3_999); });
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_999); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("alert")).toHaveTextContent(timeout);
  expect(timedOut[1]?.signal?.aborted).toBe(true);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reintentar" })); });
  expect(screen.getByText("No hay obras que coincidan con los filtros.")).toBeVisible();
  expect(fetcher.mock.lastCall![0]).toEqual(timedOut[0]);
  expect(rootLoader).toHaveBeenCalledTimes(2);
  expect(routeLoader).toHaveBeenCalledTimes(2);
});

it.each(["", "&page=1"])("keeps the original GET and both deadlines when activating the current tab on page one (%s)", async page => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const held = deferred();
  const stalled = deferred();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValue(held.promise);
  const routeLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValue(held.promise);
  const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(stalled.promise).mockResolvedValueOnce(empty());
  vi.stubGlobal("fetch", fetcher);
  const { router } = open(`/jobs?status=en_proceso${page}`, "management", false, rootLoader, shouldRevalidateRoot, routeLoader);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const tab = screen.getByRole("link", { name: "En proceso" });
  tab.focus();
  act(() => { void router.revalidate(); });
  expect(router.state.revalidation).toBe("loading");
  await act(async () => { await vi.advanceTimersByTimeAsync(3_999); });
  fireEvent.click(tab);
  expect(tab).toHaveFocus();
  expect(router.state.location.search).toBe(`?status=en_proceso${page}`);
  expect(router.state.navigation.state).toBe("idle");
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_999); });
  expect(screen.queryByRole("button", { name: "Reintentar" })).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("alert")).toHaveTextContent(timeout);
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reintentar" })); });
  expect(screen.getByText("No hay obras que coincidan con los filtros.")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toEqual(fetcher.mock.calls[0][0]);
  expect(rootLoader).toHaveBeenCalledTimes(2);
  expect(routeLoader).toHaveBeenCalledTimes(2);
  expect(router.state.revalidation).toBe("loading");
  await act(async () => { held.resolve(Response.json(null)); });
});

const sidebarLink = (name: string) => within(screen.getByRole("navigation", { name: /^Navegación de / }))
  .getByRole("link", { name });

const registerMenuCases = ([
  ["management", "Obras"], ["finance", "Obras"], ["supervisor", "Obras"],
  ["technician", "Mis obras"], ["reader", "Registro de obras"],
] as const).flatMap(([role, label]) => ["/jobs", "/jobs/"].flatMap(path =>
  ["", "#contenido"].map(hash => ({ role, label, path: `${path}?status=en_proceso${hash}` })),
));

it.each(registerMenuCases)("preserves $role GET and deadlines when re-selecting the sidebar from $path", async ({ role, label, path }) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const held = deferred<null>();
  const stalled = deferred();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValue(held.promise);
  const routeLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValue(held.promise);
  const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(stalled.promise).mockResolvedValueOnce(empty());
  vi.stubGlobal("fetch", fetcher);
  const { router } = open(path, role, false, rootLoader, shouldRevalidateRoot, routeLoader);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const link = sidebarLink(label);
  expect(link).toHaveAttribute("href", "/jobs?status=en_proceso");
  expect(fetcher).toHaveBeenCalledOnce();
  const signal = fetcher.mock.calls[0][1]?.signal;
  act(() => { void router.revalidate(); });
  expect(router.state.revalidation).toBe("loading");
  expect(rootLoader).toHaveBeenCalledTimes(2);
  expect(routeLoader).toHaveBeenCalledTimes(2);
  const loaderSignals = [rootLoader, routeLoader].map(mock => mock.mock.lastCall![0].request.signal);
  const location = router.state.location;

  await act(async () => { await vi.advanceTimersByTimeAsync(3_999); });
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  fireEvent.click(link);
  expect(router.state.navigation.state).toBe("idle");
  expect(router.state.location).toBe(location);
  expect(signal?.aborted).toBe(false);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(loaderSignals.map(signal => signal.aborted)).toEqual([false, false]);

  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_999); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  expect(signal?.aborted).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("alert")).toHaveTextContent(timeout);
  expect(signal?.aborted).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reintentar" })); });
  expect(screen.getByText("No hay obras que coincidan con los filtros.")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toEqual(fetcher.mock.calls[0][0]);
  expect(router.state.revalidation).toBe("loading");
  expect(rootLoader).toHaveBeenCalledTimes(2);
  expect(routeLoader).toHaveBeenCalledTimes(2);
  await act(async () => { held.resolve(null); });
  expect(router.state.revalidation).toBe("idle");
  expect(screen.getByText("No hay obras que coincidan con los filtros.")).toBeVisible();
});

it("lets Obras supersede a pending Resumen navigation and restore the register deadlines", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const summary = deferred<null>();
  const original = deferred();
  const resumed = deferred();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValue(null)
    .mockResolvedValueOnce(null).mockReturnValueOnce(summary.promise);
  const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(original.promise)
    .mockReturnValueOnce(resumed.promise).mockResolvedValueOnce(empty());
  vi.stubGlobal("fetch", fetcher);
  const { router } = open("/jobs?status=en_proceso", "management", false, rootLoader, shouldRevalidateRoot);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(fetcher).toHaveBeenCalledOnce();

  fireEvent.click(sidebarLink("Resumen"));
  expect(router.state.navigation).toMatchObject({ state: "loading", location: { pathname: "/panel/summary" } });
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(rootLoader).toHaveBeenCalledTimes(2);
  const summarySignal = rootLoader.mock.lastCall![0].request.signal;
  expect(summarySignal.aborted).toBe(false);

  await act(async () => { fireEvent.click(sidebarLink("Obras")); });
  expect(summarySignal.aborted).toBe(true);
  expect(router.state.navigation.state).toBe("idle");
  expect(router.state.location).toMatchObject({ pathname: "/jobs", search: "?status=en_proceso" });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toEqual(fetcher.mock.calls[0][0]);
  expect(screen.getByRole("status")).toHaveTextContent(loading);

  await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
  expect(screen.getByRole("alert")).toHaveTextContent(timeout);
  expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reintentar" })); });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[2][0]).toEqual(fetcher.mock.calls[0][0]);

  await act(async () => { summary.resolve(null); });
  expect(router.state.location).toMatchObject({ pathname: "/jobs", search: "?status=en_proceso" });
  expect(screen.getByText("No hay obras que coincidan con los filtros.")).toBeVisible();
});

it("returns to Obras after the Resumen loader settles but before the sidebar re-renders", async () => {
  const held = deferred<null>();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValue(null)
    .mockResolvedValueOnce(null).mockReturnValueOnce(held.promise);
  mockFetch();
  const { router } = open("/jobs?status=en_proceso", "management", false, rootLoader, shouldRevalidateRoot);
  await screen.findByRole("grid");
  fireEvent.click(sidebarLink("Resumen"));
  expect(router.state.navigation).toMatchObject({ state: "loading", location: { pathname: "/panel/summary" } });

  await act(async () => {
    const settled = new Promise<void>(resolve => {
      const unsubscribe = router.subscribe(({ location, navigation }) => {
        if (location.pathname === "/panel/summary" && navigation.state === "idle") {
          unsubscribe();
          resolve();
        }
      });
    });
    held.resolve(null);
    await settled;
    const obras = sidebarLink("Obras");
    expect(obras).toHaveAttribute("aria-current", "page");
    obras.click();
  });

  expect(router.state.location).toMatchObject({ pathname: "/jobs", search: "?status=en_proceso" });
  expect(await screen.findByRole("grid", { name: "Registro de obras" })).toBeVisible();
});

it.each(["/jobs?status=finalizada", "/jobs?status=finalizada#contenido",
  "/jobs/?status=en_proceso&page=2#contenido", "/jobs#contenido", "/panel/summary"])("navigates normally via the Obras sidebar link from %s", async path => {
  const fetcher = mockFetch();
  const { router } = open(path, "management", false, undefined, shouldRevalidateRoot);
  const link = await screen.findByRole("link", { name: "Obras" });
  link.focus();
  await userEvent.keyboard("{Enter}");
  await screen.findByRole("rowheader", { name: "OBR-001" });
  expect(router.state.location).toMatchObject({ pathname: "/jobs", search: "?status=en_proceso" });
  expect(lastQuery(fetcher)).toEqual({ status: "en_proceso", limit: "20", offset: "0" });
  await userEvent.click(sidebarLink("Resumen"));
  expect(router.state.location.pathname).toBe("/panel/summary");
  expect(screen.getByRole("heading", { name: "Resumen" })).toBeVisible();
});

it.each(registerMenuCases.filter(({ role }) => role === "management"))(
  "keeps focus and the current read when the sidebar is activated with Enter from $path", async ({ path }) => {
  const fetcher = mockFetch();
  const { router } = open(path);
  await screen.findByRole("grid");
  const link = sidebarLink("Obras");
  const location = router.state.location;
  link.focus();
  await userEvent.keyboard("{Enter}");
  expect(link).toHaveFocus();
  expect(router.state.location).toBe(location);
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each([{ metaKey: true }, { altKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }])(
  "leaves sidebar clicks with %j to the browser", async modifiers => {
    const fetcher = mockFetch();
    const { router } = open("/jobs/?status=en_proceso#contenido");
    await screen.findByRole("grid");
    const link = sidebarLink("Obras");
    const location = router.state.location;
    const nativeClick = vi.fn((event: MouseEvent) => {
      const wasPrevented = event.defaultPrevented;
      // Avoid jsdom trying to perform browser navigation after observing the event.
      event.preventDefault();
      return wasPrevented;
    });
    document.addEventListener("click", nativeClick, { once: true });
    fireEvent.click(link, modifiers);
    expect(nativeClick).toHaveReturnedWith(false);
    expect(router.state.location).toBe(location);
    expect(router.state.navigation.state).toBe("idle");
    expect(fetcher).toHaveBeenCalledOnce();
  },
);

it.each(["/jobs", "/jobs/"])("preserves the real session and handles a current 401 after reselection from %s with a fragment", async path => {
  const pending = deferred();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(sessionFor("management")))
    .mockReturnValueOnce(pending.promise);
  vi.stubGlobal("fetch", fetcher);
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValue(null);
  const { router } = open(`${path}?status=en_proceso#contenido`, "management", true, rootLoader, shouldRevalidateRoot);
  const link = await screen.findByRole("link", { name: "Obras" });
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  const location = router.state.location;
  await userEvent.click(link);
  expect(router.state.location).toBe(location);
  expect(router.state.navigation.state).toBe("idle");
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(false);
  expect(rootLoader).toHaveBeenCalledOnce();
  await act(async () => { pending.resolve(problem(401, "SESSION_REQUIRED")); });
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.getByText("Tu sesión terminó. Inicia sesión de nuevo para continuar.")).toBeVisible();
  expect(router.state.location.pathname).toBe("/");
});

it.each(["loaded", "in flight"] as const)("replaces %s results while the root loader is pending", async state => {
  const root = deferred();
  const old = deferred();
  const rootLoader = vi.fn<() => Promise<Response | null>>().mockResolvedValueOnce(null).mockReturnValueOnce(root.promise);
  const fetcher = mockFetch();
  if (state === "in flight") fetcher.mockReturnValueOnce(old.promise);
  const { router } = open("/jobs?status=en_proceso", "management", false, rootLoader);
  const completed = await screen.findByRole("link", { name: "Finalizadas" });
  if (state === "loaded") await screen.findByRole("grid");
  else expect(fetcher).toHaveBeenCalledOnce();
  const dispatch = vi.spyOn(window, "dispatchEvent");
  completed.focus();
  await userEvent.keyboard("{Enter}");

  expect(rootLoader).toHaveBeenCalledTimes(2);
  expect(router.state.navigation.state).toBe("loading");
  expect(router.state.location.search).toBe("?status=en_proceso");
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  expect(fetcher).toHaveBeenCalledOnce();
  if (state === "in flight") {
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => { old.resolve(problem(401, "SESSION_REQUIRED")); });
    expect(dispatch.mock.calls.some(([event]) => event.type === "omega:session-required")).toBe(false);
    expect(router.state.navigation.state).toBe("loading");
    expect(screen.getByRole("status")).toHaveTextContent(loading);
  }

  await act(async () => { root.resolve(Response.json(null)); });
  expect(await screen.findByRole("rowheader", { name: "OBR-003" })).toBeVisible();
  expect(lastQuery(fetcher)).toEqual({ status: "finalizada", limit: "20", offset: "0" });
});

it("hides populated results immediately and aborts reads on page, filter, detail, and unmount", async () => {
  const old = deferred();
  const next = deferred();
  const fetcher = mockFetch();
  const { router, unmount } = open("/jobs");
  await screen.findByRole("grid");
  fetcher.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  await act(() => router.navigate("/jobs?page=2"));
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  await act(() => router.navigate("/jobs?status=en_proceso"));
  expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true);
  const detail = deferred();
  fetcher.mockReturnValueOnce(detail.promise);
  await act(() => router.navigate("/jobs/2"));
  expect(fetcher.mock.calls[2][1]?.signal?.aborted).toBe(true);
  expect(screen.getByRole("heading", { name: "Obra", level: 1 })).toBeVisible();
  expect(screen.queryByText(loading)).not.toBeInTheDocument();
  const last = deferred();
  fetcher.mockReturnValueOnce(last.promise);
  await act(() => router.navigate("/jobs"));
  unmount();
  expect(fetcher.mock.calls[3][1]?.signal?.aborted).toBe(true);
  expect(fetcher.mock.calls[4][1]?.signal?.aborted).toBe(true);
  await act(async () => { old.resolve(empty(20)); next.resolve(empty()); detail.resolve(empty()); last.resolve(empty()); });
});

it.each([200, 401])("ignores a stale %s response after the account or role changes", async status => {
  const pending = deferred();
  const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(empty());
  vi.stubGlobal("fetch", fetcher);
  const { changeSession } = open("/jobs");
  await screen.findByText(loading);
  const required = vi.spyOn(window, "dispatchEvent");
  changeSession(sessionFor("reader"));
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(await screen.findByText("No hay obras para mostrar.")).toBeVisible();
  await act(async () => { pending.resolve(status === 401 ? problem(401, "SESSION_REQUIRED") : empty()); });
  expect(required.mock.calls.some(([event]) => event.type === "omega:session-required")).toBe(false);
  expect(screen.getByRole("heading", { name: "Registro de obras" })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
});

it("does not publish a successful result from an adapter that resolves after cancellation", async () => {
  const fetcher = mockFetch("reader");
  let release!: (data: JobPage<JobSummary>) => void;
  const stale = new Promise<JobPage<JobSummary>>(resolve => { release = resolve; });
  const spies = adapter.instances.map(instance => vi.spyOn(instance, "listJobs").mockReturnValueOnce(stale));
  const { changeSession } = open("/jobs");
  await screen.findByText(loading);
  changeSession(sessionFor("reader"));
  const listJobs = spies.find(spy => spy.mock.calls.length)!;
  expect(listJobs.mock.calls[0][2].aborted).toBe(true);
  await screen.findByRole("grid");
  await act(async () => { release({ items: [], limit: 20, offset: 0, total: 0 }); });
  expect(screen.getByRole("rowheader", { name: "OBR-001" })).toBeVisible();
  expect(screen.queryByText("No hay obras para mostrar.")).not.toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledOnce();
});

it("focuses the invalid date segment on iOS without issuing a query", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
  const fetcher = mockFetch();
  open("/jobs?from=2026-02-30");
  await screen.findByRole("alert");
  apply();
  const segment = document.querySelector('[data-date-name="from"] [data-type="day"]');
  expect(segment).toHaveAttribute("role", "textbox");
  expect(segment).toHaveFocus();
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  ["technician", "/panel/sheets", "Hojas de servicio"],
  ["technician", "/panel/service", "Registrar servicio"],
  ["supervisor", "/panel/sheets", "Hojas de servicio"],
] as const)("opens the selected job sheets from %s's %s", async (role, path, heading) => {
  const fetcher = mockFetch(role);
  const fetchJob = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input, init) => new URL(String(input)).pathname.endsWith("/service-sheets")
    ? Promise.resolve(empty())
    : fetchJob(input, init));
  const { router } = open(path, role);
  expect(screen.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  const jobs = await screen.findByRole("list", { name: "Obras con acceso a hojas de servicio" });
  expect(within(jobs).queryByRole("link", { name: /OBR-002/ })).not.toBeInTheDocument();
  const job = within(jobs).getByRole("link", { name: /OBR-001/ });
  const sheetPath = `/jobs/${jobIds["OBR-001"]}/sheets`;
  expect(job).toHaveAttribute("href", sheetPath);

  await userEvent.click(job);

  expect(router.state.location.pathname).toBe(sheetPath);
  expect(await screen.findByRole("heading", { level: 1, name: "Hojas de servicio" })).toBeVisible();
  expect(await screen.findByText("Sin hojas en esta página")).toBeVisible();
  const create = screen.queryByRole("button", { name: "Crear borrador" });
  if (role === "technician") expect(create).toBeEnabled();
  else expect(create).not.toBeInTheDocument();
  expect(fetcher.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
});

it("keeps filters in the technician sheet selector", async () => {
  const fetcher = mockFetch("technician");
  const { router } = open("/panel/sheets", "technician");
  await screen.findByRole("list", { name: "Obras con acceso a hojas de servicio" });

  await userEvent.click(screen.getByRole("link", { name: "Finalizadas" }));

  expect(router.state.location).toMatchObject({ pathname: "/panel/sheets", search: "?status=finalizada" });
  await waitFor(() => expect(lastQuery(fetcher)).toMatchObject({ status: "finalizada" }));
  expect(screen.getByRole("link", { name: "Limpiar filtros" })).toHaveAttribute("href", "/panel/sheets");
});

it("keeps service registration unavailable to supervisors", () => {
  const fetcher = mockFetch("supervisor");
  open("/panel/service", "supervisor");
  expect(screen.getByRole("heading", { level: 1, name: "Acceso restringido" })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});
