import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { setup, jobId } from "../../../tests/helpers/sheet-flow";
import { approvedSheetFixture, correctedSheetFixture } from "./testing/sheet-fixtures";

function start(options: Parameters<typeof setup>[0] = {}) {
  const context = setup(options); context.value = approvedSheetFixture(context.value); return context;
}
async function open() {
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  await userEvent.click(await screen.findByRole("button", { name: "Historial y correcciones" }));
  await screen.findByRole("heading", { name: "Historial de la hoja 71" });
}
async function confirm() { await userEvent.click(screen.getByRole("button", { name: "Crear corrección" })); await userEvent.click(screen.getByRole("button", { name: "Crear borrador de corrección" })); }
async function choose(name: string) { await userEvent.click(screen.getByRole("button", { name: /Versión a consultar/ })); await userEvent.click(screen.getByRole("option", { name })); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function offline() { await act(async () => window.dispatchEvent(new Event("offline"))); }
async function online() { await act(async () => window.dispatchEvent(new Event("online"))); }
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
it("confirms correction, preserves approved data and opens a new draft requiring new evidence", async () => {
  const context = start(), original = structuredClone(context.value); await open();
  await userEvent.click(screen.getByRole("button", { name: "Crear corrección" })); await userEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(context.correct).not.toHaveBeenCalled();
  await confirm(); expect(await screen.findByText(/Corrección creada: versión 2/)).toBeVisible();
  expect(context.value.currentVersion).toMatchObject({ replacesVersionId: 501, description: original.currentVersion.description, hours: original.currentVersion.hours, photoFileIds: [], signatureFileId: null });
  expect(context.write).not.toHaveBeenCalled(); expect(context.submit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Consultar borrador actual" }));
  expect(await screen.findByRole("form")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Revisar y enviar" })); expect(screen.getByRole("button", { name: "Enviar hoja" })).toBeDisabled();
  expect(screen.getByText("Faltan 3 fotos. Guardaste 0 de 3.")).toBeVisible(); expect(screen.getByText("Agrega y guarda la firma del cliente.")).toBeVisible();
});
it.each(["management", "supervisor"] as const)("keeps %s history read-only", async role => {
  const context = start({ role }); await open(); expect(screen.queryByRole("button", { name: "Crear corrección" })).not.toBeInTheDocument();
  expect(screen.getByRole("article", { name: "Detalle de versión 1" })).toBeVisible(); expect(context.correct).not.toHaveBeenCalled();
});
it("shows read-only hours and materials in Chilean format for supervision", async () => {
  const context = start({ role: "supervisor" });
  Object.assign(context.value.currentVersion, { hours: "1000.250", materials: [{ itemId: 102, unit: "M", quantity: "12.500" }] });
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  expect(await screen.findByText("1.000,25")).toBeVisible(); expect(screen.getByText("Cantidad: 12,5")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Historial y correcciones" }));
  const detail = within(await screen.findByRole("article", { name: "Detalle de versión 1" }));
  expect(detail.getByText("1.000,25")).toBeVisible(); expect(detail.getByText("Tubo de prueba · DEMO-002: 12,5 M")).toBeVisible();
});it("prevents a new correction on a closed job", async () => {
  const context = start({ closed: true }); await open(); expect(screen.getByRole("button", { name: "Crear corrección" })).toBeDisabled(); expect(context.correct).not.toHaveBeenCalled();
});
it("does not replace a current draft with another correction", async () => {
  const context = setup(); await open(); expect(screen.queryByRole("button", { name: "Crear corrección" })).not.toBeInTheDocument(); expect(context.correct).not.toHaveBeenCalled();
});
it("requires local work to be saved before opening history", async () => {
  setup(); await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  fireEvent.change(screen.getByLabelText("Horas trabajadas"), { target: { value: "1" } }); expect(screen.getByRole("button", { name: "Historial y correcciones" })).toBeDisabled();
});
it("reads the predecessor with its protected evidence and removes it immediately when selection changes", async () => {
  const context = start(), original = structuredClone(context.value); context.value = correctedSheetFixture(original); context.history.mockResolvedValue(Response.json(original.currentVersion));
  await open(); await choose("Versión 1 · Histórica"); expect(await screen.findByRole("article", { name: "Detalle de versión 1" })).toBeVisible();
  expect(screen.getByRole("link", { name: /Firma del cliente de versión 1/ })).toHaveAttribute("href", "/api/files/804/content");
  await choose("Versión 2 · Actual"); expect(screen.queryByRole("article", { name: "Detalle de versión 1" })).not.toBeInTheDocument(); expect(screen.getByText("0 fotos · Sin firma")).toBeVisible();
  const pending = deferred<Response>(); context.history.mockReturnValueOnce(pending.promise); await choose("Versión 1 · Histórica");
  expect(screen.queryByRole("article")).not.toBeInTheDocument(); await choose("Versión 2 · Actual");
  await act(async () => pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })));
  expect(screen.getByRole("article", { name: "Detalle de versión 2" })).toBeVisible(); expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument();
});
it("does not relabel a historical checklist using a different catalog version", async () => {
  const context = start(); context.value.currentVersion.checklistVersion = 8; await open();
  expect(screen.getByText(/La definición de este checklist no está disponible/)).toBeVisible(); expect(screen.getByText("safety: Completado")).toBeVisible();
});
it("retries a failed historical read without showing foreign evidence", async () => {
  const context = start(), original = structuredClone(context.value); context.value = correctedSheetFixture(original);
  context.history.mockResolvedValueOnce(Response.json({ ...original.currentVersion, sheetId: 999 })).mockResolvedValueOnce(Response.json(original.currentVersion));
  await open(); await choose("Versión 1 · Histórica"); expect(await screen.findByRole("button", { name: "Reintentar" })).toBeVisible(); expect(screen.queryByRole("link", { name: /Firma del cliente/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" })); expect(await screen.findByRole("article", { name: "Detalle de versión 1" })).toBeVisible();
});
it("retries an uncertain correction with the same key and never double-creates", async () => {
  const context = start(), original = structuredClone(context.value), pending = deferred<Response>(); context.correct.mockReturnValueOnce(pending.promise); await open(); await confirm();
  expect(screen.queryByRole("button", { name: "Crear corrección" })).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Reintentar misma corrección" })).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json({}, { status: 500 })));
  context.value = correctedSheetFixture(original); context.correct.mockResolvedValueOnce(Response.json(context.value, { status: 201, headers: { Location: "/api/service-sheets/71/versions/502" } }));
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar misma corrección" })); await screen.findByText(/Corrección creada: versión 2/);
  const calls = context.fetcher.mock.calls.filter(([input]) => String(input).endsWith("/corrections")); expect(calls).toHaveLength(2); expect(calls[1][1]?.headers).toEqual(calls[0][1]?.headers); expect(calls[1][1]?.body).toEqual(calls[0][1]?.body);
});
it.each(["VERSION_CONFLICT", "JOB_CLOSED", "SHEET_NOT_APPROVED", "IDEMPOTENCY_KEY_REUSED"])("requires confirmed readback after %s even on return", async code => {
  const context = start(); context.correct.mockResolvedValueOnce(Response.json({ code }, { status: 409 })); await open(); await confirm();
  await userEvent.click(await screen.findByRole("button", { name: "Volver a la hoja" })); expect(screen.getByRole("alertdialog", { name: "¿Consultar la hoja guardada?" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(screen.getByRole("button", { name: "Crear corrección" })).toBeDisabled();
  const pending = deferred<Response>(); context.read.mockReturnValueOnce(pending.promise); await userEvent.click(screen.getByRole("button", { name: "Volver a la hoja" })); await userEvent.click(screen.getByRole("button", { name: "Consultar hoja actual" }));
  await waitFor(() => expect(context.read).toHaveBeenCalledTimes(2)); expect(screen.queryByRole("button", { name: "Crear corrección" })).not.toBeInTheDocument(); expect(context.correct).toHaveBeenCalledOnce();
  await act(async () => pending.resolve(Response.json(context.value))); expect(await screen.findByRole("button", { name: "Historial y correcciones" })).toBeVisible();
});
it.each([401, 403, 404])("clears history and correction state after HTTP %s", async status => {
  const context = start(); context.correct.mockResolvedValueOnce(Response.json({ code: status === 401 ? "SESSION_REQUIRED" : status === 403 ? "FORBIDDEN" : "NOT_FOUND" }, { status }));
  await open(); await confirm(); await waitFor(() => expect(screen.queryByRole("region", { name: "Historial y correcciones" })).not.toBeInTheDocument());
});
it("hides open portals during revalidation and keeps an interrupted operation for explicit retry", async () => {
  const context = start(), pending = deferred<Response>(); await open(); await userEvent.click(screen.getByRole("button", { name: "Crear corrección" })); await offline(); expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  await online(); await screen.findByRole("button", { name: "Crear corrección" }); context.correct.mockReturnValueOnce(pending.promise); await confirm(); await offline();
  const first = context.fetcher.mock.calls.find(([input]) => String(input).endsWith("/corrections"))!; expect(first[1]?.signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))); await online();
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar misma corrección" })); await screen.findByText(/Corrección creada: versión 2/);
  const calls = context.fetcher.mock.calls.filter(([input]) => String(input).endsWith("/corrections")); expect(calls[1][1]?.headers).toEqual(first[1]?.headers);
});
it("aborts immediately on confirmed departure while the destination is loading", async () => {
  const destination = deferred<null>(), context = start({ homeLoader: () => destination.promise }), pending = deferred<Response>(); context.correct.mockReturnValueOnce(pending.promise); await open(); await confirm();
  await act(async () => { void context.router.navigate("/home"); }); await userEvent.click(screen.getByRole("button", { name: "Salir" }));
  const call = context.fetcher.mock.calls.find(([input]) => String(input).endsWith("/corrections"))!; expect(call[1]?.signal?.aborted).toBe(true); expect(context.router.state.navigation.state).toBe("loading");
  expect(screen.queryByRole("region", { name: "Historial y correcciones" })).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))); await act(async () => destination.resolve(null)); expect(await screen.findByRole("heading", { name: "Inicio" })).toBeVisible();
});
it("reads back a lost correction result instead of creating another version", async () => {
  const context = start(); context.correct.mockImplementationOnce(async () => { context.value = correctedSheetFixture(context.value); throw new TypeError("lost"); });
  await open(); await confirm(); await screen.findByRole("button", { name: "Reintentar misma corrección" });
  await userEvent.click(screen.getByRole("button", { name: "Volver a la hoja" })); await userEvent.click(screen.getByRole("button", { name: "Consultar hoja actual" }));
  expect(await screen.findByRole("form")).toBeVisible(); expect(context.correct).toHaveBeenCalledOnce();
});
it("allows an existing receipt replay after job closure but starts no new correction", async () => {
  const context = start(), original = structuredClone(context.value), receipt = correctedSheetFixture(original);
  context.correct.mockImplementationOnce(async () => { context.value = receipt; throw new TypeError("lost"); }); await open(); await confirm(); await screen.findByRole("button", { name: "Reintentar misma corrección" }); await offline();
  const fetcher = context.fetcher.getMockImplementation()!; context.fetcher.mockImplementation(async (input, init) => { const result = await fetcher(input, init); return new URL(String(input)).pathname === `/api/jobs/${jobId}` ? Response.json({ ...await result.json(), status: "finalizada" }) : result; });
  context.correct.mockResolvedValueOnce(Response.json(receipt, { status: 201, headers: { Location: "/api/service-sheets/71/versions/502" } })); await online(); await userEvent.click(await screen.findByRole("button", { name: "Reintentar misma corrección" })); await screen.findByText(/Corrección creada: versión 2/);
  expect(screen.queryByRole("button", { name: "Crear corrección" })).not.toBeInTheDocument();
});
it.each([401, 403, 404])("clears historical evidence when its read returns HTTP %s", async status => {
  const context = start(); context.value = correctedSheetFixture(context.value);
  context.history.mockResolvedValueOnce(Response.json({ code: status === 401 ? "SESSION_REQUIRED" : status === 403 ? "FORBIDDEN" : "NOT_FOUND" }, { status }));
  await open(); await choose("Versión 1 · Histórica"); await waitFor(() => expect(screen.queryByRole("region", { name: "Historial y correcciones" })).not.toBeInTheDocument());
});
it("keeps the original after a validation rejection without offering to edit signed materials", async () => {
  const context = start(), original = structuredClone(context.value); context.correct.mockResolvedValueOnce(Response.json({ code: "VALIDATION_FAILED", details: [{ field: "materials.0.itemId", code: "OUT_OF_RANGE" }] }, { status: 400 }));
  await open(); await confirm(); expect(await within(screen.getByRole("region", { name: "Historial y correcciones" })).findByRole("alert")).toHaveTextContent("materiales"); expect(context.value).toEqual(original);
  expect(screen.queryByRole("form")).not.toBeInTheDocument(); await userEvent.click(screen.getByRole("button", { name: "Volver a la hoja" })); expect(screen.queryByRole("form")).not.toBeInTheDocument(); expect(context.write).not.toHaveBeenCalled();
});
it("hides the selector and correction portals until delayed sheet revalidation finishes", async () => {
  const context = start(), pending = deferred<Response>(); await open(); await userEvent.click(screen.getByRole("button", { name: "Crear corrección" }));
  await offline(); context.read.mockReturnValueOnce(pending.promise); await online(); await waitFor(() => expect(context.read).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Conexión restablecida"); expect(screen.queryByRole("button", { name: /Versión a consultar/ })).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json(context.value))); expect(await screen.findByRole("button", { name: "Crear corrección" })).toBeEnabled(); expect(context.correct).not.toHaveBeenCalled();
});

it.each([401, 403, 404].flatMap(status => ["", "{broken", '{"code":"UNRECOGNIZED"}'].map(body => ({ status, body }))))("clears all protected history after noncanonical denial $status / $body", async ({ status, body }) => {
  const context = start(); context.correct.mockResolvedValueOnce(new Response(body, { status }));
  await open(); await confirm();
  await waitFor(() => expect(screen.queryByRole("region", { name: "Historial y correcciones" })).not.toBeInTheDocument());
  expect(screen.queryByRole("button", { name: "Reintentar misma corrección" })).not.toBeInTheDocument();
  expect(screen.queryByRole("article")).not.toBeInTheDocument(); expect(context.correct).toHaveBeenCalledOnce();
});
it.each([401, 403, 404].flatMap(status => ["", "{broken", '{"code":"UNRECOGNIZED"}'].map(body => ({ status, body }))))("clears historical selection after noncanonical read denial $status / $body", async ({ status, body }) => {
  const context = start(); context.value = correctedSheetFixture(context.value);
  context.history.mockResolvedValueOnce(new Response(body, { status }));
  await open(); await choose("Versión 1 · Histórica");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Historial y correcciones" })).not.toBeInTheDocument());
  expect(screen.queryByRole("article")).not.toBeInTheDocument(); expect(context.history).toHaveBeenCalledOnce();
});
