import { drawSignature as draw, stubSignatureCanvas } from "../../../tests/helpers/signature-canvas";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import JobRoute, { loader } from "../jobs/job-route";
import { createJobsMockFetch, createJobsMockHandler } from "../jobs/testing/job-mock";
import { createJobMockStore } from "../jobs/testing/job-store";
import { accountIds, createV1Seed, jobIds, type AccountRole } from "../jobs/testing/job.fixtures";
import type { StoredFile } from "../files/file";
import { sheetOptionsFixture } from "./testing/sheet-options-fixture";
import { approvedSheetFixture, readySheetFixture, sheetFixture, summaryFixture } from "./testing/sheet-fixtures";

const jobId = jobIds["OBR-001"], userId = accountIds["tecnico.demo"];
const photo = (id: number, patch: Partial<StoredFile> = {}): StoredFile => ({ id, jobId, sheetId: null, uploadedBy: userId,
  kind: "photo", slot: "before", contentType: "image/jpeg", byteSize: 100, checksumSha256: "a".repeat(64), createdAt: "2026-12-11T12:01:00Z", immutableAt: null, ...patch });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function setup(role: AccountRole = "technician", homeLoader?: () => Promise<null>) {
  const session: SessionView = { user: { id: userId, role, displayName: "Persona demo" }, idleExpiresAt: new Date(Date.now() + 1800000).toISOString(), expiresAt: new Date(Date.now() + 28800000).toISOString() };
  const store = createJobMockStore(createV1Seed()); const jobs = createJobsMockFetch(createJobsMockHandler({ store,
    allowedOrigin: window.location.origin, resolveActor: () => ({ role, accountId: userId }) }));
  let value = sheetFixture(); value.jobId = jobId; value.author.id = userId;
  let records = [photo(801), photo(802), photo(803), photo(804, { kind: "document", slot: "document", contentType: "application/pdf" }),
    photo(805, { uploadedBy: 999 }), photo(806, { sheetId: 500 }), photo(807, { sheetId: 501, immutableAt: "2026-12-11T12:02:00Z" })];
  const read = vi.fn(async () => Response.json(value));
  const fileRead = vi.fn(async (id: number) => records.some(file => file.id === id) ? Response.json(records.find(file => file.id === id)) : Response.json({ code: "NOT_FOUND" }, { status: 404 }));
  const evidence = vi.fn(async () => Response.json({ sheetId: value.id, versionId: value.currentVersionId, revision: value.version,
    photos: records.filter(file => value.currentVersion.photoFileIds.includes(file.id)), signature: records.find(file => file.id === value.currentVersion.signatureFileId) ?? null }));
  const list = vi.fn(async (offset: number) => Response.json({ items: records.slice(offset, offset + 20), total: records.length, limit: 20, offset }));
  const upload = vi.fn(async () => { const file = photo(900, { kind: "signature", slot: "signature", contentType: "image/png" }); records.push(file);
    return Response.json(file, { status: 201, headers: { Location: "/api/files/900" } }); });
  const write = vi.fn(async (init?: RequestInit) => {
    const { expectedVersion, ...patch } = JSON.parse(String(init?.body));
    if (expectedVersion !== value.version) return Response.json({ code: "VERSION_CONFLICT" }, { status: 409 });
    value = { ...value, version: value.version + 1, currentVersion: { ...value.currentVersion, ...patch } };
    records = records.map(file => value.currentVersion.photoFileIds.includes(file.id) || value.currentVersion.signatureFileId === file.id ? { ...file, sheetId: value.currentVersionId } : file);
    return Response.json(value);
  });
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(String(input));
    if (["/api/auth/session", "/api/auth/session/activity"].includes(url.pathname)) return Promise.resolve(Response.json(session));
    if (url.pathname === "/api/auth/logout") return Promise.resolve(new Response(null, { status: 204 }));
    if (url.pathname === "/api/files") return init?.method === "POST" ? upload() : list(Number(url.searchParams.get("offset")));
    if (/^\/api\/files\/\d+$/.test(url.pathname)) return fileRead(Number(url.pathname.split("/").at(-1)));
    if (url.pathname === "/api/service-sheet-options") return Promise.resolve(Response.json(sheetOptionsFixture()));
    if (url.pathname.endsWith("/service-sheets")) return Promise.resolve(Response.json({ items: [summaryFixture(value)], total: 1, limit: 20, offset: 0 }));
    if (url.pathname === `/api/service-sheets/71/versions/${value.currentVersionId}/evidence`) return evidence();
    if (url.pathname === "/api/service-sheets/71") return init?.method === "PATCH" ? write(init) : read();
    return jobs(input, init);
  }); vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{ Component: SessionBoundary, HydrateFallback: () => null, children: [
    { path: "jobs/:jobId?/:action?", Component: JobRoute, loader }, { path: "/", element: <h1>Inicio</h1>, loader: homeLoader },
  ] }], { initialEntries: [`/jobs/${jobId}/sheets`] });
  render(<main id="contenido"><RouterProvider router={router} /></main>);
  return { read, evidence, list, upload, write, fetcher, fileRead, session, router, store, get value() { return value; }, set value(next) { value = next; }, set records(next: StoredFile[]) { records = next; } };
}
async function open() { await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" })); await screen.findByText(/0 fotos seleccionadas/); }
async function pick(id = 801) { await userEvent.click(await screen.findByRole("checkbox", { name: `Foto ${id} · Antes` })); }
const save = () => userEvent.click(screen.getByRole("button", { name: "Guardar selección de evidencias" }));
async function offline() { await act(async () => window.dispatchEvent(new Event("offline"))); }
async function online() { await act(async () => window.dispatchEvent(new Event("online"))); }
beforeEach(stubSignatureCanvas);
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it("offers only compatible photos and saves incomplete selections with the logical revision", async () => {
  const { write } = setup(); await open();
  const checkbox = await screen.findByRole("checkbox", { name: "Foto 801 · Antes" });
  const row = checkbox.closest("li")!;
  const preview = within(row).getByRole("link", { name: /Ver foto 801/ });
  expect(preview).toHaveAttribute("target", "_blank");
  expect(preview.closest("label")).toBeNull();
  await userEvent.click(within(row).getByText("Foto 801 · Antes"));
  expect(checkbox).toBeChecked();
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  expect(screen.getByText("1 foto seleccionada")).toBeVisible();
  expect(screen.getByText("0 fotos guardadas en la hoja")).toBeVisible();
  await save(); await screen.findByText(/Selección de evidencias guardada/);
  expect(JSON.parse(String(write.mock.calls[0][0]?.body))).toEqual({ expectedVersion: 1, photoFileIds: [801], signatureFileId: null });
  expect(await screen.findByText("1 foto guardada en la hoja")).toBeVisible();
  expect(screen.getByText("1 foto seleccionada")).toBeVisible();
});
it("retains selection across file pages and can remove a previously selected photo", async () => {
  const context = setup(); context.records = Array.from({ length: 21 }, (_, i) => photo(801 + i)); await open(); await pick();
  await userEvent.click(screen.getByRole("button", { name: "Más fotos" })); await pick(821);
  expect(screen.getByText(/2 fotos seleccionadas/)).toBeVisible(); await userEvent.click(screen.getByRole("button", { name: "Quitar foto 801" }));
  await save(); await screen.findByText(/Selección de evidencias guardada/); expect(context.value.currentVersion.photoFileIds).toEqual([821]);
});
it("uploads a drawn PNG explicitly, then binds the confirmed file only when saving", async () => {
  const context = setup(); await open(); draw(); expect(screen.getByRole("button", { name: "Guardar selección de evidencias" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" })); await screen.findByText(/Firma almacenada, pendiente/);
  expect(context.write).not.toHaveBeenCalled(); expect(context.upload).toHaveBeenCalledOnce();
  const post = context.fetcher.mock.calls.find(([, init]) => init?.method === "POST" && init.body instanceof FormData)![1]!;
  expect((post.body as FormData).get("slot")).toBe("signature"); expect((post.body as FormData).get("jobId")).toBe(String(jobId)); expect((post.body as FormData).has("sheetId")).toBe(false);
  await save(); await screen.findByText("Firma guardada en la hoja."); expect(context.value.currentVersion.signatureFileId).toBe(900);
  await userEvent.click(screen.getByRole("button", { name: "Quitar firma de la selección" })); await save();
  await waitFor(() => expect(context.value.currentVersion.signatureFileId).toBeNull()); expect(context.upload).toHaveBeenCalledOnce();
});
it("retries an uncertain signature with identical bytes and UUID without binding prematurely", async () => {
  const context = setup(); context.upload.mockRejectedValueOnce(new TypeError("lost")); await open(); draw();
  await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" })); await userEvent.click(await screen.findByRole("button", { name: "Reintentar misma firma" }));
  await screen.findByText(/Firma almacenada, pendiente/);
  const posts = context.fetcher.mock.calls.filter(([, init]) => init?.method === "POST" && init.body instanceof FormData).map(([, init]) => init!.body as FormData);
  expect(posts).toHaveLength(2); expect(posts[1].get("uploadId")).toBe(posts[0].get("uploadId"));
  expect(await (posts[1].get("file") as Blob).text()).toBe(await (posts[0].get("file") as Blob).text()); expect(context.write).not.toHaveBeenCalled();
});
it("requires confirmation before abandoning an uncertain signature, without deleting server files", async () => {
  const context = setup(); context.upload.mockRejectedValueOnce(new TypeError("lost")); await open(); draw();
  await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" })); await userEvent.click(await screen.findByRole("button", { name: "Descartar firma pendiente" }));
  await userEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(screen.getByRole("button", { name: "Reintentar misma firma" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Descartar firma pendiente" })); await userEvent.click(screen.getByRole("button", { name: "Descartar trazo y envío" }));
  expect(screen.queryByRole("button", { name: "Reintentar misma firma" })).not.toBeInTheDocument(); expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeDisabled();
  expect(context.fetcher.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
});
it.each(["VERSION_CONFLICT", "FILE_IMMUTABLE", "JOB_CLOSED"])("locks writes until confirmed reload after %s", async code => {
  const context = setup(); context.write.mockResolvedValueOnce(Response.json({ code }, { status: 409 })); await open(); await pick(); await save();
  await screen.findByRole("button", { name: "Recargar y revisar" }); expect(screen.getByRole("button", { name: "Guardar selección de evidencias" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Recargar y revisar" })); await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.getByText(/1 foto seleccionada/)).toBeVisible(); expect(context.write).toHaveBeenCalledOnce();
});
it("retains selection but requires readback after a lost PATCH response", async () => {
  const context = setup(); context.write.mockRejectedValueOnce(new TypeError("lost")); await open(); await pick(); await save();
  await screen.findByRole("button", { name: "Recargar y revisar" }); expect(context.write).toHaveBeenCalledOnce(); expect(screen.getByText(/1 foto seleccionada/)).toBeVisible();
});
it.each([403, 404])("clears protected evidence after PATCH %s", async status => {
  const context = setup(); context.write.mockResolvedValueOnce(Response.json({ code: status === 403 ? "FORBIDDEN" : "NOT_FOUND" }, { status })); await open(); await pick(); await save();
  await waitFor(() => expect(screen.queryByRole("region", { name: "Fotos y firma de la hoja" })).not.toBeInTheDocument());
});
it("prevents entering evidence with unsaved work fields and restores the saved fields on return", async () => {
  setup(); await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  fireEvent.change(screen.getByLabelText("Horas trabajadas"), { target: { value: "2" } }); expect(screen.getByRole("button", { name: "Fotos y firma" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Guardar borrador" })); await screen.findByText("Borrador guardado.");
  await userEvent.click(screen.getByRole("button", { name: "Fotos y firma" })); await screen.findByText(/0 fotos seleccionadas/);
  await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" })); expect(screen.getByLabelText("Horas trabajadas")).toHaveValue("2.000");
});
it("shows available approved evidence and returns management to the sheet without draft prompts", async () => {
  const context = setup("management");
  context.value = approvedSheetFixture({ ...context.value, currentVersion: readySheetFixture().currentVersion });
  const protectedFile = { sheetId: 501, immutableAt: context.value.currentVersion.approvedAt };
  context.records = [
    photo(801, protectedFile),
    photo(803, protectedFile),
    photo(804, { ...protectedFile, kind: "signature", slot: "signature", contentType: "image/png" }),
  ];
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));

  const evidence = within(screen.getByRole("region", { name: "Fotos y firma de la hoja" }));
  expect(await evidence.findByRole("link", { name: /Ver foto 801/ })).toHaveAttribute("href", "/api/files/801/content");
  expect(evidence.getByRole("link", { name: /Ver firma 804/ })).toHaveAttribute("href", "/api/files/804/content");
  expect(evidence.getByRole("button", { name: "Volver a la hoja" })).toBeEnabled();
  expect(evidence.getByText("Versión 1 · Solo lectura")).toBeVisible();
  expect(evidence.getByText("2 fotos disponibles")).toBeVisible();
  expect(evidence.getByText("3 fotos guardadas en la hoja")).toBeVisible();
  expect(evidence.getByRole("list", { name: "Fotos disponibles" })).toBeVisible();
  expect(evidence.getByRole("alert")).toHaveTextContent("Fotos faltantes: 802.");
  expect(evidence.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(evidence.queryByLabelText("Área para dibujar la firma")).not.toBeInTheDocument();
  expect(evidence.queryByRole("button", { name: /Quitar|Guardar selección de evidencias/ })).not.toBeInTheDocument();
  expect(evidence.queryByText(/Para enviar se requieren/)).not.toBeInTheDocument();
  expect(evidence.queryByText(/Quitar una selección/)).not.toBeInTheDocument();

  await userEvent.click(evidence.getByRole("button", { name: "Volver a la hoja" }));
  expect(await screen.findByRole("region", { name: "Hoja de servicio 71" })).toBeVisible();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(context.write).not.toHaveBeenCalled();
});
it("keeps selections across suspension and hides an open discard dialog until revalidated", async () => {
  setup(); await open(); await pick(); await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" }));
  await offline(); expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(); await online();
  await screen.findByText(/1 foto seleccionada/); expect(screen.getByRole("checkbox", { name: "Foto 801 · Antes" })).toBeChecked();
});
it("aborts an upload on suspension, ignores its late 401, and preserves its explicit retry", async () => {
  const context = setup(), pending = deferred<Response>(); context.upload.mockReturnValueOnce(pending.promise); await open(); draw();
  await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" })); await offline();
  const post = context.fetcher.mock.calls.find(([, init]) => init?.method === "POST" && init.body instanceof FormData)![1]!; expect(post.signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))); await online();
  expect(await screen.findByRole("button", { name: "Reintentar misma firma" })).toBeEnabled(); expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument();
});
it("cancels a signature immediately on confirmed departure while the destination still loads", async () => {
  const destination = deferred<null>(), pending = deferred<Response>(), context = setup("technician", () => destination.promise);
  context.upload.mockReturnValueOnce(pending.promise); await open(); draw(); await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" }));
  await act(async () => { void context.router.navigate("/"); }); await userEvent.click(screen.getByRole("button", { name: "Salir" }));
  const post = context.fetcher.mock.calls.find(([, init]) => init?.method === "POST" && init.body instanceof FormData)![1]!; expect(post.signal?.aborted).toBe(true);
  expect(context.router.state.navigation.state).toBe("loading"); expect(screen.queryByLabelText("Área para dibujar la firma")).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))); await act(async () => destination.resolve(null));
  expect(await screen.findByRole("heading", { name: "Inicio" })).toBeVisible();
});
it("clears signature and selected photos when the session expires", async () => {
  const context = setup(); await open(); await pick(); context.upload.mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })); draw();
  await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" })); expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByLabelText("Área para dibujar la firma")).not.toBeInTheDocument();
});

it.each(["job", "author", "version", "kind"])("does not expose saved evidence with invalid %s metadata", async field => {
  const context = setup(); context.value.currentVersion.photoFileIds = [801];
  const patch: Partial<StoredFile> = field === "job" ? { jobId: jobId + 1 } : field === "author" ? { uploadedBy: 999 } : field === "version" ? { sheetId: 999 }
    : field === "kind" ? { kind: "signature" as const, slot: "signature" as const, contentType: "image/png" } : {};
  context.records = [photo(801, { sheetId: context.value.currentVersionId, ...patch })];
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await waitFor(() => expect(context.evidence).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText("Comprobando las evidencias guardadas…")).not.toBeInTheDocument());
  expect(screen.queryByRole("link", { name: "Ver foto 801 en otra pestaña" })).not.toBeInTheDocument();
  const saveButton = screen.queryByRole("button", { name: "Guardar selección de evidencias" });
  if (saveButton) expect(saveButton).toBeDisabled(); expect(context.write).not.toHaveBeenCalled();
});
it("keeps evidence and discard portals hidden until the resumed sheet read completes", async () => {
  const context = setup(), pending = deferred<Response>(); await open(); await pick();
  await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" })); await offline();
  context.read.mockReturnValueOnce(pending.promise); await online();
  await waitFor(() => expect(context.read).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Conexión restablecida");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json(context.value)));
  expect(await screen.findByRole("checkbox", { name: "Foto 801 · Antes" })).toBeChecked();
});
it("locks local evidence when another revision is read after resuming", async () => {
  const context = setup(); await open(); await pick(); await offline();
  context.value = { ...context.value, version: 2 }; await online();
  await screen.findByText("La hoja cambió. Recarga y revisa antes de guardar evidencias.");
  expect(screen.getByRole("button", { name: "Guardar selección de evidencias" })).toBeDisabled(); expect(context.write).not.toHaveBeenCalled();
});
it("preserves selection on cancelled local return and discards it only after confirmation", async () => {
  const context = setup(); await open(); await pick();
  await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" })); await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.getByRole("checkbox", { name: "Foto 801 · Antes" })).toBeChecked();
  await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" })); await userEvent.click(screen.getByRole("button", { name: "Volver sin conservar selección" }));
  expect(await screen.findByRole("button", { name: "Fotos y firma" })).toBeEnabled(); expect(context.write).not.toHaveBeenCalled();
});

it("hides the previous photo page while the next page is delayed", async () => {
  const context = setup(), pending = deferred<Response>(); context.records = Array.from({ length: 21 }, (_, i) => photo(801 + i));
  await open(); await pick(); context.list.mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: "Más fotos" }));
  expect(screen.queryByRole("checkbox", { name: "Foto 801 · Antes" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Quitar foto 801" })).toBeVisible();
  await act(async () => pending.resolve(Response.json({ items: [photo(821)], total: 21, limit: 20, offset: 20 })));
  expect(await screen.findByRole("checkbox", { name: "Foto 821 · Antes" })).toBeVisible();
});

it("loads three saved photos and a signature in one grouped request without individual metadata reads", async () => {
  const context = setup(); context.value.currentVersion.photoFileIds = [801, 802, 803]; context.value.currentVersion.signatureFileId = 900;
  context.records = [801, 802, 803].map(id => photo(id, { sheetId: 501 })).concat(photo(900, { sheetId: 501, kind: "signature", slot: "signature", contentType: "image/png" }));
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await screen.findByText("Firma guardada en la hoja."); expect(screen.getByText(/3 fotos seleccionadas/)).toBeVisible();
  expect(context.evidence).toHaveBeenCalledOnce(); expect(context.fileRead).not.toHaveBeenCalled();
});
it("explains missing saved files and lets the author explicitly save the remaining selection", async () => {
  const context = setup(); context.value.currentVersion.photoFileIds = [801, 802]; context.value.currentVersion.signatureFileId = 900;
  context.records = [photo(802, { sheetId: 501 })];
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Fotos faltantes: 801. Falta la firma guardada.");
  expect(screen.queryByRole("button", { name: "Quitar foto 801" })).not.toBeInTheDocument(); expect(context.write).not.toHaveBeenCalled();
  await save(); await screen.findByText(/Selección de evidencias guardada/); expect(context.value.currentVersion.photoFileIds).toEqual([802]); expect(context.value.currentVersion.signatureFileId).toBeNull();
});
it.each(["reload", "back"])("requires confirmed parent readback on revision mismatch through %s", async route => {
  const context = setup(); context.evidence.mockResolvedValueOnce(Response.json({ sheetId: 71, versionId: 501, revision: 2, photos: [], signature: null }));
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await screen.findByRole("button", { name: "Recargar y revisar" }); expect(screen.getByRole("button", { name: "Guardar selección de evidencias" })).toBeDisabled();
  const trigger = route === "reload" ? "Recargar y revisar" : "Volver al borrador", confirm = route === "reload" ? "Descartar cambios y recargar" : "Volver sin conservar selección";
  await userEvent.click(screen.getByRole("button", { name: trigger })); await userEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(context.read).toHaveBeenCalledOnce();
  const pending = deferred<Response>(); context.read.mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: trigger })); await userEvent.click(screen.getByRole("button", { name: confirm }));
  await waitFor(() => expect(context.read).toHaveBeenCalledTimes(2)); expect(screen.queryByRole("form")).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json(context.value))); expect(await screen.findByRole("form")).toBeVisible(); expect(context.write).not.toHaveBeenCalled();
});
it.each([401, 403, 404])("clears protected evidence after grouped GET %s without a canonical body", async status => {
  const context = setup(); context.evidence.mockResolvedValueOnce(new Response("invalid", { status }));
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Fotos y firma de la hoja" })).not.toBeInTheDocument()); expect(context.fileRead).not.toHaveBeenCalled();
});
it("retries a grouped metadata failure without loading individual files", async () => {
  const context = setup(); context.evidence.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar" })); await screen.findByText(/0 fotos seleccionadas/);
  expect(context.evidence).toHaveBeenCalledTimes(2); expect(context.fileRead).not.toHaveBeenCalled();
});
it("ignores a late grouped 401 after leaving evidence", async () => {
  const context = setup(), pending = deferred<Response>(); context.evidence.mockReturnValueOnce(pending.promise);
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await waitFor(() => expect(context.evidence).toHaveBeenCalledOnce());
  const call = context.fetcher.mock.calls.find(([input]) => String(input).endsWith("/evidence"))!;
  await userEvent.click(screen.getByRole("button", { name: "Volver al borrador" })); expect(call[1]?.signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({}, { status: 401 }))); expect(await screen.findByRole("form")).toBeVisible(); expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument();
});

it("removes deleted saved evidence on revalidation while preserving an unsaved choice", async () => {
  const context = setup(); context.value.currentVersion.photoFileIds = [801]; context.records = [photo(801, { sheetId: 501 }), photo(802)];
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" })); await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await screen.findByRole("button", { name: "Quitar foto 801" }); await pick(802); await offline(); context.records = [photo(802)]; await online();
  await screen.findByText(/Fotos faltantes: 801/); expect(screen.queryByRole("button", { name: "Quitar foto 801" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Quitar foto 802" })).toBeVisible(); await save(); await screen.findByText(/Selección de evidencias guardada/);
  expect(context.value.currentVersion.photoFileIds).toEqual([802]);
});
