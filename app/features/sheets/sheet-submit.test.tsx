import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import JobRoute, { loader } from "../jobs/job-route";
import { createJobsMockFetch, createJobsMockHandler } from "../jobs/testing/job-mock";
import { createJobMockStore } from "../jobs/testing/job-store";
import { accountIds, createV1Seed, jobIds, type AccountRole } from "../jobs/testing/job.fixtures";
import { sheetOptionsFixture } from "./testing/sheet-options-fixture";
import { readySheetFixture, approvedSheetFixture, summaryFixture } from "./testing/sheet-fixtures";

const jobId = jobIds["OBR-001"], userId = accountIds["tecnico.demo"];
function setup({ role = "technician", boundary = true, closed = false, empty = false, homeLoader }: {
  role?: AccountRole; boundary?: boolean; closed?: boolean; empty?: boolean; homeLoader?: () => Promise<null>;
} = {}) {
  const session: SessionView = { user: { id: role === "supervisor" ? accountIds["supervisor.demo"] : userId, role, displayName: "Persona demo" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), expiresAt: new Date(Date.now() + 28_800_000).toISOString() };
  const seed = createV1Seed(); if (closed) seed.jobs[0].status = "finalizada";
  const store = createJobMockStore(seed);
  const jobs = createJobsMockFetch(createJobsMockHandler({ store, allowedOrigin: window.location.origin,
    resolveActor: () => ({ role, accountId: session.user.id }) }));
  let value = readySheetFixture(); value.jobId = jobId; value.author.id = userId;
  const options = vi.fn(async () => Response.json(sheetOptionsFixture()));
  const read = vi.fn(async () => Response.json(value));
  const list = vi.fn(async () => Response.json({ items: empty ? [] : [summaryFixture(value)], total: empty ? 0 : 1, limit: 20, offset: 0 }));
  const create = vi.fn(async () => Response.json(value, { status: 201, headers: { Location: `/api/service-sheets/${value.id}` } }));
  const write = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const patch = JSON.parse(String(init?.body)); delete patch.expectedVersion;
    value = { ...value, version: value.version + 1, currentVersion: { ...value.currentVersion, ...patch } };
    return Response.json(value);
  });
  const submit = vi.fn(async () => { value = approvedSheetFixture(value); return Response.json(value); });
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/service-sheets/71/submit") return submit();
    if (path === "/api/service-sheet-options") return options();
    if (["/api/auth/session", "/api/auth/session/activity"].includes(path)) return Promise.resolve(Response.json(session));
    if (path.endsWith("/service-sheets")) return init?.method === "POST" ? create() : list();
    if (path === "/api/service-sheets/71") return init?.method === "PATCH" ? write(input, init) : read();
    return jobs(input, init);
  }); vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{ path: "/", element: boundary ? <SessionBoundary /> : <Outlet context={session} />,
    children: [{ path: "jobs/:jobId?/:action?", Component: JobRoute, loader }, { path: "home", element: <h1>Inicio</h1>, loader: homeLoader }], HydrateFallback: () => null,
  }], { initialEntries: [`/jobs/${jobId}/sheets`] });
  render(<main id="contenido"><RouterProvider router={router} /></main>);
  return { submit, fetcher, read, list, create, write, options, session, store, router, get value() { return value; }, set value(next) { value = next; } };
}

async function review() {
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  await userEvent.click(await screen.findByRole("button", { name: "Revisar y enviar" }));
  await screen.findByRole("heading", { name: "Revisar antes de enviar" });
}
async function confirm() { await userEvent.click(screen.getByRole("button", { name: "Enviar hoja" })); await userEvent.click(screen.getByRole("button", { name: "Enviar y aprobar automáticamente" })); }
async function offline() { await act(async () => window.dispatchEvent(new Event("offline"))); }
async function online() { await act(async () => window.dispatchEvent(new Event("online"))); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
it("requires confirmation and exposes only server-approved immutable state, origin and time", async () => {
  const context = setup(); await review(); expect(context.submit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Enviar hoja" })); await userEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(context.submit).not.toHaveBeenCalled();
  await confirm(); expect(await screen.findByRole("heading", { name: "Hoja aprobada automáticamente" })).toBeVisible();
  expect(screen.getByText(/Origen: sistema/)).toBeVisible(); expect(screen.getByText(/no cierra la obra ni descuenta stock/)).toBeVisible();
  expect(context.submit).toHaveBeenCalledOnce(); expect(context.write).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Ver hoja aprobada" }));
  expect(screen.queryByRole("form")).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Revisar y enviar" })).not.toBeInTheDocument();
});
it.each(["photos", "signature", "hours", "description", "checklist", "type"])("keeps incomplete %s as a draft and explains what is missing", async field => {
  const context = setup(), version = context.value.currentVersion;
  if (field === "photos") version.photoFileIds = [801, 802]; if (field === "signature") version.signatureFileId = null;
  if (field === "hours") version.hours = null; if (field === "description") version.description = null;
  if (field === "checklist") version.answers = []; if (field === "type") { version.serviceTypeId = null; version.checklistVersion = null; version.answers = []; }
  await review(); expect(screen.getByRole("button", { name: "Enviar hoja" })).toBeDisabled(); expect(screen.getByRole("region", { name: "Requisitos pendientes" })).toBeVisible(); expect(context.submit).not.toHaveBeenCalled();
});
it("requires work changes to be saved before reviewing submission", async () => {
  setup(); await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  fireEvent.change(screen.getByLabelText("Horas trabajadas"), { target: { value: "2" } });
  expect(screen.getByRole("button", { name: "Revisar y enviar" })).toBeDisabled();
});
it("retries an uncertain receipt using the same key and revision and never double-submits", async () => {
  const context = setup(), pending = deferred<Response>(); context.submit.mockReturnValueOnce(pending.promise); await review(); await confirm();
  expect(screen.queryByRole("button", { name: "Enviar hoja" })).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Reintentar mismo envío" })).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json({}, { status: 500 })));
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar mismo envío" })); await screen.findByRole("heading", { name: "Hoja aprobada automáticamente" });
  const calls = context.fetcher.mock.calls.filter(([input]) => String(input).endsWith("/submit")); expect(calls).toHaveLength(2);
  expect(calls[1][1]?.headers).toEqual(calls[0][1]?.headers); expect(calls[1][1]?.body).toEqual(calls[0][1]?.body);
});
it.each(["VALIDATION_FAILED", "LABOR_RATE_NOT_CONFIGURED"])("preserves rejected draft after %s and lets the user return", async code => {
  const context = setup(); context.submit.mockResolvedValueOnce(Response.json({ code, details: [{ field: "signatureFileId", code: "REQUIRED" }] }, { status: code === "VALIDATION_FAILED" ? 400 : 409 }));
  await review(); await confirm(); expect(await screen.findByRole("alert")).toHaveTextContent(code === "VALIDATION_FAILED" ? "firma del cliente" : "Gerencia");
  expect(context.value.currentVersion.status).toBe("draft"); await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" })); expect(await screen.findByRole("form")).toBeVisible();
});
it.each(["VERSION_CONFLICT", "JOB_CLOSED", "SHEET_IMMUTABLE", "IDEMPOTENCY_KEY_REUSED"])("requires readback after %s", async code => {
  const context = setup(); context.submit.mockResolvedValueOnce(Response.json({ code }, { status: 409 })); await review(); await confirm();
  expect(await screen.findByRole("button", { name: "Consultar hoja guardada" })).toBeVisible(); expect(screen.getByRole("button", { name: "Enviar hoja" })).toBeDisabled();
  expect(context.submit).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" }));
  expect(screen.getByRole("alertdialog", { name: "¿Dejar este envío?" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.getByRole("button", { name: "Enviar hoja" })).toBeDisabled();
  expect(screen.queryByRole("form")).not.toBeInTheDocument();
  const pending = deferred<Response>(); context.read.mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" }));
  await userEvent.click(screen.getByRole("button", { name: "Consultar hoja al volver" }));
  await waitFor(() => expect(context.read).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("form")).not.toBeInTheDocument(); expect(context.submit).toHaveBeenCalledOnce();
  await act(async () => pending.resolve(Response.json(context.value)));
  expect(await screen.findByRole("form")).toBeVisible();
});
it("reads back a completed operation after its response was lost without creating a new key", async () => {
  const context = setup(); context.submit.mockImplementationOnce(async () => { context.value = approvedSheetFixture(context.value); throw new TypeError("lost"); });
  await review(); await confirm(); await userEvent.click(await screen.findByRole("button", { name: "Consultar hoja guardada" }));
  await userEvent.click(screen.getByRole("button", { name: "Consultar el resultado" }));
  await screen.findByText("Aprobada automáticamente"); expect(screen.queryByRole("button", { name: "Revisar y enviar" })).not.toBeInTheDocument(); expect(context.submit).toHaveBeenCalledOnce();
});
it("suspends confirmation and retains an interrupted operation without accepting a stale 401", async () => {
  const context = setup(), pending = deferred<Response>(); await review();
  await userEvent.click(screen.getByRole("button", { name: "Enviar hoja" })); await offline(); expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(); await online();
  await screen.findByRole("button", { name: "Enviar hoja" }); context.submit.mockReturnValueOnce(pending.promise); await confirm(); await offline();
  const call = context.fetcher.mock.calls.find(([input]) => String(input).endsWith("/submit"))!; expect(call[1]?.signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))); await online();
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar mismo envío" })); await screen.findByRole("heading", { name: "Hoja aprobada automáticamente" });
  const calls = context.fetcher.mock.calls.filter(([input]) => String(input).endsWith("/submit")); expect(calls[1][1]?.headers).toEqual(calls[0][1]?.headers);
});
it.each([401, 403, 404])("clears protected submission after real HTTP %s", async status => {
  const context = setup(); context.submit.mockResolvedValueOnce(Response.json({ code: status === 401 ? "SESSION_REQUIRED" : status === 403 ? "FORBIDDEN" : "NOT_FOUND" }, { status }));
  await review(); await confirm(); await waitFor(() => expect(screen.queryByRole("region", { name: "Revisar y enviar hoja" })).not.toBeInTheDocument());
  if (status === 401) expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
});
it("aborts pending submission on confirmed route departure and ignores its late response", async () => {
  const destination = deferred<null>(), context = setup({ homeLoader: () => destination.promise }), pending = deferred<Response>(); context.submit.mockReturnValueOnce(pending.promise); await review(); await confirm();
  await act(async () => { void context.router.navigate("/home"); }); await userEvent.click(screen.getByRole("button", { name: "Salir" }));
  const call = context.fetcher.mock.calls.find(([input]) => String(input).endsWith("/submit"))!; expect(call[1]?.signal?.aborted).toBe(true);
  expect(context.router.state.navigation.state).toBe("loading"); expect(screen.queryByRole("region", { name: "Revisar y enviar hoja" })).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))); await act(async () => destination.resolve(null)); expect(await screen.findByRole("heading", { name: "Inicio" })).toBeVisible();
});

it("permits only the retained receipt retry after the job closes during an uncertain submission", async () => {
  const context = setup(); const original = structuredClone(context.value), receipt = approvedSheetFixture(original);
  context.submit.mockImplementationOnce(async () => { context.value = receipt; throw new TypeError("lost"); });
  await review(); await confirm(); await screen.findByRole("button", { name: "Reintentar mismo envío" }); await offline();
  const fetcher = context.fetcher.getMockImplementation()!;
  context.fetcher.mockImplementation(async (input, init) => {
    const result = await fetcher(input, init);
    return new URL(String(input)).pathname === `/api/jobs/${jobId}` ? Response.json({ ...await result.json(), status: "finalizada" }) : result;
  });
  context.submit.mockResolvedValueOnce(Response.json(receipt)); await online();
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar mismo envío" })); await screen.findByRole("heading", { name: "Hoja aprobada automáticamente" });
  const calls = context.fetcher.mock.calls.filter(([input]) => String(input).endsWith("/submit")); expect(calls[1][1]?.headers).toEqual(calls[0][1]?.headers);
  expect(screen.queryByRole("button", { name: "Enviar hoja" })).not.toBeInTheDocument();
});
it("hides the confirmation until delayed sheet revalidation completes", async () => {
  const context = setup(), pending = deferred<Response>(); await review(); await userEvent.click(screen.getByRole("button", { name: "Enviar hoja" }));
  await offline(); context.read.mockReturnValueOnce(pending.promise); await online();
  await waitFor(() => expect(context.read).toHaveBeenCalledTimes(2)); expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json(context.value))); expect(await screen.findByRole("button", { name: "Enviar hoja" })).toBeEnabled(); expect(context.submit).not.toHaveBeenCalled();
});

it("keeps options retry available when the initial catalog fails before submission", async () => {
  const context = setup(); context.options.mockResolvedValueOnce(Response.json({}, { status: 500 }));
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  const retry = await screen.findByRole("button", { name: "Reintentar" });
  expect(screen.getByRole("button", { name: "Revisar y enviar" })).toBeDisabled();
  await userEvent.click(retry); await waitFor(() => expect(screen.getByRole("button", { name: "Revisar y enviar" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "Revisar y enviar" }));
  expect(await screen.findByRole("button", { name: "Enviar hoja" })).toBeEnabled(); expect(context.submit).not.toHaveBeenCalled();
});
