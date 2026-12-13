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
import { sheetFixture, summaryFixture } from "./testing/sheet-fixtures";

const jobId = jobIds["OBR-001"], userId = accountIds["tecnico.demo"];
function open({ role = "technician", boundary = false, closed = false, empty = false }: {
  role?: AccountRole; boundary?: boolean; closed?: boolean; empty?: boolean;
} = {}) {
  const session: SessionView = { user: { id: role === "supervisor" ? accountIds["supervisor.demo"] : userId, role, displayName: "Persona demo" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), expiresAt: new Date(Date.now() + 28_800_000).toISOString() };
  const seed = createV1Seed(); if (closed) seed.jobs[0].status = "finalizada";
  const store = createJobMockStore(seed);
  const jobs = createJobsMockFetch(createJobsMockHandler({ store, allowedOrigin: window.location.origin,
    resolveActor: () => ({ role, accountId: session.user.id }) }));
  let value = sheetFixture(); value.jobId = jobId; value.author.id = userId;
  const options = vi.fn(async () => Response.json({ ...sheetOptionsFixture(), serviceTypes: [] }));
  const read = vi.fn(async () => Response.json(value));
  const list = vi.fn(async () => Response.json({ items: empty ? [] : [summaryFixture(value)], total: empty ? 0 : 1, limit: 20, offset: 0 }));
  const create = vi.fn(async () => Response.json(value, { status: 201, headers: { Location: `/api/service-sheets/${value.id}` } }));
  const write = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const patch = JSON.parse(String(init?.body)); delete patch.expectedVersion;
    value = { ...value, version: value.version + 1, currentVersion: { ...value.currentVersion, ...patch } };
    return Response.json(value);
  });
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/service-sheet-options") return options();
    if (["/api/auth/session", "/api/auth/session/activity"].includes(path)) return Promise.resolve(Response.json(session));
    if (path.endsWith("/service-sheets")) return init?.method === "POST" ? create() : list();
    if (path === "/api/service-sheets/71") return init?.method === "PATCH" ? write(input, init) : read();
    return jobs(input, init);
  }); vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{ path: "/", element: boundary ? <SessionBoundary /> : <Outlet context={session} />,
    children: [{ path: "jobs/:jobId?/:action?", Component: JobRoute, loader }], HydrateFallback: () => null,
  }], { initialEntries: [`/jobs/${jobId}/sheets`] });
  render(<main id="contenido"><RouterProvider router={router} /></main>);
  return { fetcher, read, list, create, write, options, session, store, router, get value() { return value; }, set value(next) { value = next; } };
}
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const form = () => screen.findByRole("form", { name: "Editar borrador de servicio" });
async function edit() { await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await form(); }
const save = () => userEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
const error = (code: string, status = 409) => Response.json({ code }, { status });
async function offline() { vi.spyOn(navigator, "onLine", "get").mockReturnValue(false); await act(async () => window.dispatchEvent(new Event("offline"))); }
async function online() { vi.spyOn(navigator, "onLine", "get").mockReturnValue(true); await act(async () => window.dispatchEvent(new Event("online"))); }
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it.each(["finance", "warehouse", "reader"] as const)("denies %s without requesting protected data", async role => {
  const { fetcher } = open({ role }); await screen.findByRole("heading", { name: "Acceso restringido" }); expect(fetcher).not.toHaveBeenCalled();
});
it.each(["management", "supervisor"] as const)("allows %s to read without editing or creating", async role => {
  const { write, create } = open({ role }); await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  await screen.findByText("Descripción del trabajo"); expect(screen.queryByRole("form")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Crear borrador" })).not.toBeInTheDocument(); expect(write).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
});
it("lists lazily and creates only on an explicit action", async () => {
  const { read, create } = open({ empty: true }); await screen.findByText("Sin hojas en esta página");
  expect(create).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Crear borrador" })); await form(); expect(create).toHaveBeenCalledOnce(); expect(read).toHaveBeenCalledOnce();
});
it("keeps the same idempotency key after an uncertain creation and blocks local departure", async () => {
  const { create, fetcher } = open(); create.mockRejectedValueOnce(new TypeError("offline"));
  await userEvent.click(await screen.findByRole("button", { name: "Crear borrador" }));
  const retry = await screen.findByRole("button", { name: "Reintentar misma creación" });
  expect(screen.getByRole("button", { name: "Abrir hoja 71" })).toBeDisabled();
  await userEvent.click(retry); await form();
  const calls = fetcher.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(calls).toHaveLength(2); expect(calls[0][1]?.headers).toEqual(calls[1][1]?.headers); expect(calls[0][1]?.body).toBe("{}");
});
it("refreshes the list after explicitly abandoning an uncertain creation", async () => {
  const { create, list } = open(); create.mockRejectedValueOnce(new TypeError("offline"));
  await userEvent.click(await screen.findByRole("button", { name: "Crear borrador" }));
  await userEvent.click(await screen.findByRole("button", { name: "Dejar de reintentar" }));
  await userEvent.click(await screen.findByRole("button", { name: "Consultar las hojas" }));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2)); expect(screen.getByRole("button", { name: "Crear borrador" })).toBeEnabled();
});
it("saves normalized exact values, clears them, and chains the returned version", async () => {
  const { write } = open(); await edit(); fill("Descripción del trabajo", "  Inspección\nCompleta  "); fill("Horas trabajadas", "0002.5");
  await save(); await screen.findByText("Borrador guardado."); expect(JSON.parse(String(write.mock.calls[0][1]?.body))).toEqual({ expectedVersion: 1, description: "Inspección\nCompleta", hours: "2.500" });
  fill("Descripción del trabajo", " "); fill("Horas trabajadas", ""); await save();
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2)); expect(JSON.parse(String(write.mock.calls[1][1]?.body))).toEqual({ expectedVersion: 2, description: null, hours: null });
});
it.each(["-1", "1,5", "0.0001", "1e3", "1000000000000000", "NaN"])("rejects invalid hours %s before sending", async hours => {
  const { write } = open(); await edit(); fill("Horas trabajadas", hours); await save();
  await screen.findByText(/Revisa la descripción y las horas/); expect(write).not.toHaveBeenCalled(); expect(screen.getByLabelText("Horas trabajadas")).toHaveValue(hours);
});
it("does not send an unchanged draft and clears the unload warning after saving", async () => {
  const { write } = open(); await edit(); await save(); await screen.findByText("No hay cambios para guardar."); expect(write).not.toHaveBeenCalled();
  fill("Horas trabajadas", "0"); const dirty = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(dirty); expect(dirty.defaultPrevented).toBe(true);
  await save(); await screen.findByText("Borrador guardado."); const clean = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(clean); expect(clean.defaultPrevented).toBe(false);
});
it.each(["VERSION_CONFLICT", "JOB_CLOSED", "SHEET_IMMUTABLE"])("requires confirmed reload after %s", async code => {
  const context = open(); await edit(); context.write.mockResolvedValueOnce(error(code)); fill("Horas trabajadas", "2"); await save();
  const reload = await screen.findByRole("button", { name: "Recargar y revisar" }); expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();
  await userEvent.click(reload); await userEvent.click(await screen.findByRole("button", { name: "Cancelar" })); expect(screen.getByLabelText("Horas trabajadas")).toHaveValue("2");
  await userEvent.click(reload); await userEvent.click(await screen.findByRole("button", { name: "Descartar cambios y recargar" })); await form();
  expect(screen.getByLabelText("Horas trabajadas")).toHaveValue(""); expect(context.write).toHaveBeenCalledOnce();
});
it("requires readback after an uncertain PATCH instead of resending", async () => {
  const { write } = open(); await edit(); write.mockRejectedValueOnce(new TypeError("offline")); fill("Horas trabajadas", "2"); await save();
  await screen.findByRole("button", { name: "Recargar y revisar" }); expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled(); expect(write).toHaveBeenCalledOnce();
});
it("confirms both local and route departure without losing a cancelled draft", async () => {
  const { router } = open(); await edit(); fill("Horas trabajadas", "2");
  await userEvent.click(screen.getByRole("button", { name: "Volver a las hojas" })); await userEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
  expect(screen.getByLabelText("Horas trabajadas")).toHaveValue("2"); await userEvent.click(screen.getByRole("link", { name: "Volver a la obra" }));
  await userEvent.click(await screen.findByRole("button", { name: "Seguir aquí" })); expect(router.state.location.pathname).toBe(`/jobs/${jobId}/sheets`);
  await userEvent.click(screen.getByRole("button", { name: "Volver a las hojas" })); await userEvent.click(await screen.findByRole("button", { name: "Volver sin conservar cambios" }));
  expect(await screen.findByRole("button", { name: "Abrir hoja 71" })).toBeVisible();
});
it("preserves a dirty draft across session, job and sheet revalidation", async () => {
  const { read } = open({ boundary: true }); await edit(); fill("Descripción del trabajo", "Trabajo pendiente"); await offline();
  expect(screen.queryByRole("form")).not.toBeInTheDocument(); await online(); await form();
  expect(screen.getByLabelText("Descripción del trabajo")).toHaveValue("Trabajo pendiente"); expect(read).toHaveBeenCalledTimes(2);
});
it("preserves but locks a dirty draft when revalidation finds a newer remote version", async () => {
  const context = open({ boundary: true }); await edit(); fill("Horas trabajadas", "2"); await offline();
  context.value = { ...context.value, version: 2, currentVersion: { ...context.value.currentVersion, hours: "3.000" } };
  await online(); await form(); expect(screen.getByLabelText("Horas trabajadas")).toHaveValue("2"); expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();
  expect(screen.getByText(/La hoja cambió desde que la abriste/)).toBeVisible();
});
it("aborts a suspended write and ignores a late 401 while requiring readback", async () => {
  const { write, fetcher } = open({ boundary: true }); await edit(); let release!: (r: Response) => void;
  write.mockReturnValueOnce(new Promise(resolve => { release = resolve; })); fill("Horas trabajadas", "2"); await save(); await offline();
  expect(fetcher.mock.calls.find(([, init]) => init?.method === "PATCH")![1]?.signal?.aborted).toBe(true);
  await act(async () => release(error("SESSION_REQUIRED", 401))); await online(); await form();
  expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument(); expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Recargar y revisar" })).toBeVisible();
});
it("expires the real session and removes the draft on a current 401", async () => {
  const { write } = open({ boundary: true }); await edit(); write.mockResolvedValueOnce(error("SESSION_REQUIRED", 401)); fill("Horas trabajadas", "2"); await save();
  await screen.findByRole("heading", { name: "Iniciar sesión" }); expect(screen.queryByLabelText("Horas trabajadas")).not.toBeInTheDocument();
});
it("keeps finalized jobs read-only", async () => {
  open({ closed: true }); expect(await screen.findByRole("button", { name: "Crear borrador" })).toBeDisabled();
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await screen.findByText("Descripción del trabajo"); expect(screen.queryByRole("form")).not.toBeInTheDocument();
});
it("retries a failed list and a failed sheet read", async () => {
  const { list, read } = open(); list.mockRejectedValueOnce(new TypeError("offline"));
  await userEvent.click(await screen.findByRole("button", { name: /Reintentar/ })); read.mockRejectedValueOnce(new TypeError("offline"));
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: /Reintentar/ })); await form();
});
it("clears inaccessible sheet data after an assignment is revoked", async () => {
  const { read } = open({ boundary: true }); await edit(); fill("Horas trabajadas", "2"); await offline(); read.mockResolvedValueOnce(error("NOT_FOUND", 404)); await online();
  await screen.findByText("La hoja o la obra no está disponible."); expect(screen.queryByLabelText("Horas trabajadas")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Volver al listado" })).toBeVisible();
});
it("removes a confirmation portal during suspension while preserving the draft", async () => {
  open({ boundary: true }); await edit(); fill("Horas trabajadas", "2");
  await userEvent.click(screen.getByRole("button", { name: "Volver a las hojas" })); await screen.findByRole("alertdialog");
  await offline(); expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(); await online(); await form();
  expect(screen.getByLabelText("Horas trabajadas")).toHaveValue("2"); expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Conexión restablecida");
});
it("prevents duplicate creation clicks while a request is pending", async () => {
  const { create } = open(); let release!: (r: Response) => void; create.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const button = await screen.findByRole("button", { name: "Crear borrador" }); await userEvent.dblClick(button); expect(create).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Creando borrador…" })).toBeDisabled(); await act(async () => release(error("FORBIDDEN", 403)));
});
it("reuses the creation key after session suspension", async () => {
  const { create, fetcher } = open({ boundary: true }); let release!: (r: Response) => void;
  create.mockReturnValueOnce(new Promise(resolve => { release = resolve; })); await userEvent.click(await screen.findByRole("button", { name: "Crear borrador" }));
  await offline(); await act(async () => release(error("SESSION_REQUIRED", 401))); await online();
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar misma creación" })); await form();
  const calls = fetcher.mock.calls.filter(([, init]) => init?.method === "POST"); expect(calls).toHaveLength(2); expect(calls[0][1]?.headers).toEqual(calls[1][1]?.headers);
});
it("does not expose a local back button that bypasses unsaved changes after failed revalidation", async () => {
  const { read } = open({ boundary: true }); await edit(); fill("Horas trabajadas", "2"); await offline(); read.mockRejectedValueOnce(new TypeError("offline")); await online();
  await screen.findByText(/No pudimos cargar las hojas/); expect(screen.queryByRole("button", { name: "Volver al listado" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /Reintentar/ })); await form(); expect(screen.getByLabelText("Horas trabajadas")).toHaveValue("2");
});
it("paginates and returns to the first page on refresh", async () => {
  const context = open(); const summary = summaryFixture(context.value);
  context.list.mockResolvedValueOnce(Response.json({ items: Array.from({ length: 20 }, (_, i) => ({ ...summary, id: 100 - i })), total: 21, limit: 20, offset: 0 }));
  await userEvent.click(await screen.findByRole("button", { name: "Siguiente" }));
  context.list.mockResolvedValue(Response.json({ items: [], total: 0, limit: 20, offset: 0 }));
  await screen.findByText(/No pudimos cargar las hojas/); await userEvent.click(screen.getByRole("button", { name: "Actualizar hojas" }));
  await screen.findByText("Sin hojas en esta página"); const urls = context.fetcher.mock.calls.map(([url]) => String(url));
  expect(urls.some(url => url.endsWith("limit=20&offset=20"))).toBe(true); expect(urls.at(-1)).toContain("offset=0");
});
it("clears the previous success notice when editing and on invalid input", async () => {
  open(); await edit(); fill("Horas trabajadas", "2"); await save(); await screen.findByText("Borrador guardado.");
  fill("Horas trabajadas", "2,5"); expect(screen.queryByText("Borrador guardado.")).not.toBeInTheDocument(); await save();
  await screen.findByText(/Revisa la descripción y las horas/); expect(screen.queryByText("Borrador guardado.")).not.toBeInTheDocument();
});
it("reads an approved sheet without exposing a mutable form", async () => {
  const context = open(); context.value.currentVersion = { ...context.value.currentVersion, status: "approved", serviceTypeId: "test-only",
    checklistVersion: 1, description: "Trabajo terminado", hours: "1.000", photoFileIds: [1, 2, 3], signatureFileId: 4,
    submittedAt: context.value.updatedAt, approvedAt: context.value.updatedAt, approvalOrigin: "automatic" };
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  expect(await screen.findByText("Trabajo terminado")).toBeVisible(); expect(screen.queryByRole("form")).not.toBeInTheDocument(); expect(context.write).not.toHaveBeenCalled();
});
it("discards a protected draft when the verified identity changes", async () => {
  const context = open({ boundary: true }); await edit(); fill("Descripción del trabajo", "Borrador privado"); await offline();
  context.session.user.id = accountIds["tecnico2.demo"]; await online();
  await waitFor(() => expect(screen.queryByDisplayValue("Borrador privado")).not.toBeInTheDocument()); expect(screen.queryByRole("form")).not.toBeInTheDocument();
});
it("keeps a revalidated closed job read-only without resubmitting the local draft", async () => {
  const context = open({ boundary: true }); await edit(); fill("Horas trabajadas", "2"); await offline();
  // A complete authoritative job response is supplied through the existing job mock.
  const original = context.fetcher.getMockImplementation()!;
  context.fetcher.mockImplementation(async (input, init) => {
    const result = await original(input, init);
    if (new URL(String(input)).pathname === `/api/jobs/${jobId}`) return Response.json({ ...await result.json(), status: "finalizada" });
    return result;
  });
  await online(); await screen.findByText("La obra está finalizada. Puedes consultar la hoja, pero no guardar cambios.");
  expect(screen.queryByRole("form")).not.toBeInTheDocument(); expect(context.write).not.toHaveBeenCalled();
});
it.each([["FORBIDDEN", 403], ["NOT_FOUND", 404]] as const)("discards all protected workspace state after a terminal PATCH %s", async (code, status) => {
  const { write } = open(); await edit(); fill("Descripción del trabajo", "Borrador privado revocado"); write.mockResolvedValueOnce(error(code, status)); await save();
  await waitFor(() => expect(screen.queryByDisplayValue("Borrador privado revocado")).not.toBeInTheDocument());
  expect(screen.queryByRole("form")).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Crear borrador" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Hoja 71" })).not.toBeInTheDocument();
});
it("refreshes job status before enabling any write after JOB_CLOSED", async () => {
  const context = open(); await edit(); fill("Horas trabajadas", "2"); context.write.mockResolvedValueOnce(error("JOB_CLOSED")); await save();
  await screen.findByRole("button", { name: "Recargar y revisar" }); const original = context.fetcher.getMockImplementation()!;
  context.fetcher.mockImplementation(async (input, init) => {
    const result = await original(input, init);
    if (new URL(String(input)).pathname === `/api/jobs/${jobId}`) return Response.json({ ...await result.json(), status: "finalizada" });
    return result;
  });
  await userEvent.click(screen.getByRole("button", { name: "Recargar y revisar" }));
  await userEvent.click(await screen.findByRole("button", { name: "Descartar cambios y recargar" }));
  await screen.findByText("La obra está finalizada. Puedes consultar la hoja, pero no guardar cambios."); expect(screen.queryByRole("form")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Volver a las hojas" }));
  expect(await screen.findByRole("button", { name: "Crear borrador" })).toBeDisabled(); expect(context.write).toHaveBeenCalledOnce();
});
it("discards the protected list after creation is denied", async () => {
  const { create } = open(); await screen.findByRole("button", { name: "Abrir hoja 71" }); create.mockResolvedValueOnce(error("FORBIDDEN", 403));
  await userEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Hoja 71" })).not.toBeInTheDocument());
  expect(screen.queryByRole("button", { name: "Reintentar misma creación" })).not.toBeInTheDocument();
});
it("refreshes and disables creation when a job closes before POST", async () => {
  const context = open(); await screen.findByRole("button", { name: "Crear borrador" }); context.create.mockResolvedValueOnce(error("JOB_CLOSED"));
  const original = context.fetcher.getMockImplementation()!;
  context.fetcher.mockImplementation(async (input, init) => {
    const result = await original(input, init);
    if (new URL(String(input)).pathname === `/api/jobs/${jobId}`) return Response.json({ ...await result.json(), status: "finalizada" });
    return result;
  });
  await userEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
  await screen.findByText("La obra está finalizada. No admite nuevos borradores.");
  expect(screen.getByRole("button", { name: "Reintentar misma creación" })).toBeDisabled(); expect(context.create).toHaveBeenCalledOnce();
});


async function selectService() {
  await userEvent.click(await screen.findByRole("button", { name: /Tipo de servicio/ }));
  expect(screen.queryByRole("option", { name: "Servicio deshabilitado" })).not.toBeInTheDocument();
  await userEvent.click(await screen.findByRole("option", { name: "Servicio de prueba" }));
}
async function addMaterial() { await userEvent.click(await screen.findByRole("button", { name: "Agregar Tubo de prueba" })); }
it("edits enabled checklist and materials in one save without touching inventory", async () => {
  const context = open(); context.options.mockImplementation(async () => Response.json(sheetOptionsFixture()));
  await edit(); await selectService();
  const checkbox = screen.getByRole("checkbox", { name: /Revisé la seguridad/ });
  checkbox.focus();
  await userEvent.keyboard("[Space]");
  expect(checkbox).toBeChecked();
  await addMaterial(); fill("Cantidad del material 102", "0002.5"); fill("Descripción del trabajo", "Trabajo con materiales");
  await save(); await screen.findByText("Borrador guardado.");
  expect(JSON.parse(String(context.write.mock.calls[0][1]?.body))).toEqual({ expectedVersion: 1, description: "Trabajo con materiales", hours: null,
    serviceTypeId: "demo-service", checklistVersion: 1, answers: [{ itemId: "safety", checked: true }], materials: [{ itemId: 102, unit: "M", quantity: "2.500" }] });
  expect(screen.getByLabelText("Cantidad del material 102")).toHaveValue("2.500");
  expect(context.fetcher.mock.calls.every(([url]) => !String(url).includes("/items"))).toBe(true);
});
it("keeps disabled service catalogs out of choices while allowing material drafts", async () => {
  const context = open(); const options = sheetOptionsFixture(); options.serviceTypes.forEach(type => { type.enabledInProduction = false; });
  context.options.mockImplementation(async () => Response.json(options)); await edit();
  await screen.findByText(/Aún no hay tipos de servicio habilitados/);
  expect(screen.queryByRole("button", { name: /Tipo de servicio/ })).not.toBeInTheDocument();
  await addMaterial(); await save(); await screen.findByText("Borrador guardado.");
  expect(JSON.parse(String(context.write.mock.calls[0][1]?.body))).not.toHaveProperty("serviceTypeId");
});
it("confirms clearing the checklist and preserves other draft fields", async () => {
  const context = open(); context.options.mockImplementation(async () => Response.json(sheetOptionsFixture()));
  await edit(); await selectService(); await userEvent.click(screen.getByRole("checkbox", { name: /Revisé la seguridad/ }));
  await addMaterial(); fill("Horas trabajadas", "2");
  await userEvent.click(screen.getByRole("button", { name: "Cambiar tipo de servicio" }));
  await userEvent.click(await screen.findByRole("button", { name: "Cancelar" })); expect(screen.getByRole("checkbox", { name: /Revisé la seguridad/ })).toBeChecked();
  await userEvent.click(screen.getByRole("button", { name: "Cambiar tipo de servicio" }));
  await userEvent.click(await screen.findByRole("button", { name: "Quitar tipo y respuestas" }));
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument(); expect(screen.getByLabelText("Horas trabajadas")).toHaveValue("2");
  expect(screen.getByLabelText("Cantidad del material 102")).toHaveValue("1");
});
it.each(["0", "-1", "1,5", "1e3", "1.0001"])("retains an invalid material quantity %s for correction", async quantity => {
  const { write } = open(); await edit(); await addMaterial(); fill("Cantidad del material 102", quantity); await save();
  await screen.findByText(/cantidades mayores que cero/); expect(write).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Cantidad del material 102")).toHaveValue(quantity);
});
it("prevents duplicate additions and persists removing the final material", async () => {
  const context = open(); await edit(); await addMaterial(); expect(screen.getByRole("button", { name: "Agregar Tubo de prueba" })).toBeDisabled();
  await save(); await screen.findByText("Borrador guardado.");
  await userEvent.click(screen.getByRole("button", { name: "Quitar material 102" })); await save();
  await waitFor(() => expect(context.write).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(context.write.mock.calls[1][1]?.body))).toMatchObject({ expectedVersion: 2, materials: [] });
});
it("keeps selected material lines and exact quantities across empty searches and clearing", async () => {
  const context = open(); await edit(); await addMaterial(); fill("Cantidad del material 102", "999999999999999.999");
  context.options.mockImplementation(async () => Response.json({ ...sheetOptionsFixture(), serviceTypes: [], materials: { items: [], total: 0, limit: 20, offset: 0 } }));
  fill("Buscar materiales", "sin coincidencias"); await userEvent.click(screen.getByRole("button", { name: "Buscar" }));
  await screen.findByText(/0 materiales encontrados/); expect(screen.getByLabelText("Cantidad del material 102")).toHaveValue("999999999999999.999");
  await userEvent.click(screen.getByRole("button", { name: "Limpiar búsqueda" })); expect(screen.getByLabelText("Buscar materiales")).toHaveValue("");
  expect(screen.getByLabelText("Cantidad del material 102")).toHaveValue("999999999999999.999");
});
it("reads historical answers and material lines without reinterpreting a newer checklist", async () => {
  const context = open({ role: "supervisor" });
  Object.assign(context.value.currentVersion, { serviceTypeId: "demo-service", checklistVersion: 9, answers: [{ itemId: "historical", checked: true }], materials: [{ itemId: 999, unit: "M", quantity: "1.123" }] });
  context.options.mockImplementation(async () => Response.json(sheetOptionsFixture())); await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  await screen.findByText("historical: Marcado"); await screen.findByText("Material #999");
  expect(screen.getByText("Cantidad: 1,123")).toBeVisible(); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Buscar materiales")).not.toBeInTheDocument(); expect(context.write).not.toHaveBeenCalled();
});
it("preserves checklist/material edits through offline session revalidation", async () => {
  const context = open({ boundary: true }); context.options.mockImplementation(async () => Response.json(sheetOptionsFixture()));
  await edit(); await selectService(); await userEvent.click(screen.getByRole("checkbox", { name: /Revisé la seguridad/ }));
  await addMaterial(); fill("Cantidad del material 102", "3.125"); await offline();
  expect(screen.queryByLabelText("Cantidad del material 102")).not.toBeVisible(); await online();
  await screen.findByRole("button", { name: "Guardar borrador" });
  await waitFor(() => expect(screen.getByLabelText("Cantidad del material 102")).toBeEnabled());
  expect(screen.getByLabelText("Cantidad del material 102")).toHaveValue("3.125"); expect(screen.getByRole("checkbox", { name: /Revisé la seguridad/ })).toBeChecked(); expect(context.write).not.toHaveBeenCalled();
});
it("hides the type-change dialog during session suspension", async () => {
  const context = open({ boundary: true }); context.options.mockImplementation(async () => Response.json(sheetOptionsFixture())); await edit(); await selectService();
  await userEvent.click(screen.getByRole("button", { name: "Cambiar tipo de servicio" })); await screen.findByRole("alertdialog"); await offline();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});
it("clears protected work after an options access denial", async () => {
  const context = open(); await edit(); await addMaterial(); context.options.mockImplementation(async () => error("FORBIDDEN", 403));
  fill("Buscar materiales", "nuevo"); await userEvent.click(screen.getByRole("button", { name: "Buscar" }));
  await screen.findByText(/Tu perfil no tiene permiso/); expect(screen.queryByLabelText("Cantidad del material 102")).not.toBeInTheDocument();
});
it("requires reload if a lookup returns a changed catalog", async () => {
  const context = open(); await edit(); await addMaterial(); const next = sheetOptionsFixture(); next.catalogVersion = 2;
  context.options.mockImplementation(async () => Response.json(next)); await userEvent.click(screen.getByRole("button", { name: "Buscar" }));
  await screen.findByText(/Las opciones cambiaron/); expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();
  expect(screen.getByLabelText("Cantidad del material 102")).toHaveValue("1"); expect(context.write).not.toHaveBeenCalled();
});

it("paginates material searches without dropping selected lines", async () => {
  const context = open(); const first = sheetOptionsFixture(); first.serviceTypes = [];
  first.materials.items = Array.from({ length: 20 }, (_, index) => ({ id: index + 1, itemCode: `DEMO-${index}`, name: `Material ${index}`, unit: "UN" })); first.materials.total = 21;
  context.options.mockImplementation(async () => Response.json(first)); await edit();
  await userEvent.click(await screen.findByRole("button", { name: "Agregar Material 0" }));
  const next = sheetOptionsFixture(); next.serviceTypes = []; next.materials = { items: [{ id: 21, itemCode: "DEMO-21", name: "Final", unit: "M" }], total: 21, limit: 20, offset: 20 };
  context.options.mockImplementation(async () => Response.json(next)); await userEvent.click(screen.getByRole("button", { name: "Más materiales" }));
  await screen.findByRole("button", { name: "Agregar Final" }); expect(screen.getByLabelText("Cantidad del material 1")).toHaveValue("1");
  expect(screen.getByRole("button", { name: "Más materiales" })).toBeDisabled(); expect(screen.getByRole("button", { name: "Materiales anteriores" })).toBeEnabled();
  expect(context.fetcher.mock.calls.some(([url]) => String(url).includes("offset=20"))).toBe(true);
});
it("ignores a late lookup after a newer search", async () => {
  const context = open(); await edit(); await addMaterial();
  let finish!: (response: Response) => void; context.options.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fill("Buscar materiales", "anterior"); await userEvent.click(screen.getByRole("button", { name: "Buscar" }));
  const empty = sheetOptionsFixture(); empty.serviceTypes = []; empty.materials.items = []; empty.materials.total = 0;
  context.options.mockImplementationOnce(async () => Response.json(empty)); fill("Buscar materiales", "nueva");
  await userEvent.click(screen.getByRole("button", { name: "Buscar" })); await screen.findByText(/0 materiales encontrados/);
  await act(async () => finish(Response.json(sheetOptionsFixture())));
  expect(screen.getByText(/0 materiales encontrados/)).toBeVisible(); expect(screen.queryByText(/Las opciones cambiaron/)).not.toBeInTheDocument();
  expect(screen.getByLabelText("Cantidad del material 102")).toHaveValue("1");
});
it("retries failed options without losing basics or writing automatically", async () => {
  const context = open(); context.options.mockRejectedValueOnce(new TypeError("offline")); await edit(); fill("Descripción del trabajo", "Conservar");
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar" })); await screen.findByRole("button", { name: "Agregar Tubo de prueba" });
  expect(screen.getByLabelText("Descripción del trabajo")).toHaveValue("Conservar"); expect(context.write).not.toHaveBeenCalled();
});

it("searches on Enter without saving edited work", async () => {
  const context = open(); await edit(); fill("Descripción del trabajo", "Cambios locales sin guardar");
  await userEvent.type(screen.getByLabelText("Buscar materiales"), "cable{Enter}");
  await waitFor(() => expect(context.fetcher.mock.calls.some(([url]) => String(url).includes("q=cable"))).toBe(true));
  expect(context.write).not.toHaveBeenCalled(); expect(screen.getByLabelText("Descripción del trabajo")).toHaveValue("Cambios locales sin guardar");
});
it("hides previous search candidates until the applied query settles", async () => {
  const context = open(); await edit(); fill("Buscar materiales", "primera");
  await userEvent.click(screen.getByRole("button", { name: "Buscar" })); await screen.findByRole("button", { name: "Agregar Cable de prueba" });
  let resolve!: (response: Response) => void; context.options.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  fill("Buscar materiales", "segunda"); await userEvent.click(screen.getByRole("button", { name: "Buscar" }));
  expect(screen.queryByRole("button", { name: "Agregar Cable de prueba" })).not.toBeInTheDocument();
  const empty = sheetOptionsFixture(); empty.serviceTypes = []; empty.materials.items = []; empty.materials.total = 0;
  await act(async () => resolve(Response.json(empty))); await screen.findByText(/0 materiales encontrados/); expect(context.write).not.toHaveBeenCalled();
});
