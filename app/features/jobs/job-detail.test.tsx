import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, Outlet, RouterProvider, type LoaderFunction, type To } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import JobRoute, { loader, shouldRevalidate } from "./job-route";
import { accountIds, clientIds, createV1Seed, jobIds, type AccountRole } from "./testing/job.fixtures";
import { createJobsMockFetch, createJobsMockHandler } from "./testing/job-mock";
import { createJobMockStore } from "./testing/job-store";

const profiles = {
  management: "gerencia.demo", finance: "finanzas.demo", supervisor: "supervisor.demo",
  technician: "tecnico.demo", reader: "consulta.demo", warehouse: "bodega.demo",
} as const;
const loading = "Cargando la obra…";
const unavailable = "La obra no está disponible.";
const slow = "Omega está tardando en responder…";
const timeout = "Omega tardó demasiado en responder. Vuelve a intentarlo.";
const connection = "No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo.";
const server = "No pudimos completar la solicitud. Inténtalo más tarde.";
const denied = "Tu perfil no tiene permiso para realizar esta acción.";
const badRequest = "La solicitud no tiene un formato válido.";
const expired = "Tu sesión terminó. Inicia sesión de nuevo para continuar.";
const jobPath = `/jobs/${jobIds["OBR-001"]}`;
const otherPath = `/jobs/${jobIds["OBR-002"]}`;
const closedPath = `/jobs/${jobIds["OBR-003"]}`;
const jobName = "Mantención de cámara de frío N.° 1 (demo)";

function session(role: AccountRole, id: number = accountIds[profiles[role]]): SessionView {
  return {
    user: { role, id, displayName: "Persona de prueba" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    expiresAt: new Date(Date.now() + 28_800_000).toISOString(),
  };
}

function mockJobs(role: AccountRole = "management", seed = createV1Seed(), id = accountIds[profiles[role]]) {
  const fetcher = vi.fn(createJobsMockFetch(createJobsMockHandler({
    store: createJobMockStore(seed), allowedOrigin: window.location.origin,
    resolveActor: () => ({ role, accountId: id }),
  })));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function open(path: To = jobPath, role: AccountRole = "management", boundary = false, rootLoader?: LoaderFunction) {
  let change!: (next: SessionView) => void;
  function SessionOutlet() {
    const [context, setContext] = useState(() => session(role));
    change = setContext;
    return <Outlet context={context} />;
  }
  const router = createMemoryRouter([{
    path: "/", Component: boundary ? SessionBoundary : SessionOutlet, loader: rootLoader, shouldRevalidate: () => true, HydrateFallback: () => null,
    children: [
      { path: "jobs/:jobId?/:action?", Component: JobRoute, loader, shouldRevalidate },
      { index: true, element: <h1>Inicio</h1> },
    ],
  }], { initialEntries: [path] });
  return {
    ...render(<main id="contenido"><RouterProvider router={router} /></main>), router,
    change: (next: SessionView) => act(() => change(next)),
  };
}

function problem(status: number, code: string) {
  return Response.json({ code, message: "Private server message" }, { status });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { resolve, promise };
}

function detail() {
  return screen.getByRole("region", { name: "Detalle de la obra" });
}

function mockSessionChecks(fetcher: ReturnType<typeof mockJobs>, ...checks: Promise<Response>[]) {
  const mock = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input, init) => new URL(String(input)).pathname === "/api/auth/session"
    ? checks.shift()! : mock(input, init));
}

async function expectOutletHidden() {
  expect(await screen.findByText("Verificando tu sesión…")).toBeVisible();
  expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  // Browsers drop focus when its target is hidden. jsdom doesn't model that.
  (document.activeElement as HTMLElement).blur();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

it.each([
  ["management", true, "Obras"], ["finance", false, "Obras"], ["supervisor", true, "Obras"],
  ["technician", true, "Mis obras"], ["reader", false, "Registro de obras"],
] as const)("renders only the permitted detail for %s", async (role, operational, menu) => {
  const seed = createV1Seed();
  seed.jobs[0].description = "Descripción autorizada";
  seed.jobs[0].technicianIds.push(accountIds["tecnico.inactivo.demo"]);
  const fetcher = mockJobs(role, seed);
  open(jobPath, role);
  const heading = await screen.findByRole("heading", { name: "Obra", level: 1 });
  await waitFor(() => expect(heading).toHaveFocus());
  expect(await screen.findByRole("heading", { name: "Datos de la obra", level: 2 })).toBeVisible();

  const record = within(detail());
  for (const value of ["OBR-001", jobName, "Agrícola Los Aromos Demo SpA", "Camino Demo km 3, Chillán",
    "Descripción autorizada", "En proceso", "Sin presupuesto vinculado"]) {
    expect(record.getByText(value)).toBeVisible();
  }
  const budgetLink = record.queryByRole("link", { name: "Gestionar presupuesto" });
  if (role === "finance") expect(budgetLink).toHaveAttribute("href", `${jobPath}/budget`);
  else expect(budgetLink).toBeNull();
  expect(record.getByText("23-11-2026")).toHaveAttribute("datetime", "2026-11-23");
  expect(record.getByText("04-12-2026")).toHaveAttribute("datetime", "2026-12-04");
  expect(record.queryByText("Fecha de cierre")).not.toBeInTheDocument();
  const team = ["Equipo actual", "Supervisor", "Técnicos", "Supervisora Demo Uno", "Técnica de prueba", "Técnico Inactivo Demo", "(Cuenta inactiva)"];
  for (const label of team) {
    if (operational) expect(record.getByText(label)).toBeVisible();
    else expect(record.queryByText(label)).not.toBeInTheDocument();
  }
  expect(record.queryByText("tecnico.demo")).not.toBeInTheDocument();
  expect(record.queryByText(/closedBy|snapshot|version|createdAt/)).not.toBeInTheDocument();
  expect(screen.getByRole("link", { current: "page", name: menu })).toBeVisible();
  expect(screen.getByRole("link", { name: "Volver al registro" })).toHaveAttribute("href", "/jobs");
  expect(screen.queryByRole("button", { name: "Ver costos de la obra" }) !== null).toBe(role === "management");
  expect(fetcher).toHaveBeenCalledOnce();
  expect(String(fetcher.mock.lastCall![0])).toBe(window.location.origin + "/api" + jobPath);
  expect(fetcher.mock.lastCall![1]).toMatchObject({ method: "GET", cache: "no-store", credentials: "same-origin" });
});

it("shows the linked budget ID after a fresh Finance read", async () => {
  const fetcher = mockJobs("finance");
  const loadJob = fetcher.getMockImplementation()!;
  fetcher.mockImplementationOnce(async (input, init) => {
    const job = await (await loadJob(input, init)).json();
    return Response.json({ ...job, budgetId: 51 });
  });
  open(jobPath, "finance");
  expect(await screen.findByText("Presupuesto n.º 51 vinculado")).toBeVisible();
});

it("restricts direct budget navigation before fetching any job or budget", async () => {
  const fetcher = mockJobs("management");
  open(`${jobPath}/budget`, "management");
  expect(await screen.findByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});

it("denies warehouse without fetching a valid detail path", async () => {
  const fetcher = mockJobs("warehouse");
  open(jobPath, "warehouse");
  const heading = await screen.findByRole("heading", { name: "Acceso restringido" });
  await waitFor(() => expect(heading).toHaveFocus());
  expect(screen.getByText(new RegExp(denied.replace(".", "\\.")))).toBeVisible();
  expect(screen.queryByText(unavailable)).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Detalle de la obra" })).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
});

it("shows a retained inactive supervisor and no technicians or description when absent", async () => {
  const seed = createV1Seed();
  seed.jobs[0].technicianIds = [];
  seed.accounts.find(account => account.id === seed.jobs[0].supervisorId)!.isActive = false;
  mockJobs("management", seed);
  open();
  expect(await screen.findByText("Sin técnicos asignados")).toBeVisible();
  expect(screen.getByText("Sin descripción registrada")).toBeVisible();
  expect(screen.getByText("Supervisora Demo Uno").parentElement).toHaveTextContent("(Cuenta inactiva)");
  expect(screen.queryByRole("list", { name: "Técnicos" })).not.toBeInTheDocument();
});

it("renders the maximum current team in account order", async () => {
  const seed = createV1Seed();
  const technicians = Array.from({ length: 100 }, (_, i) => ({
    id: 3001 + i, displayName: `Técnico ${i + 1}`, username: `tecnico${3001 + i}.demo`,
    role: "technician" as const, isActive: true,
  }));
  seed.accounts.push(...technicians);
  seed.jobs[0].technicianIds = technicians.map(account => account.id).reverse();
  mockJobs("management", seed);
  open();
  const team = await screen.findByRole("region", { name: "Equipo actual" });
  expect(within(team).getAllByRole("listitem").map(item => item.textContent)).toEqual(technicians.map(account => account.displayName));
});

it.each([null, "2026-11-09T01:15:00.123456Z"])("renders closedAt %s independently of the planned end", async closedAt => {
  const seed = createV1Seed();
  seed.jobs[2].closedAt = closedAt;
  mockJobs("finance", seed);
  open(closedPath, "finance");
  expect(await screen.findByText("Fecha de cierre")).toBeVisible();
  expect(screen.getByText("Finalizada")).toBeVisible();
  expect(screen.getByText("06-11-2026")).toHaveAttribute("datetime", "2026-11-06");
  if (closedAt) {
    const time = detail().querySelector(`time[datetime="${closedAt}"]`);
    expect(time).toBeVisible();
    expect(time).toHaveTextContent(/08[-/]11[-/]26.*22:15/);
    expect(screen.queryByText("Sin fecha de cierre registrada")).not.toBeInTheDocument();
  } else expect(screen.getByText("Sin fecha de cierre registrada")).toBeVisible();
});

it.each(["supervisor", "technician"] as const)("makes out-of-scope and nonexistent records indistinguishable for %s", async role => {
  const fetcher = mockJobs(role);
  const { router } = open(jobPath, role);
  expect(await screen.findByText(jobName)).toBeVisible();
  await act(() => router.navigate(otherPath));
  const outOfScope = await screen.findByRole("alert");
  expect(outOfScope).toHaveTextContent(unavailable);
  expect(detail()).toHaveFocus();
  expect(screen.queryByText(jobName)).not.toBeInTheDocument();
  expect(screen.queryByText("Instalación de equipo de frío (demo)")).not.toBeInTheDocument();
  await act(() => router.navigate("/jobs/2147483647"));
  expect(await screen.findByRole("alert")).toHaveTextContent(outOfScope.textContent!);
  expect(screen.queryByRole("button", { name: "Reintentar" })).not.toBeInTheDocument();
  expect(String(fetcher.mock.lastCall![0])).toMatch(/\/api\/jobs\/2147483647$/);
});

it.each([1, 2147483647])("accepts boundary ID %s", async id => {
  const seed = createV1Seed();
  seed.jobs[0].id = id;
  mockJobs("management", seed);
  open(`/jobs/${id}?q=not-sent`);
  expect(await screen.findByText(jobName)).toBeVisible();
  expect(String(vi.mocked(fetch).mock.lastCall![0])).toBe(`${window.location.origin}/api/jobs/${id}`);
});

it.each([
  [400, "BAD_REQUEST", badRequest, false], [400, "VALIDATION_FAILED", badRequest, false],
  [401, "SESSION_REQUIRED", expired, false], [403, "FORBIDDEN", denied, false],
  [403, "REQUEST_ORIGIN_REJECTED", "No pudimos verificar el origen de la solicitud.", false],
  [404, "UNKNOWN", unavailable, false], [500, "INTERNAL_ERROR", server, true], [500, "UNKNOWN", server, true],
  [502, "UNKNOWN", server, true], [503, "UNKNOWN", server, true], [504, "UNKNOWN", connection, true],
] as const)("handles HTTP %s %s safely", async (status, code, message, retry) => {
  mockJobs().mockResolvedValueOnce(problem(status, code));
  open();
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(message);
  expect(alert).not.toHaveTextContent("Private server message");
  expect(detail()).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Reintentar" }) !== null).toBe(retry);
  expect(screen.queryByText(jobName)).not.toBeInTheDocument();
});

it("honors a live 401 through the existing session boundary", async () => {
  mockJobs().mockResolvedValueOnce(Response.json(session("management"))).mockResolvedValueOnce(problem(401, "SESSION_REQUIRED"));
  const { router } = open(jobPath, "management", true);
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(router.state.location.pathname).toBe("/");
  expect(screen.getByText(expired)).toBeVisible();
  expect(screen.queryByText(jobName)).not.toBeInTheDocument();
});

it.each(["offline", "invalid JSON", "wrong projection"] as const)("allows a keyboard retry after %s", async failure => {
  const fetcher = mockJobs();
  if (failure === "offline") fetcher.mockRejectedValueOnce(new TypeError("Offline"));
  else fetcher.mockResolvedValueOnce(failure === "invalid JSON" ? new Response("not JSON") : Response.json({ name: jobName }));
  open();
  expect(await screen.findByRole("alert")).toHaveTextContent(failure === "offline" ? connection : "La respuesta de Omega no tiene el formato esperado.");
  const button = screen.getByRole("button", { name: "Reintentar" });
  expect(button).toHaveClass("min-h-11");
  button.focus();
  await userEvent.keyboard("{Enter}");
  expect(await screen.findByText(jobName)).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(String(fetcher.mock.calls[1][0])).toBe(String(fetcher.mock.calls[0][0]));
});

it.each(["before", "after"] as const)("shows the detail network alert when the offline event is %s the GET rejection", async order => {
  const fetcher = mockJobs();
  const access = session("management");
  const restore = deferred<Response>();
  let online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  function disconnect() {
    online = false;
    window.dispatchEvent(new Event("offline"));
  }
  mockSessionChecks(fetcher, Promise.resolve(Response.json(access)), restore.promise);
  const mock = fetcher.getMockImplementation()!;
  fetcher.mockImplementationOnce(mock).mockImplementationOnce(() => {
    if (order === "before") disconnect();
    return Promise.reject(new TypeError("Failed to fetch"));
  });
  open(jobPath, "management", true);
  if (order === "after") {
    expect(await screen.findByRole("alert")).toHaveTextContent(connection);
    act(disconnect);
  }
  expect(await screen.findByText(connection)).toBeVisible();
  expect(screen.getByRole("alert")).toBe(within(detail()).getByRole("alert"));
  expect(screen.queryByText("Sin conexión a internet")).toBeNull();
  expect(detail()).toHaveFocus();
  const retry = within(detail()).getByRole("button", { name: "Reintentar" });
  expect(retry).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Obra", level: 1 })).not.toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true);

  // A retry clicked while offline is deferred until the session is verified again.
  if (order === "before") await userEvent.click(retry);
  expect(fetcher).toHaveBeenCalledTimes(2);
  act(() => {
    online = true;
    window.dispatchEvent(new Event("online"));
  });
  await expectOutletHidden();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await act(async () => { restore.resolve(Response.json(access)); });
  expect(await screen.findByText("Conexión restablecida")).toBeVisible();
  if (order === "after") {
    expect(within(detail()).getByRole("alert")).toHaveTextContent(connection);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await userEvent.click(within(detail()).getByRole("button", { name: "Reintentar" }));
  }
  expect(await screen.findByText(jobName)).toBeVisible();
  expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    "/api/auth/session", "/api" + jobPath, "/api/auth/session", "/api" + jobPath,
  ]);
});

it("still shows the 500 message after retrying an interrupted read", async () => {
  const access = session("management");
  const fetcher = mockJobs();
  let online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  fetcher.mockResolvedValueOnce(Response.json(access)).mockImplementationOnce(() => {
    online = false;
    window.dispatchEvent(new Event("offline"));
    return Promise.reject(new TypeError("Failed to fetch"));
  }).mockResolvedValueOnce(Response.json(access)).mockResolvedValueOnce(problem(500, "INTERNAL_ERROR"));
  open(jobPath, "management", true);
  expect(await screen.findByRole("alert")).toHaveTextContent(connection);
  act(() => {
    online = true;
    window.dispatchEvent(new Event("online"));
  });
  expect(await screen.findByRole("heading", { name: "Obra", level: 1 })).toBeVisible();
  await userEvent.click(within(detail()).getByRole("button", { name: "Reintentar" }));
  expect(await within(detail()).findByRole("alert")).toHaveTextContent(server);
});

it.each(["fetch", "response body"])("announces a slow %s at 4 s and times out at 15 s", async phase => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const cancel = vi.fn();
  const fetcher = mockJobs();
  if (phase === "fetch") fetcher.mockReturnValueOnce(new Promise<Response>(() => {}));
  else fetcher.mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  expect(screen.getByRole("heading", { name: "Obra", level: 1 })).toHaveFocus();
  expect(screen.getByRole("link", { name: "Volver al registro" })).toHaveClass("min-h-11");
  await act(async () => { await vi.advanceTimersByTimeAsync(3_999); });
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("status")).toHaveTextContent(slow);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_999); });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("alert")).toHaveTextContent(timeout);
  expect(detail()).toHaveFocus();
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledTimes(Number(phase === "response body"));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reintentar" })); });
  expect(screen.getByText(jobName)).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([200, 401])("aborts a stale %s before navigation commits and never publishes it", async status => {
  const old = deferred<Response>();
  const gate = deferred<null>();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValueOnce(gate.promise);
  const fetcher = mockJobs();
  const valid = await fetcher(new URL("/api" + jobPath, window.location.origin));
  fetcher.mockClear().mockReturnValueOnce(old.promise);
  const { router } = open(jobPath, "management", false, rootLoader);
  const back = await screen.findByRole("link", { name: "Volver al registro" });
  const dispatch = vi.spyOn(window, "dispatchEvent");
  await act(async () => {
    back.click();
    expect(router.state.navigation.state).toBe("loading");
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    old.resolve(status === 401 ? problem(401, "SESSION_REQUIRED") : valid);
  });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText(jobName)).not.toBeInTheDocument();
  expect(dispatch.mock.calls.some(([event]) => event.type === "omega:session-required")).toBe(false);
  await act(async () => { gate.resolve(null); });
  expect(await screen.findByRole("grid")).toBeVisible();
});

it("hides a loaded detail while the next path is blocked, then clears it on access loss", async () => {
  const gate = deferred<null>();
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValueOnce(gate.promise);
  const fetcher = mockJobs("supervisor");
  const { router, change, unmount } = open(jobPath, "supervisor", false, rootLoader);
  await screen.findByText(jobName);
  act(() => { void router.navigate(closedPath); });
  await waitFor(() => expect(screen.queryByText(jobName)).not.toBeInTheDocument());
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  expect(fetcher).toHaveBeenCalledOnce();
  await act(async () => { gate.resolve(null); });
  expect(await screen.findByText("Sin fecha de cierre registrada")).toBeVisible();

  fetcher.mockResolvedValueOnce(problem(404, "NOT_FOUND"));
  change(session("supervisor", accountIds["supervisor2.demo"]));
  expect(screen.queryByText("Sin fecha de cierre registrada")).not.toBeInTheDocument();
  expect(await screen.findByRole("alert")).toHaveTextContent(unavailable);
  const pending = deferred<Response>();
  fetcher.mockReturnValueOnce(pending.promise);
  change(session("reader"));
  expect(fetcher.mock.lastCall![1]?.signal?.aborted).toBe(false);
  unmount();
  expect(fetcher.mock.lastCall![1]?.signal?.aborted).toBe(true);
});

it("returns by keyboard to the exact applied filters and numbered page", async () => {
  const seed = createV1Seed();
  const job = seed.jobs[0];
  seed.jobs = Array.from({ length: 21 }, (_, i) => ({ ...job, id: i + 1, jobCode: `OBR-${101 + i}` }));
  const query = `?status=en_proceso&q=Demo&clientId=${clientIds["CLI-01"]}&from=2026-11-23&to=2026-12-04&supervisorId=${job.supervisorId}&technicianId=${job.technicianIds[0]}&page=2`;
  const fetcher = mockJobs("management", seed);
  const access = session("management");
  const entry = deferred<Response>();
  const returnCheck = deferred<Response>();
  mockSessionChecks(fetcher, Promise.resolve(Response.json(access)), entry.promise, returnCheck.promise);
  const { router } = open("/jobs" + query, "management", true);
  const user = userEvent.setup();
  const rowLink = await screen.findByRole("link", { name: "OBR-121" });
  expect(rowLink).toHaveAttribute("href", "/jobs/21");
  screen.getByRole("region", { name: "Registro de obras" }).focus();
  await user.tab();
  await user.keyboard("{ArrowRight}");
  await user.tab();
  expect(rowLink).toHaveFocus();
  await user.keyboard("{Enter}");
  await expectOutletHidden();
  await act(async () => { entry.resolve(Response.json(access)); });
  expect(await screen.findByRole("heading", { name: "Datos de la obra", level: 2 })).toBeVisible();
  expect(router.state.location.pathname).toBe("/jobs/21");
  expect(screen.getByRole("heading", { name: "Obra", level: 1 })).toHaveFocus();
  const back = screen.getByRole("link", { name: "Volver al registro" });
  expect(back).toHaveAttribute("href", "/jobs" + query);
  back.focus();
  await user.keyboard("{Enter}");
  await expectOutletHidden();
  await act(async () => { returnCheck.resolve(Response.json(access)); });
  expect((await screen.findByRole("heading", { name: "Obras", level: 1 }))).toHaveFocus();
  expect(await screen.findByRole("link", { name: "OBR-121" })).toBeVisible();
  expect(screen.getByText("Página 2 de 2 · Total de obras: 21")).toBeVisible();
  expect(router.state.location.search).toBe(query);
  expect(new URL(String(fetcher.mock.lastCall![0])).searchParams.get("offset")).toBe("20");
});

it.each((["registerSearch", "agendaSearch"] as const).flatMap(key =>
  ["https://example.test", "//example.test", 100, "?q=A#B"].map(value => ({ key, value })),
))("constrains manipulated $key=$value return state to a fixed internal route", async ({ key, value }) => {
  mockJobs();
  open({ pathname: jobPath, state: { [key]: value } } as To);
  const agenda = key === "agendaSearch" && typeof value === "string";
  expect(await screen.findByRole("link", { name: agenda ? "Volver a la agenda" : "Volver al registro" }))
    .toHaveAttribute("href", agenda ? "/agenda" : "/jobs");
});

it.each(["finance", "reader"] as const)("does not expose job files to %s", async role => {
  const fetcher = mockJobs(role); open(jobPath, role);
  await screen.findByText(jobName);
  expect(screen.queryByRole("button", { name: "Ver fotos y archivos" })).not.toBeInTheDocument();
  expect(fetcher.mock.calls.some(([input]) => String(input).includes("/api/files"))).toBe(false);
});
it("loads files only when an authorized user opens the job evidence panel", async () => {
  const fetcher = mockJobs(); open(); await screen.findByText(jobName);
  const mock = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input, init) => String(input).includes("/api/files")
    ? Promise.resolve(Response.json({ items: [], total: 0, limit: 20, offset: 0 })) : mock(input, init));
  expect(fetcher.mock.calls.some(([input]) => String(input).includes("/api/files"))).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Ver fotos y archivos" }));
  expect(await screen.findByText("Sin archivos en esta página")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Seleccionar foto" })).not.toBeInTheDocument();
});

const costingBudget = { status: "unavailable", reason: "NOT_INTEGRATED", amount: null } as const;
const costingMaterials = {
  amount: "85000.00000", movementCount: 1, items: [{
    itemId: 101, unit: "UN",
    delivered: { quantity: "1.000", amount: "85000.00000" }, returned: { quantity: "0.000", amount: "0.00000" },
    reversedDeliveries: { quantityDelta: "0.000", amountDelta: "0.00000" },
    reversedReturns: { quantityDelta: "0.000", amountDelta: "0.00000" },
    netQuantity: "1.000", netAmount: "85000.00000",
  }],
};
const costingLabor = { hours: "3.000", amount: "54000.00000", contributions: [{
  sheetKey: "71", versionKey: "501", approvedAt: "2026-12-11T12:10:00.654321Z",
  hours: "3.000", rateId: 4, hourlyRate: "18000.00", amount: "54000.00000",
}] };
const costingRecord = {
  jobId: jobIds["OBR-001"], status: "en_proceso", currency: "CLP",
  materials: { status: "available", ...costingMaterials }, labor: { status: "available", ...costingLabor },
  budget: costingBudget, realCost: { amount: "139000.00000", partial: false, knownAmount: "139000.00000" },
  estimatedMargin: { status: "unavailable", amount: null }, collected: costingBudget, closure: null,
};

it("separates partial costs from unavailable amounts and lists the closure conditions returned by Omega", async () => {
  const fetcher = mockJobs();
  const mock = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input, init) => {
    const { pathname } = new URL(String(input));
    if (pathname === `/api${jobPath}/costs`) return Promise.resolve(Response.json({
      ...costingRecord,
      materials: { ...costingRecord.materials, amount: "9007199254740993.01234" },
      labor: { status: "unavailable", reason: "LABOR_RATE_NOT_CONFIGURED", hours: null, amount: null, contributions: null },
      realCost: { amount: null, partial: true, knownAmount: "9007199254740993.01234" },
    }));
    if (pathname === `/api${jobPath}/close`) return Promise.resolve(Response.json({
      code: "JOB_CLOSE_CONDITIONS", conditions: ["PENDING_SHEETS", "LABOR_UNAVAILABLE", "PENDING_INVENTORY_REVERSALS"],
    }, { status: 409 }));
    return mock(input, init);
  });

  const user = userEvent.setup();
  open();
  await user.click(await screen.findByRole("button", { name: "Ver costos de la obra" }));
  const panel = await screen.findByRole("region", { name: "Costos de la obra" });
  expect(await within(panel).findByText("Parcial")).toBeVisible();
  expect(within(panel).getByText("Subtotal conocido").nextElementSibling).toHaveTextContent("9.007.199.254.740.993,01234 CLP");
  expect(within(panel).getByText("Mano de obra").nextElementSibling).toHaveTextContent("No disponible");
  expect(within(panel).getByText("Falta una tarifa aplicable a las horas aprobadas.")).toBeVisible();

  await user.click(within(panel).getByRole("button", { name: "Cerrar obra" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancelar" }));
  expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  await user.click(within(panel).getByRole("button", { name: "Cerrar obra" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Confirmar cierre" }));
  const alert = await within(panel).findByRole("alert");
  expect(within(alert).getAllByRole("listitem").map(item => item.textContent)).toEqual([
    "Hay hojas de servicio pendientes.", "No se puede calcular el costo de mano de obra.",
    "Hay solicitudes de reversa de inventario pendientes.",
  ]);
  expect(within(panel).getByRole("button", { name: "Cerrar obra" })).toBeVisible();
  expect(screen.getByText("En proceso")).toBeVisible();
});

it.each([
  ["success", "La obra quedó finalizada."],
  ["already closed", "La obra ya estaba finalizada."],
  ["lost response", "No se pudo confirmar el resultado del cierre. Revisa el estado actualizado antes de volver a intentarlo."],
] as const)("reloads the job and current costs after %s", async (outcome, message) => {
  const fetcher = mockJobs();
  const mock = fetcher.getMockImplementation()!;
  const closure = {
    closedAt: "2026-12-12T12:00:00.123456Z", closedBy: { id: 13, displayName: "Gerente de prueba" },
    snapshot: { schemaVersion: 1, materials: costingMaterials, labor: costingLabor, budget: costingBudget,
      realCost: "139000.00000", sheetFacts: { approvedSignedCount: 1, pendingCount: 0, observedCount: 0 } },
  };
  const response = deferred<Response>();
  let closed = false;
  fetcher.mockImplementation(async (input, init) => {
    const { pathname } = new URL(String(input));
    if (pathname === `/api${jobPath}/close`) return response.promise;
    if (pathname === `/api${jobPath}/costs`) return Response.json(closed ? {
      ...costingRecord, status: "finalizada", closure,
      materials: { ...costingRecord.materials, amount: "0.00000", movementCount: 2, items: [{
        ...costingMaterials.items[0], reversedDeliveries: { quantityDelta: "-1.000", amountDelta: "-85000.00000" },
        netQuantity: "0.000", netAmount: "0.00000",
      }] },
      realCost: { partial: false, amount: "54000.00000", knownAmount: "54000.00000" },
    } : costingRecord);
    const detailResponse = await mock(input, init);
    if (closed && pathname === `/api${jobPath}`) return Response.json({
      ...await detailResponse.json(), status: "finalizada", closedAt: closure.closedAt,
    });
    return detailResponse;
  });

  const { router } = open();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Ver costos de la obra" }));
  await user.click(await screen.findByRole("button", { name: "Cerrar obra" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Confirmar cierre" }));
  expect(await screen.findByText("Cerrando la obra…")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Cerrar obra" })).not.toBeInTheDocument();
  const [closeUrl, closeInit] = fetcher.mock.lastCall!;
  expect(new URL(String(closeUrl)).pathname).toBe(`/api${jobPath}/close`);
  expect(closeInit).toMatchObject({ method: "POST", body: "{}", headers: {
    "Content-Type": "application/json", "X-Omega-Request": "1",
  }, credentials: "same-origin", cache: "no-store" });
  expect(new Headers(closeInit?.headers).has("Idempotency-Key")).toBe(false);

  await act(async () => {
    closed = true;
    response.resolve(outcome === "success" ? Response.json({ ...closure, jobId: costingRecord.jobId, status: "finalizada" })
      : outcome === "already closed" ? problem(409, "JOB_ALREADY_CLOSED") : new Response(null, { status: 502 }));
  });
  expect(await screen.findByText("Finalizada")).toBeVisible();
  expect(await screen.findByText(message)).toBeVisible();
  expect(await screen.findByRole("heading", { name: "Costos registrados al cierre" })).toBeVisible();
  expect(screen.getAllByText("Costo real").map(label => label.nextElementSibling?.textContent)).toEqual(["54.000 CLP", "139.000 CLP"]);
  expect(screen.queryByRole("button", { name: "Editar datos" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cerrar obra" })).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe(jobPath);
  const paths = fetcher.mock.calls.map(([input]) => new URL(String(input)).pathname);
  expect(paths.filter(path => path === `/api${jobPath}`)).toHaveLength(2);
  expect(paths.filter(path => path === `/api${jobPath}/costs`)).toHaveLength(2);
  expect(paths.filter(path => path === `/api${jobPath}/close`)).toHaveLength(1);
});

it("shows current costs for a historically closed job without fabricating a closure record", async () => {
  const fetcher = mockJobs();
  const mock = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((input, init) => new URL(String(input)).pathname === `/api${closedPath}/costs`
    ? Promise.resolve(Response.json({ ...costingRecord, jobId: jobIds["OBR-003"], status: "finalizada" })) : mock(input, init));
  open(closedPath);
  await userEvent.click(await screen.findByRole("button", { name: "Ver costos de la obra" }));
  expect(await screen.findByText("Sin registro de costos al cierre.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Cerrar obra" })).not.toBeInTheDocument();
});
