import { fieldControl, fillField } from "../../../tests/date-fields";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import ProtectedSection from "../navigation/protected-route";
import AgendaRoute from "./agenda-route";
import JobRoute, { loader } from "./job-route";
import { readAgendaQuery } from "./agenda-query";
import { createJobsMockFetch, createJobsMockHandler } from "./testing/job-mock";
import { createJobMockStore } from "./testing/job-store";
import { accountIds, createV1Seed, jobIds, type AccountRole } from "./testing/job.fixtures";

const aliases = { management: "gerencia.demo", supervisor: "supervisor.demo", technician: "tecnico.demo", finance: "finanzas.demo", warehouse: "bodega.demo", reader: "consulta.demo" } as const;
function open(path = "/agenda", role: AccountRole = "management", seed = createV1Seed()) {
  let actor = { role, accountId: accountIds[aliases[role]] };
  const fetcher = vi.fn(createJobsMockFetch(createJobsMockHandler({
    store: createJobMockStore(seed), allowedOrigin: window.location.origin, resolveActor: () => actor,
  })));
  vi.stubGlobal("fetch", fetcher);
  let change!: (role: AccountRole) => void;
  function Session() {
    const [current, setCurrent] = useState(role);
    change = next => { actor = { role: next, accountId: accountIds[aliases[next]] }; setCurrent(next); };
    const session: SessionView = { user: { id: actor.accountId, role: current, displayName: "Persona demo" }, expiresAt: "2099-01-01T08:00:00Z", idleExpiresAt: "2099-01-01T01:00:00Z" };
    return <Outlet context={session} />;
  }
  const router = createMemoryRouter([{ path: "/", Component: Session, children: [
    { path: "agenda", Component: AgendaRoute },
    { path: "jobs/:jobId?", Component: JobRoute, loader },
    { path: "panel/:section", Component: ProtectedSection },
  ] }], { initialEntries: [path] });
  render(<main id="contenido"><RouterProvider router={router} /></main>);
  return { router, fetcher, change: (next: AccountRole) => act(() => change(next)) };
}
const results = () => screen.getByRole("region", { name: "Resultados de agenda" });
const ready = () => screen.findByRole("link", { name: "OBR-001" });
const requestUrl = (fetcher: ReturnType<typeof open>["fetcher"], index = 0) => new URL(String(fetcher.mock.calls[index][0]));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each(["management", "supervisor", "technician"] as const)("shows authorized agenda for %s without imposing today's date", async role => {
  const { fetcher } = open("/agenda", role);
  await ready();
  expect(screen.getByRole("heading", { level: 1, name: role === "technician" ? "Mi jornada" : "Agenda" })).toHaveFocus();
  expect(requestUrl(fetcher).searchParams.toString()).toBe("status=en_proceso&limit=20&offset=0");
  expect(screen.queryByRole("link", { name: "OBR-003" })).not.toBeInTheDocument();
  expect(Boolean(screen.queryByRole("link", { name: "OBR-002" }))).toBe(role === "management");
  expect(screen.queryByLabelText("ID de supervisor o técnico")).toBe(role === "management" ? screen.getByLabelText("ID de supervisor o técnico") : null);
  expect(within(results()).queryByText("Supervisora Demo Uno")).not.toBeInTheDocument();
});

it.each(["finance", "warehouse", "reader"] as const)("denies %s without making an agenda call", role => {
  const { fetcher } = open("/agenda", role);
  expect(screen.getByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["?accountId=2", "?from=2026-02-30", "?to=oops", "?from=2026-12-02&to=2026-12-01", "?status=all", "?status=", "?status=en_proceso&status=finalizada", "?page=0", "?page=-1", "?limit=1", "?offset=2", "?q=secret", "?page=99999999999999999"])("rejects invalid or forbidden URL %s before querying", async search => {
  const { fetcher } = open(`/agenda${search}`, "technician");
  expect(screen.getByRole("link", { name: "Quitar filtros inválidos" })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("link", { name: "Quitar filtros inválidos" }));
  await ready();
});

it("defaults to open jobs, switches status, and restores URL filters with Back", async () => {
  const { router, fetcher } = open(); await ready();
  fireEvent.click(screen.getByRole("link", { name: "Finalizadas" }));
  expect(await screen.findByRole("link", { name: "OBR-003" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "OBR-001" })).not.toBeInTheDocument();
  expect(requestUrl(fetcher, 1).searchParams.get("status")).toBe("finalizada");
  await act(() => router.navigate(-1)); await ready();
  expect(screen.getByRole("link", { name: "En proceso", current: "page" })).toBeVisible();
});

it.each(["desktop", "iOS"])("validates edited dates, focuses the invalid input, and only applies on submit (%s)", async platform => {
  if (platform === "iOS") vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
  const { fetcher, router } = open(); await ready();
  fillField("Desde", "2026-12-04");
  fillField("Hasta", "2026-11-23");
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent.submit(screen.getByRole("form", { name: "Filtros de agenda" }));
  expect(fieldControl("Hasta")).toHaveAttribute("aria-invalid", "true");
  expect(fieldControl("Hasta")).toHaveFocus();
  expect(fetcher).toHaveBeenCalledTimes(1);
  fillField("Hasta", "2026-12-04");
  fireEvent.submit(screen.getByRole("form", { name: "Filtros de agenda" }));
  await waitFor(() => expect(router.state.location.search).toContain("to=2026-12-04"));
  await ready(); // inclusive end-date overlap
});

it("keeps a selected management account when applying Today using the Chilean calendar", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T01:00:00Z"));
  const id = accountIds["tecnico2.demo"];
  const { router, fetcher } = open(`/agenda?accountId=${id}&page=2`);
  await screen.findByRole("link", { name: "Ir a la última página con obras" });
  fireEvent.click(screen.getByRole("button", { name: "Hoy" }));
  expect(await screen.findByRole("link", { name: "OBR-002" })).toBeVisible();
  expect(router.state.location.search).toContain("from=2026-12-09&to=2026-12-09");
  for (const label of ["Desde", "Hasta"]) {
    const group = screen.getByRole("group", { name: label });
    expect(group.querySelector('[data-type="day"]')).toHaveTextContent("09");
    expect(group.querySelector('[data-type="month"]')).toHaveTextContent("12");
    expect(group.querySelector('[data-type="year"]')).toHaveTextContent("2026");
  }
  expect(requestUrl(fetcher, 1).searchParams.get("accountId")).toBe(String(id));
  expect(requestUrl(fetcher, 1).searchParams.get("offset")).toBe("0");
});

it("keeps the exact agenda filters when opening a detail and returning", async () => {
  const search = "?status=finalizada&from=2026-11-01&to=2026-11-30";
  const { router } = open(`/agenda${search}`, "technician");
  fireEvent.click(await screen.findByRole("link", { name: "OBR-003" }));
  expect(await screen.findByRole("heading", { name: "Datos de la obra" })).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Volver a la agenda" }));
  expect(await screen.findByRole("link", { name: "OBR-003" })).toBeVisible();
  expect(router.state.location.search).toBe(search);
});

it.each(["management", "technician"] as const)("shows an accurate empty message for %s", async role => {
  open("/agenda?from=2098-01-01", role);
  expect(await screen.findByText(role === "management" ? "No hay obras para este período." : "No tienes obras asignadas para este período.")).toBeVisible();
});

it("paginates agenda with stable filters and repairs pages beyond the end", async () => {
  const seed = createV1Seed();
  const source = seed.jobs[0];
  seed.jobs = Array.from({ length: 21 }, (_, index) => ({ ...source, id: 1000 + index, jobCode: `P-${index + 1}` }));
  const { fetcher } = open("/agenda?status=en_proceso", "management", seed);
  await screen.findByRole("link", { name: "P-1" });
  fireEvent.click(screen.getByRole("link", { name: "Siguiente" }));
  await screen.findByRole("link", { name: "P-21" });
  expect(requestUrl(fetcher, 1).pathname).toBe("/api/agenda");
  expect(requestUrl(fetcher, 1).searchParams.get("offset")).toBe("20");
  expect(screen.getByRole("link", { name: "Anterior" })).toHaveAttribute("href", "/agenda?status=en_proceso");
});

it.each([403, 500])("renders a safe HTTP %s error and supports retry only when allowed", async status => {
  const { fetcher, router } = open(); await ready();
  fetcher.mockResolvedValueOnce(Response.json({ code: status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR", message: "private server payload" }, { status }));
  await act(() => router.navigate("/agenda?status=finalizada"));
  expect(await screen.findByRole("alert")).not.toHaveTextContent("private server payload");
  const retry = screen.queryByRole("button", { name: "Reintentar" });
  if (status === 500) { expect(retry).toBeVisible(); fireEvent.click(retry!); await screen.findByRole("link", { name: "OBR-003" }); }
  else expect(retry).not.toBeInTheDocument();
});

it("does not retain a previous actor's agenda after a role change", async () => {
  const { change } = open(); await screen.findByRole("link", { name: "OBR-002" });
  change("technician"); await ready();
  expect(screen.queryByRole("link", { name: "OBR-002" })).not.toBeInTheDocument();
  change("warehouse");
  expect(screen.queryByRole("region", { name: "Resultados de agenda" })).not.toBeInTheDocument();
});

it("redirects the technician's old day link with replacement", async () => {
  const { router } = open("/panel/day", "technician"); await ready();
  expect(router.state.location.pathname).toBe("/agenda");
  expect(router.state.historyAction).toBe("REPLACE");
});

it("retains the return link when an assigned agenda entry is no longer available", async () => {
  const { fetcher } = open("/agenda", "technician"); await ready();
  fetcher.mockResolvedValueOnce(Response.json({ code: "NOT_FOUND" }, { status: 404 }));
  fireEvent.click(screen.getByRole("link", { name: "OBR-001" }));
  expect(await screen.findByText("La obra no está disponible.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Volver a la agenda" })).toHaveAttribute("href", "/agenda");
  expect(screen.queryByText(String(jobIds["OBR-001"]))).not.toBeInTheDocument();
});

it("blocks a forged account filter for both scoped roles", () => {
  for (const role of ["supervisor", "technician"] as const)
    expect(readAgendaQuery(new URLSearchParams("accountId=1"), role).invalid.has("accountId")).toBe(true);
});

it("ignores late results after a new filter and cancels the old request", async () => {
  const { router, fetcher } = open(); await ready();
  let settle!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
  await act(() => router.navigate("/agenda?status=finalizada"));
  expect(screen.getByText("Cargando agenda…")).toBeVisible();
  const signal = fetcher.mock.calls[1][1]!.signal!;
  await act(() => router.navigate("/agenda?from=2098-01-01"));
  expect(signal.aborted).toBe(true);
  await screen.findByText("No hay obras para este período.");
  await act(async () => settle(Response.json({ items: [], total: 0, limit: 20, offset: 0 })));
  expect(router.state.location.search).toBe("?from=2098-01-01");
  expect(screen.queryByText("Cargando agenda…")).not.toBeInTheDocument();
});

it("recovers after a network failure without reloading the page", async () => {
  const { router, fetcher } = open(); await ready();
  fetcher.mockRejectedValueOnce(new TypeError("network private details"));
  await act(() => router.navigate("/agenda?status=finalizada"));
  expect(await screen.findByText("No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("link", { name: "OBR-003" })).toBeVisible();
});

it("shows slow feedback at four seconds and preserves a single pending request on the active menu", async () => {
  const { router, fetcher } = open(); await ready();
  vi.useFakeTimers();
  fetcher.mockImplementationOnce(() => new Promise(() => {}));
  await act(() => router.navigate("/agenda"));
  await act(() => vi.advanceTimersByTimeAsync(4_000));
  expect(screen.getByText("Omega está tardando en responder…")).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Agenda", current: "page" }));
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Omega está tardando en responder…")).toBeVisible();
});
