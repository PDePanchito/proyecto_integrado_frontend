import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { previewClients } from "../../../examples/jobs/clients";
import { fieldControl, fillField as fill } from "../../../tests/date-fields";
import { SessionBoundary } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import JobRoute, { loader, shouldRevalidate } from "./job-route";
import { createJobsMockFetch, createJobsMockHandler } from "./testing/job-mock";
import { createJobMockStore } from "./testing/job-store";
import { accountIds, clientIds, createV1Seed, jobIds, type AccountRole } from "./testing/job.fixtures";

const jobId = jobIds["OBR-001"];
const actor = { role: "management" as const, accountId: accountIds["gerencia.demo"] };
function open({ role = "management", mode = "edit", id = jobId, boundary = false, seed = createV1Seed() }: {
  role?: AccountRole; mode?: "edit" | "team" | "detail"; id?: number; boundary?: boolean; seed?: ReturnType<typeof createV1Seed>;
} = {}) {
  const session: SessionView = { user: { id: actor.accountId, role, displayName: "Persona demo" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), expiresAt: new Date(Date.now() + 28_800_000).toISOString() };
  const store = createJobMockStore(seed);
  const mock = createJobsMockFetch(createJobsMockHandler({ store, allowedOrigin: window.location.origin,
    resolveActor: () => ({ ...actor, role }) }));
  const write = vi.fn<typeof fetch>(mock);
  const read = vi.fn<typeof fetch>(mock);
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/auth/session") return Promise.resolve(Response.json(session));
    if (url.pathname === "/api/clients") return Promise.resolve(previewClients(new Request(input, init), role));
    return ["PATCH", "PUT"].includes(init?.method ?? "") ? write(input, init) : read(input, init);
  });
  vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{ path: "/", element: boundary ? <SessionBoundary /> : <Outlet context={session} />,
    children: [{ path: "jobs/:jobId?/:action?", Component: JobRoute, loader, shouldRevalidate },
      { index: true, element: <p>Inicio</p> }, { path: "agenda", element: <p>Agenda de prueba</p> }], HydrateFallback: () => null,
  }], { initialEntries: [{ pathname: `/jobs/${id}${mode === "detail" ? "" : `/${mode}`}`, state: { agendaSearch: "?status=en_proceso" } }] });
  return { router, fetcher, read, write, mock, store, ...render(<main id="contenido"><RouterProvider router={router} /></main>) };
}
const editor = (mode = "edit") => screen.findByRole("form", { name: mode === "edit" ? "Editar datos de obra" : "Cambiar equipo de obra" });
const submit = (mode = "edit") => fireEvent.submit(screen.getByRole("form", { name: mode === "edit" ? "Editar datos de obra" : "Cambiar equipo de obra" }));
const saved = (mode = "edit") => screen.findByText(mode === "edit" ? "Datos de la obra guardados." : "Equipo de la obra guardado.");
const payload = (write: ReturnType<typeof open>["write"], index = 0) => JSON.parse(String(write.mock.calls[index][1]?.body));
async function reload(waitForForm = true) {
  fireEvent.click(await screen.findByRole("button", { name: "Recargar y revisar" }));
  fireEvent.click(await screen.findByRole("button", { name: "Descartar borrador y recargar" }));
  if (waitForForm) await editor();
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });

it.each((["finance", "warehouse", "supervisor", "technician", "reader"] as const).flatMap(role =>
  (["edit", "team"] as const).map(mode => ({ role, mode }))))("denies $role direct $mode access without fetching", async options => {
  const { fetcher } = open(options);
  expect(await screen.findByRole("heading", { name: "Acceso restringido" })).toBeVisible(); expect(fetcher).not.toHaveBeenCalled();
});

it("patches only changed metadata, clears description and chains the returned version", async () => {
  const seed = createV1Seed(); seed.jobs[0].description = "Descripción anterior";
  const { write, router } = open({ seed }); await editor();
  expect(screen.queryByLabelText("Código de obra")).not.toBeInTheDocument(); expect(screen.queryByLabelText("Estado")).not.toBeInTheDocument();
  fill("Nombre de obra", "  Nueva denominación  "); fill("Descripción (opcional)", "   "); submit(); await saved();
  expect(payload(write)).toEqual({ version: 1, name: "Nueva denominación", description: null });
  fill("Ubicación", "Ubicación actualizada"); submit(); await saved();
  expect(payload(write, 1)).toEqual({ version: 2, location: "Ubicación actualizada" });
  // Allow the completed save and router blocker effects to settle before the next interaction.
  await userEvent.click(screen.getByRole("button", { name: "Volver a la obra" }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(await screen.findByRole("heading", { name: "Datos de la obra" })).toBeVisible();
  expect(screen.getByText("Nueva denominación")).toBeVisible(); expect(screen.getByText("Ubicación actualizada")).toBeVisible();
  expect(router.state.location.pathname).toBe(`/jobs/${jobId}`);
  expect(screen.getByRole("link", { name: "Volver a la agenda" })).toHaveAttribute("href", "/agenda?status=en_proceso");
});

it("replaces the full team, removes all technicians and chains a metadata save", async () => {
  const { write } = open({ mode: "team" }); await editor("team");
  fireEvent.click(await screen.findByRole("button", { name: "Supervisor Demo Dos" }));
  expect(screen.getByText("1 técnico seleccionado")).toBeVisible();
  expect(screen.queryByText(/La obra no aparecerá en Mi jornada/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Quitar Técnica de prueba" }));
  expect(screen.getByText(/La obra no aparecerá en Mi jornada/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Guardar equipo" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Guardar equipo" })).toHaveClass("min-h-11");
  submit("team"); await saved("team");
  expect(payload(write)).toEqual({ version: 1, supervisorId: accountIds["supervisor2.demo"], technicianIds: [] });
  expect(new URL(String(write.mock.calls[0][0])).pathname).toBe(`/api/jobs/${jobId}/assignments`);
  await userEvent.click(screen.getByRole("button", { name: "Volver a la obra" }));
  expect(await screen.findByRole("button", { name: "Cambiar equipo" })).toHaveClass("min-h-11");
  fireEvent.click(await screen.findByRole("button", { name: "Editar datos" })); await editor();
  fill("Nombre de obra", "Obra reasignada"); submit(); await saved(); expect(payload(write, 1)).toEqual({ version: 2, name: "Obra reasignada" });
});

it("keeps a locked-client draft correctable", async () => {
  const { write } = open(); await editor();
  fireEvent.click(await screen.findByRole("button", { name: "Frutícola Valle Itata Demo Ltda. · 88888888-8" })); submit();
  expect(await screen.findAllByText("No puedes cambiar el cliente porque la obra tiene registros asociados.")).not.toHaveLength(0);
  expect(screen.getByRole("button", { name: "Guardar datos" })).toBeEnabled();
  expect(screen.getByRole("list", { name: "Selección de cliente" })).toHaveTextContent("Frutícola Valle Itata");
  fireEvent.click(screen.getByRole("button", { name: "Agrícola Los Aromos Demo SpA · 77777777-7" }));
  fill("Ubicación", "Cambio permitido"); submit(); await saved(); expect(payload(write, 1)).toEqual({ version: 1, location: "Cambio permitido" });
});

it("persists a client change before operational references exist", async () => {
  const { write } = open({ id: jobIds["OBR-002"] }); await editor();
  fireEvent.click(await screen.findByRole("button", { name: "Agrícola Los Aromos Demo SpA · 77777777-7" }));
  submit(); await saved(); expect(payload(write)).toEqual({ version: 1, clientId: clientIds["CLI-01"] });
});

it.each([
  ["Nombre de obra", " "], ["Nombre de obra", "x".repeat(201)], ["Ubicación", "x".repeat(501)],
  ["Descripción (opcional)", "x".repeat(501)], ["Inicio planificado", ""], ["Término planificado", "2026-11-22"],
].flatMap(([label, value]) => ["desktop", "iOS"].map(platform => ({ label, value, platform }))))("rejects invalid $label before transport ($platform)", async ({ label, value, platform }) => {
  if (platform === "iOS") vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
  const { write } = open(); await editor(); fill(label, value); submit();
  expect(fieldControl(label)).toHaveAttribute("aria-invalid", "true"); expect(fieldControl(label)).toHaveFocus(); expect(write).not.toHaveBeenCalled();
});

it.each([
  ["2026-01-31", "month", "02", "2026-02-28"],
  ["2026-03-31", "month", "04", "2026-04-30"],
  ["2028-02-29", "year", "2027", "2027-02-28"],
  ["2000-02-29", "year", "1900", "1900-02-28"],
].flatMap(([initial, type, text, corrected]) => ["desktop", "iOS"].map(platform => ({ initial, type, text, corrected, platform }))))(
  "blocks impossible visible $initial edits and saves only the corrected date ($platform)", async ({ initial, type, text, corrected, platform }) => {
    if (platform === "iOS") vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
    const seed = createV1Seed(); seed.jobs[0].startDate = "1800-01-01"; seed.jobs[0].endDate = initial;
    const { write } = open({ seed }); await editor();
    const field = screen.getByRole("group", { name: "Término planificado" });
    const segment = field.querySelector<HTMLElement>(`[data-type="${type}"]`)!;
    fireEvent.focus(segment);
    for (let i = 0; i < 4; i++) fireEvent.keyDown(segment, { key: "Backspace" });
    for (const key of text) fireEvent(segment, new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: key }));
    expect(field.querySelector(`[data-type="${type}"]`)).toHaveTextContent(String(Number(text)));
    expect(field.querySelector('[data-type="day"]')).toHaveTextContent(initial.slice(-2));
    submit();
    expect(write).not.toHaveBeenCalled(); expect(fieldControl("Término planificado")).toHaveFocus();
    expect(fieldControl("Término planificado")).toHaveAttribute("aria-invalid", "true");
    fill("Término planificado", corrected); submit(); await saved();
    expect(write).toHaveBeenCalledOnce(); expect(payload(write)).toEqual({ version: 1, endDate: corrected });
  },
);

it.each(["desktop", "iOS"])("rejects a partial date and preserves unrelated draft changes (%s)", async platform => {
  if (platform === "iOS") vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
  const { write } = open(); await editor(); fill("Nombre de obra", "Borrador con fecha parcial");
  const month = screen.getByRole("group", { name: "Inicio planificado" }).querySelector<HTMLElement>('[data-type="month"]')!;
  fireEvent.focus(month);
  for (let i = 0; i < 4; i++) fireEvent.keyDown(month, { key: "Backspace" });
  submit();
  expect(write).not.toHaveBeenCalled(); expect(fieldControl("Inicio planificado")).toHaveFocus();
  expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Borrador con fecha parcial");
  fill("Inicio planificado", "2026-11-23"); submit(); await saved();
  expect(payload(write)).toEqual({ version: 1, name: "Borrador con fecha parcial" });
});

it("keeps HeroUI calendar dates inclusive and rejects a missing client", async () => {
  const { write } = open(); await editor(); fill("Término planificado", "2026-11-23"); submit(); await saved();
  expect(payload(write)).toEqual({ version: 1, endDate: "2026-11-23" });
  fireEvent.click(screen.getByRole("button", { name: "Quitar Agrícola Los Aromos Demo SpA" }));
  expect(screen.getByRole("button", { name: "Guardar datos" })).toBeDisabled(); submit(); expect(write).toHaveBeenCalledOnce();
});

it("preserves conflict draft, blocks resubmission and explicitly reloads the current version", async () => {
  const { write, store } = open(); await editor(); store.updateJob(actor, jobId, { version: 1, name: "Cambio de otra persona" });
  fill("Nombre de obra", "Mi borrador"); submit(); await screen.findByRole("button", { name: "Recargar y revisar" });
  expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Mi borrador");
  expect(screen.getByRole("button", { name: "Guardar datos" })).toBeDisabled(); submit(); expect(write).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Recargar y revisar" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Recargar la obra" });
  expect(within(dialog).getByText(/Se descartará el borrador/)).toBeVisible();
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  await waitFor(() => expect(screen.getByRole("button", { name: "Recargar y revisar" })).toHaveFocus());
  expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Mi borrador");
  await reload(); expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Cambio de otra persona");
  fill("Nombre de obra", "Cambio revisado"); submit(); await saved(); expect(payload(write, 1).version).toBe(2);
});

it("deduplicates concurrent submissions and refetches a lost success instead of replaying", async () => {
  const { write, mock } = open(); await editor(); fill("Nombre de obra", "Guardada sin respuesta");
  let release!: () => void;
  write.mockImplementationOnce(async (input, init) => {
    const gate = new Promise<void>(resolve => { release = resolve; }); await mock(input, init); await gate; throw new TypeError("Synthetic lost response");
  });
  submit(); submit(); expect(write).toHaveBeenCalledOnce(); expect(screen.getByLabelText("Nombre de obra")).toBeDisabled();
  await act(async () => { release(); }); await reload();
  expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Guardada sin respuesta"); expect(write).toHaveBeenCalledOnce();
  fill("Nombre de obra", "Siguiente cambio"); submit(); await saved(); expect(payload(write, 1).version).toBe(2);
});

it.each([500, 502, 503, 504])("requires review after uncertain HTTP %s", async status => {
  const { write } = open(); await editor(); fill("Nombre de obra", "Cambio incierto");
  write.mockResolvedValueOnce(Response.json({ code: "INTERNAL_ERROR" }, { status })); submit();
  await screen.findByRole("button", { name: "Recargar y revisar" });
  expect(screen.getByRole("button", { name: "Guardar datos" })).toBeDisabled(); submit(); expect(write).toHaveBeenCalledOnce();
});

it("requires refresh after timeout and an invalid success receipt", async () => {
  const { write } = open(); await editor(); fill("Nombre de obra", "Cambio incierto");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); write.mockReturnValueOnce(new Promise(() => {})); submit();
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(screen.getByRole("button", { name: "Recargar y revisar" })).toBeEnabled(); expect(write.mock.calls[0][1]?.signal?.aborted).toBe(true);
  vi.useRealTimers(); await reload(); fill("Nombre de obra", "Otro intento");
  write.mockResolvedValueOnce(Response.json({ id: jobId })); submit(); await screen.findByRole("button", { name: "Recargar y revisar" });
  expect(screen.queryByText("Datos de la obra guardados.")).not.toBeInTheDocument();
});

it.each(["edit", "team"] as const)("does not mount %s controls for a closed job", async mode => {
  const { fetcher } = open({ mode, id: jobIds["OBR-003"] }); expect(await screen.findByText(/Esta obra está finalizada/)).toBeVisible();
  expect(screen.queryByRole("form")).not.toBeInTheDocument(); expect(fetcher).toHaveBeenCalledOnce();
});

it("detects closure after loading without a version bump", async () => {
  const { store, write } = open(); await editor(); store.fixtures.closeJob(jobId, "2026-12-10T12:00:00.000Z");
  fill("Nombre de obra", "Cambio tardío"); submit(); await reload(false);
  expect(await screen.findByText(/Esta obra está finalizada/)).toBeVisible(); expect(screen.queryByRole("form")).not.toBeInTheDocument(); expect(write).toHaveBeenCalledOnce();
});

it("allows metadata edits with inactive members but requires replacing them for team writes", async () => {
  const seed = createV1Seed(); seed.accounts.find(item => item.id === accountIds["supervisor.demo"])!.isActive = false;
  const { router, write } = open({ seed }); await editor(); fill("Nombre de obra", "Mantiene historial"); submit(); await saved();
  await act(() => router.navigate(`/jobs/${jobId}/team`)); await editor("team");
  expect(screen.getByText(/Reemplaza o quita las cuentas inactivas/)).toBeVisible(); expect(screen.getByRole("button", { name: "Guardar equipo" })).toBeDisabled();
  submit("team"); expect(write).toHaveBeenCalledOnce();
  fireEvent.click(await screen.findByRole("button", { name: "Supervisor Demo Dos" })); submit("team"); await saved("team"); expect(payload(write, 1).version).toBe(2);
});

it("retains the full team on eligibility rejection and lets the user remove the rejected member", async () => {
  const { write } = open({ mode: "team" }); await editor("team"); fireEvent.click(await screen.findByRole("button", { name: "Técnico Demo Dos" }));
  write.mockResolvedValueOnce(Response.json({ code: "VALIDATION_FAILED", details: [{ field: "technicianIds.1", code: "OUT_OF_RANGE" }] }, { status: 400 }));
  submit("team"); expect(await screen.findByText("Selecciona una cuenta activa del perfil indicado.")).toBeVisible();
  expect(screen.getByRole("list", { name: "Selección de técnicos (opcional)" })).toHaveTextContent("Técnico Demo Dos");
  fireEvent.click(screen.getByRole("button", { name: "Quitar Técnico Demo Dos" })); fireEvent.click(screen.getByRole("button", { name: "Supervisor Demo Dos" }));
  submit("team"); await saved("team"); expect(payload(write, 1).technicianIds).toEqual([accountIds["tecnico.demo"]]);
});

it.each([403, 404])("hides editable record after HTTP %s", async status => {
  const { write } = open(); await editor(); fill("Nombre de obra", "No debe quedar visible");
  write.mockResolvedValueOnce(Response.json({ code: status === 403 ? "FORBIDDEN" : "NOT_FOUND" }, { status })); submit();
  await screen.findByRole("alert"); expect(screen.queryByLabelText("Nombre de obra")).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Guardar datos" })).not.toBeInTheDocument();
});

it("removes the editor through the real session boundary on 401", async () => {
  const { write } = open({ boundary: true }); await editor(); fill("Nombre de obra", "Borrador privado");
  write.mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })); submit();
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible(); expect(screen.queryByDisplayValue("Borrador privado")).not.toBeInTheDocument();
});

it("confirms leaving with HeroUI and preserves the draft on Escape and hash navigation", async () => {
  const { router } = open(); await editor(); fill("Nombre de obra", "Borrador pendiente");
  await act(() => router.navigate(`#contenido`)); expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Borrador pendiente");
  await userEvent.click(screen.getByRole("button", { name: "Volver a la obra" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Salir de la edición" });
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()); expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Borrador pendiente");
  await waitFor(() => expect(screen.getByRole("button", { name: "Volver a la obra" })).toHaveFocus());
  fireEvent.click(screen.getByRole("button", { name: "Volver a la obra" })); fireEvent.click(await screen.findByRole("button", { name: "Salir sin conservar el borrador" }));
  expect(await screen.findByRole("heading", { name: "Datos de la obra" })).toBeVisible();
});

it.each(["edit", "team"] as const)("does not send an unchanged %s form", async mode => {
  const { write } = open({ mode }); await editor(mode); submit(mode);
  expect(screen.getByText("No hay cambios para guardar.")).toBeVisible(); expect(write).not.toHaveBeenCalled();
});

it("requires a supervisor and prevents selecting the same technician twice", async () => {
  const { write } = open({ mode: "team" }); await editor("team");
  expect(await screen.findByRole("button", { name: "Técnica de prueba" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Quitar Supervisora Demo Uno" }));
  expect(screen.getByRole("button", { name: "Guardar equipo" })).toBeDisabled(); submit("team");
  expect(write).not.toHaveBeenCalled();
});

it("blocks a stale team replacement until reload", async () => {
  const { store, write } = open({ mode: "team" }); await editor("team");
  store.updateJob(actor, jobId, { version: 1, location: "Cambio concurrente" });
  fireEvent.click(await screen.findByRole("button", { name: "Supervisor Demo Dos" })); submit("team");
  await screen.findByRole("button", { name: "Recargar y revisar" });
  expect(screen.getByRole("button", { name: "Guardar equipo" })).toBeDisabled(); submit("team"); expect(write).toHaveBeenCalledOnce();
  expect(screen.getByRole("list", { name: "Selección de supervisor" })).toHaveTextContent("Supervisor Demo Dos");
});

it("preserves a draft through offline session suspension and verification", async () => {
  open({ boundary: true }); await editor(); fill("Nombre de obra", "Borrador sin conexión");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  expect(screen.queryByRole("button", { name: "Guardar datos" })).not.toBeInTheDocument();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  await editor(); expect(screen.getByLabelText("Nombre de obra")).toHaveValue("Borrador sin conexión");
});

it("warns on browser unload only while changes remain unsaved", async () => {
  open(); await editor();
  const clean = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(clean); expect(clean.defaultPrevented).toBe(false);
  fill("Nombre de obra", "Cambio pendiente");
  const dirty = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(dirty); expect(dirty.defaultPrevented).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: "Guardar datos" })); await saved();
  const stored = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(stored); expect(stored.defaultPrevented).toBe(false);
});

it("aborts a write on confirmed departure and ignores its late 401", async () => {
  const { write, router } = open({ boundary: true }); await editor(); fill("Nombre de obra", "Envío abandonado");
  let release!: (response: Response) => void;
  write.mockReturnValueOnce(new Promise(resolve => { release = resolve; })); submit();
  fireEvent.click(screen.getByRole("button", { name: "Volver a la obra" }));
  fireEvent.click(await screen.findByRole("button", { name: "Salir sin conservar el borrador" }));
  await screen.findByRole("heading", { name: "Datos de la obra" }); expect(write.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async () => { release(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })); });
  expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument(); expect(router.state.location.pathname).toBe(`/jobs/${jobId}`);
});

it.each(["finance", "reader"] as const)("does not expose mutation actions on %s detail", async role => {
  open({ role, mode: "detail" }); await screen.findByRole("heading", { name: "Datos de la obra" });
  expect(screen.queryByRole("button", { name: "Editar datos" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cambiar equipo" })).not.toBeInTheDocument();
});

it("recovers a failed initial detail read without mounting stale edit controls", async () => {
  const { read } = open(); read.mockResolvedValueOnce(Response.json({ code: "INTERNAL_ERROR" }, { status: 500 }));
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar" })); await editor();
  expect(screen.getByLabelText("Nombre de obra")).toHaveValue(createV1Seed().jobs[0].name);
});
