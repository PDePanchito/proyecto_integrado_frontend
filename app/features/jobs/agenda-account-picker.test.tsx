import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { fieldControl, fillField } from "../../../tests/date-fields";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import { SessionBoundary } from "../auth/session-boundary";
import AgendaRoute from "./agenda-route";
import { createJobsMockFetch, createJobsMockHandler } from "./testing/job-mock";
import { createJobMockStore } from "./testing/job-store";
import { accountIds, createV1Seed, type AccountRole } from "./testing/job.fixtures";

function open(path = "/agenda", role: AccountRole = "management", seed = createV1Seed(), boundary = false) {
  const session: SessionView = { user: { id: accountIds["gerencia.demo"], role, displayName: "Gerente Demo" },
    expiresAt: new Date(Date.now() + 28_800_000).toISOString(), idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString() };
  const store = createJobMockStore(seed);
  const mock = createJobsMockFetch(createJobsMockHandler({ store, allowedOrigin: window.location.origin,
    resolveActor: () => ({ role: session.user.role, accountId: session.user.id }) }));
  const lookup = vi.fn<typeof fetch>(mock);
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/auth/session") return Promise.resolve(Response.json(session));
    return path === "/api/jobs/assignable-accounts" ? lookup(input, init) : mock(input, init);
  });
  vi.stubGlobal("fetch", fetcher);
  let setRole!: (role: AccountRole) => void;
  function Session() {
    const [current, change] = useState(role);
    setRole = role => { session.user.role = role; change(role); };
    return <Outlet context={{ ...session, user: { ...session.user, role: current } }} />;
  }
  const router = createMemoryRouter([{ path: "/", Component: boundary ? SessionBoundary : Session,
    children: [{ path: "agenda", Component: AgendaRoute }, { index: true, element: <p>Inicio</p> }],
  }], { initialEntries: [path] });
  const view = render(<main><RouterProvider router={router} /></main>);
  return { router, lookup, fetcher, store, mock, ...view, changeRole: (role: AccountRole) => act(() => setRole(role)) };
}
const openPicker = () => fireEvent.click(screen.getByRole("button", { name: "Buscar persona por nombre" }));
const closePicker = () => fireEvent.click(screen.getByRole("button", { name: "Cerrar búsqueda de persona" }));
const ready = () => screen.findByRole("link", { name: "OBR-001" });
const person = () => screen.getByLabelText("ID de supervisor o técnico");
const submit = () => fireEvent.submit(screen.getByRole("form", { name: "Filtros de agenda" }));
function search(text: string, role = "supervisor") {
  fireEvent.change(screen.getByLabelText(`Buscar ${role}`), { target: { value: text } });
  fireEvent.keyDown(screen.getByLabelText(`Buscar ${role}`), { key: "Enter" });
}
const url = (lookup: ReturnType<typeof open>["lookup"]) => new URL(String(lookup.mock.lastCall![0]));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });

it.each(["finance", "warehouse", "supervisor", "technician", "reader"] as const)("does not expose or fetch account options for %s", role => {
  const { lookup } = open("/agenda", role);
  expect(screen.queryByRole("button", { name: "Buscar persona por nombre" })).not.toBeInTheDocument();
  expect(lookup).not.toHaveBeenCalled();
});

it("loads lazily, chooses by name without submitting, and applies a single ID with stable URL filters", async () => {
  const { lookup, router } = open("/agenda?status=en_proceso&from=2026-11-01&page=2");
  expect(lookup).not.toHaveBeenCalled();
  openPicker();
  fireEvent.click(await screen.findByRole("button", { name: "Supervisor Demo Dos" }));
  expect(person()).toHaveValue(String(accountIds["supervisor2.demo"]));
  expect(screen.getByRole("button", { name: "Buscar persona por nombre" })).toHaveFocus();
  expect(screen.getByText(/Persona elegida: Supervisor Demo Dos/)).toBeVisible();
  expect(router.state.location.search).not.toContain("accountId");
  submit();
  await screen.findByRole("link", { name: "OBR-002" });
  expect(router.state.location.search).toBe(`?status=en_proceso&from=2026-11-01&accountId=${accountIds["supervisor2.demo"]}`);
  expect(lookup).toHaveBeenCalledOnce(); // no automatic lookup on remount
  expect(url(lookup).searchParams.toString()).toBe("role=supervisor&limit=20&offset=0");
});

it("replaces a supervisor with exactly one technician and never offers inactive accounts", async () => {
  const { router } = open(); await ready(); openPicker();
  fireEvent.click(await screen.findByRole("button", { name: "Supervisora Demo Uno" }));
  openPicker(); fireEvent.click(screen.getByRole("button", { name: "Técnico" }));
  fireEvent.click(await screen.findByRole("button", { name: "Técnico Demo Dos" }));
  expect(person()).toHaveValue(String(accountIds["tecnico2.demo"]));
  expect(screen.queryByText(/Persona elegida: Supervisora/)).not.toBeInTheDocument();
  openPicker(); await screen.findByRole("button", { name: "Técnica de prueba" });
  expect(screen.queryByRole("button", { name: "Técnico Inactivo Demo" })).not.toBeInTheDocument();
  closePicker(); submit(); await screen.findByRole("link", { name: "OBR-002" });
  expect(new URLSearchParams(router.state.location.search).getAll("accountId")).toEqual([String(accountIds["tecnico2.demo"])]);
});

it("searches trimmed names with Enter without submitting the agenda and can recover from no matches", async () => {
  const { lookup, router } = open(); await ready(); openPicker();
  await screen.findByRole("button", { name: "Supervisora Demo Uno" });
  search("  missing  ");
  await screen.findByText("No hay registros disponibles para seleccionar.");
  expect(url(lookup).searchParams.get("q")).toBe("missing");
  expect(router.state.location.search).toBe("");
  search("  Dos  ");
  expect(await screen.findByRole("button", { name: "Supervisor Demo Dos" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Supervisora Demo Uno" })).not.toBeInTheDocument();
  expect(url(lookup).searchParams.get("q")).toBe("Dos");
});

it.each(["x".repeat(101), "x\u0007y", "😀".repeat(51)])("rejects invalid search %s without HTTP", async text => {
  const { lookup } = open(); await ready(); openPicker();
  await screen.findByRole("button", { name: "Supervisora Demo Uno" });
  search(text);
  expect(screen.getByLabelText("Buscar supervisor")).toHaveAttribute("aria-invalid", "true");
  expect(lookup).toHaveBeenCalledOnce();
});

it("paginates options and resets offset and text when switching account role", async () => {
  const seed = createV1Seed();
  seed.accounts.push(...Array.from({ length: 21 }, (_, i) => ({ id: 3000 + i, username: `synthetic${i}`,
    displayName: `Z Supervisor ${String(i).padStart(2, "0")}`, role: "supervisor" as const, isActive: true })));
  const { lookup } = open("/agenda", "management", seed); await ready(); openPicker();
  await screen.findByRole("button", { name: "Supervisora Demo Uno" });
  fireEvent.click(within(screen.getByRole("navigation", { name: "Páginas de supervisor" })).getByRole("button", { name: "Siguiente" }));
  await screen.findByRole("button", { name: "Z Supervisor 20" });
  expect(url(lookup).searchParams.get("offset")).toBe("20");
  search("Demo"); await screen.findByRole("button", { name: "Supervisora Demo Uno" });
  expect(url(lookup).searchParams.get("offset")).toBe("0");
  fireEvent.click(screen.getByRole("button", { name: "Técnico" }));
  await screen.findByRole("button", { name: "Técnica de prueba" });
  expect(url(lookup).searchParams.toString()).toBe("role=technician&limit=20&offset=0");
  expect(screen.getByLabelText("Buscar técnico")).toHaveValue("");
});

it("preserves manual IDs and URL history, clearing a stale picked name when the ID changes", async () => {
  const { router } = open(); await ready(); openPicker();
  fireEvent.click(await screen.findByRole("button", { name: "Supervisor Demo Dos" }));
  fireEvent.change(person(), { target: { value: String(accountIds["supervisor.demo"]) } });
  expect(screen.queryByText(/Persona elegida:/)).not.toBeInTheDocument();
  submit(); await ready();
  await act(() => router.navigate(-1)); await ready(); expect(person()).toHaveValue("");
  await act(() => router.navigate(1)); await ready(); expect(person()).toHaveValue(String(accountIds["supervisor.demo"]));
  fireEvent.change(person(), { target: { value: "" } }); submit();
  await screen.findByRole("link", { name: "OBR-002" });
  expect(router.state.location.search).toBe("");
});

it("can replace an invalid ID without retaining duplicate URL filters or invalid dates", async () => {
  const { router } = open("/agenda?accountId=bad&accountId=0&from=oops");
  openPicker(); fireEvent.click(await screen.findByRole("button", { name: "Supervisora Demo Uno" }));
  submit();
  expect(router.state.location.search).toBe("?accountId=bad&accountId=0&from=oops");
  expect(person()).toHaveValue(String(accountIds["supervisor.demo"]));
});

it.each(["close", "role", "navigation", "session-role"] as const)("aborts pending options on %s and ignores their late 401", async action => {
  const { lookup, router, changeRole } = open(); await ready();
  let settle!: (response: Response) => void;
  lookup.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
  const expired = vi.fn(); window.addEventListener("omega:session-required", expired);
  try {
    openPicker(); await waitFor(() => expect(lookup).toHaveBeenCalledOnce());
    const signal = lookup.mock.calls[0][1]!.signal!;
    if (action === "close") closePicker();
    if (action === "role") fireEvent.click(screen.getByRole("button", { name: "Técnico" }));
    if (action === "navigation") await act(() => router.navigate("/agenda?status=finalizada"));
    if (action === "session-role") changeRole("supervisor");
    expect(signal.aborted).toBe(true);
    await act(async () => settle(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })));
    expect(expired).not.toHaveBeenCalled();
  } finally { window.removeEventListener("omega:session-required", expired); }
});

it("shows slow notice, times out options and retries without changing the current account", async () => {
  const { lookup } = open(`/agenda?accountId=${accountIds["supervisor.demo"]}`); await ready();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  lookup.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => openPicker());
  await act(async () => vi.advanceTimersByTimeAsync(4_000));
  expect(screen.getByText("Omega está tardando en responder…")).toBeVisible();
  await act(async () => vi.advanceTimersByTimeAsync(11_000));
  expect(screen.getByRole("alert")).toBeVisible();
  expect(person()).toHaveValue(String(accountIds["supervisor.demo"]));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reintentar" })));
  expect(screen.getByRole("button", { name: "Supervisora Demo Uno" })).toBeVisible();
});

it("ends a real session on a current lookup 401 and removes account data", async () => {
  const { lookup, router } = open("/agenda", "management", createV1Seed(), true); await ready();
  lookup.mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  openPicker();
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByLabelText("ID de supervisor o técnico")).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/");
});


it.each([403, 500])("keeps lookup HTTP %s feedback safe and does not clear the agenda filter", async status => {
  const { lookup } = open(`/agenda?accountId=${accountIds["supervisor.demo"]}`); await ready();
  lookup.mockResolvedValueOnce(Response.json({ code: status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR", message: "private payload" }, { status }));
  openPicker();
  const alert = await screen.findByRole("alert");
  expect(alert).not.toHaveTextContent("private payload");
  expect(person()).toHaveValue(String(accountIds["supervisor.demo"]));
  if (status === 500) {
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("button", { name: "Supervisora Demo Uno" })).toBeVisible();
  }
});

it("preserves the selection and shows backend validation if the account is deactivated before applying", async () => {
  const { store } = open(); await ready(); openPicker();
  fireEvent.click(await screen.findByRole("button", { name: "Supervisor Demo Dos" }));
  store.fixtures.deactivateAccount(accountIds["supervisor2.demo"]);
  submit();
  await waitFor(() => expect(person()).toHaveAttribute("aria-invalid", "true"));
  expect(person()).toHaveValue(String(accountIds["supervisor2.demo"]));
  expect(person()).toHaveFocus();
  openPicker();
  await screen.findByRole("button", { name: "Supervisora Demo Uno" });
  expect(screen.queryByRole("button", { name: "Supervisor Demo Dos" })).not.toBeInTheDocument();
});


it.each(["Desde", "Hasta"].flatMap(label => ["desktop", "iOS"].map(platform => ({ label, platform })) ))(
  "preserves the selected person when an impossible $label date blocks submission ($platform)", async ({ label, platform }) => {
    if (platform === "iOS") vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
    const original = "?from=2026-01-31&to=2026-03-31";
    const { router, fetcher } = open(`/agenda${original}`);
    openPicker(); fireEvent.click(await screen.findByRole("button", { name: "Supervisor Demo Dos" }));
    const field = screen.getByRole("group", { name: label });
    const month = field.querySelector<HTMLElement>('[data-type="month"]')!;
    fireEvent.focus(month);
    for (let i = 0; i < 4; i++) fireEvent.keyDown(month, { key: "Backspace" });
    for (const key of "02") fireEvent(month, new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: key }));
    expect(field.querySelector('[data-type="day"]')).toHaveTextContent("31");
    const calls = fetcher.mock.calls.length; submit();
    expect(fetcher).toHaveBeenCalledTimes(calls); expect(router.state.location.search).toBe(original);
    expect(fieldControl(label)).toHaveFocus(); expect(fieldControl(label)).toHaveAttribute("aria-invalid", "true");
    expect(person()).toHaveValue(String(accountIds["supervisor2.demo"]));
    expect(screen.getByText(/Persona elegida: Supervisor Demo Dos/)).toBeVisible();
    fillField(label, "2026-02-28"); submit();
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get("accountId")).toBe(String(accountIds["supervisor2.demo"])));
    const params = new URLSearchParams(router.state.location.search);
    expect(params.get(label === "Desde" ? "from" : "to")).toBe("2026-02-28");
    expect(params.get(label === "Desde" ? "to" : "from")).toBe(label === "Desde" ? "2026-03-31" : "2026-01-31");
  },
);
