import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JobFiles } from "./job-files";
import type { StoredFile } from "./file";
import type { JobReadRole } from "../jobs/job";
import { SessionBoundary } from "../auth/session-boundary";

const stored: StoredFile = { id: 31, kind: "photo", slot: "before", jobId: 7, sheetId: null, contentType: "image/jpeg",
  byteSize: 1024, checksumSha256: "a".repeat(64), uploadedBy: 9, createdAt: "2026-12-10T12:00:00Z", immutableAt: null };
const photo = () => new File(["synthetic photo"], "foto-demo.png", { type: "image/png" });
function setup(items: StoredFile[] = [], role: JobReadRole = "technician", closed = false, boundary = false) {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/auth/session") return Response.json({ user: { id: 9, role, displayName: "Persona demo" },
      idleExpiresAt: new Date(Date.now() + 1800000).toISOString(), expiresAt: new Date(Date.now() + 28000000).toISOString() });
    if (url.pathname === "/api/files" && init?.method === "POST") {
      const form = init.body as FormData;
      const slot = form.get("slot") as StoredFile["slot"];
      const file = { ...stored, slot, kind: slot === "document" ? "document" : "photo", contentType: slot === "document" ? "application/pdf" : "image/jpeg" } as StoredFile;
      items = [file];
      return Response.json(file, { status: 201, headers: { Location: "/api/files/31" } });
    }
    if (init?.method === "DELETE") { items = items.filter(file => url.pathname !== `/api/files/${file.id}`); return new Response(null, { status: 204 }); }
    const offset = Number(url.searchParams.get("offset"));
    return Response.json({ items: items.slice(offset, offset + 20), total: items.length, limit: 20, offset });
  });
  vi.stubGlobal("fetch", fetcher);
  const element = <JobFiles jobId={7} userId={9} role={role} closed={closed} />;
  const children = [{ path: "files", element }, { path: "/", element: <h1>Inicio</h1> }];
  const router = createMemoryRouter(boundary ? [{ Component: SessionBoundary, children }] : children, { initialEntries: ["/files"] });
  return { ...render(<RouterProvider router={router} />), fetcher, router };
}
function select(file = photo()) {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { resolve, promise };
}
beforeEach(() => {
  vi.stubGlobal("URL", URL);
  URL.createObjectURL = vi.fn(() => "blob:synthetic-preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("shows empty, selection preview and confirmed storage, then refreshes the list", async () => {
  const { fetcher } = setup();
  expect(await screen.findByText("Sin archivos en esta página")).toBeVisible();
  select();
  expect(screen.getByAltText("Vista previa local de la foto seleccionada")).toHaveAttribute("src", "blob:synthetic-preview");
  expect(screen.getByText("La selección todavía no está guardada.")).toBeVisible();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  expect(await screen.findByText("Archivo almacenado correctamente en la obra.")).toBeVisible();
  expect(await screen.findByRole("link", { name: "Abrir imagen 31 en otra pestaña" })).toHaveAttribute("href", "/api/files/31/content");
  expect(screen.queryByAltText("Vista previa local de la foto seleccionada")).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:synthetic-preview");
});
it.each(["Durante", "Después", "Documento"])("captures the selected %s slot and file without uploading a signature", async label => {
  const { fetcher } = setup();
  await screen.findByText("Sin archivos en esta página");
  await userEvent.click(screen.getByRole("radio", { name: label }));
  select(label === "Documento" ? new File(["%PDF-demo"], "demo.pdf", { type: "application/pdf" }) : photo());
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  await screen.findByText("Archivo almacenado correctamente en la obra.");
  const body = fetcher.mock.calls.find(([, init]) => init?.method === "POST")![1]!.body as FormData;
  expect(body.get("slot")).toBe({ Durante: "during", Después: "after", Documento: "document" }[label]);
  expect(body.get("jobId")).toBe("7");
  expect(screen.queryByRole("radio", { name: "Firma" })).not.toBeInTheDocument();
});
it.each([
  new File([], "empty.png", { type: "image/png" }), new File(["text"], "fake.png", { type: "text/html" }),
  new File([new Uint8Array(8388609)], "large.png", { type: "image/png" }),
])("rejects invalid file $name before upload", async file => {
  const { fetcher } = setup(); await screen.findByText("Sin archivos en esta página"); select(file);
  expect(screen.getByRole("alert")).toHaveTextContent("hasta 8 MiB");
  expect(screen.queryByRole("button", { name: "Subir archivo" })).not.toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("accepts the 8 MiB boundary and cleans up preview on replacement, clearing and unmount", async () => {
  const { unmount } = setup(); await screen.findByText("Sin archivos en esta página");
  select(new File([new Uint8Array(8388608)], "max.png", { type: "image/png" }));
  expect(screen.getByRole("button", { name: "Subir archivo" })).toBeEnabled();
  select(); expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Quitar selección" }));
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "Seleccionar foto" })).toHaveFocus();
  select(); unmount(); expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
});
it("does not send a PDF in a photo slot or a photo as a document", async () => {
  setup(); await screen.findByText("Sin archivos en esta página");
  select(new File(["pdf"], "demo.pdf", { type: "application/pdf" })); expect(screen.getByRole("alert")).toBeVisible();
  await userEvent.click(screen.getByRole("radio", { name: "Documento" })); select();
  expect(screen.getByRole("alert")).toHaveTextContent("Selecciona un PDF");
});
it("keeps immutable bytes, UUID and slot on retry after a lost response; blocks duplicate clicks", async () => {
  const { fetcher } = setup(); await screen.findByText("Sin archivos en esta página");
  const pending = deferred<Response>(); fetcher.mockReturnValueOnce(pending.promise); select();
  const button = screen.getByRole("button", { name: "Subir archivo" });
  fireEvent.click(button); fireEvent.click(button);
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  expect(screen.queryByText("Archivo almacenado correctamente en la obra.")).not.toBeInTheDocument();
  expect(screen.getByRole("radio", { name: "Durante" })).toBeDisabled();
  await act(async () => pending.resolve(Response.json({ code: "STORAGE_UNAVAILABLE" }, { status: 503 })));
  expect(screen.getByRole("alert")).toHaveTextContent("Reintenta la misma subida");
  await userEvent.click(screen.getByRole("button", { name: "Reintentar misma subida" }));
  await screen.findByText("Archivo almacenado correctamente en la obra.");
  const forms = fetcher.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => init!.body as FormData);
  expect(forms).toHaveLength(2);
  expect(forms[0].get("uploadId")).toBe(forms[1].get("uploadId"));
  expect(forms[0].get("slot")).toBe(forms[1].get("slot"));
  expect(await (forms[0].get("file") as Blob).text()).toBe(await (forms[1].get("file") as Blob).text());
});
it("lets the user discard an unconfirmed upload only after confirmation and refreshes stored files", async () => {
  const { fetcher } = setup(); await screen.findByText("Sin archivos en esta página");
  fetcher.mockResolvedValueOnce(Response.json({ code: "STORAGE_UNAVAILABLE" }, { status: 503 })); select();
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  await screen.findByRole("alert");
  await userEvent.click(screen.getByRole("button", { name: "Descartar este envío" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("podría haberse almacenado");
  await userEvent.click(screen.getByRole("button", { name: "Descartar y consultar archivos" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Seleccionar foto" })).toBeEnabled());
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
});
it("warns before navigating away from selected evidence and supports staying", async () => {
  const { router } = setup(); await screen.findByText("Sin archivos en esta página"); select();
  await act(async () => { await router.navigate("/"); });
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Perderás la selección");
  await userEvent.click(screen.getByRole("button", { name: "Seguir aquí" }));
  expect(screen.getByRole("button", { name: "Subir archivo" })).toBeVisible();
  await act(async () => { await router.navigate("/"); });
  await userEvent.click(screen.getByRole("button", { name: "Salir" }));
  expect(await screen.findByRole("heading", { name: "Inicio" })).toBeVisible();
  expect(URL.revokeObjectURL).toHaveBeenCalled();
});
it.each(["management", "supervisor"] as const)("restricts %s to reading files", async role => {
  setup([stored], role); await screen.findByRole("link", { name: "Abrir imagen 31 en otra pestaña" });
  expect(screen.queryByRole("button", { name: "Seleccionar foto" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Eliminar archivo/ })).not.toBeInTheDocument();
});
it("permits author deletion on a closed job, but no new uploads", async () => {
  setup([stored], "technician", true); await screen.findByText("Antes · Archivo 31");
  expect(screen.getByText(/La obra está finalizada/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Seleccionar foto" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Eliminar archivo 31" })).toBeEnabled();
});
it.each([{ uploadedBy: 10 }, { sheetId: 2, immutableAt: "2026-12-10T13:00:00Z" }])("does not offer deletion for protected evidence %j", async changed => {
  setup([{ ...stored, ...changed }]); await screen.findByText("Antes · Archivo 31");
  expect(screen.queryByRole("button", { name: /Eliminar archivo/ })).not.toBeInTheDocument();
});
it("requires confirmation to delete, cancels safely, then reloads only after 204", async () => {
  const { fetcher } = setup([stored]); await screen.findByText("Antes · Archivo 31");
  await userEvent.click(screen.getByRole("button", { name: "Eliminar archivo 31" }));
  await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "Eliminar archivo 31" }));
  await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Eliminar archivo" }));
  expect(await screen.findByText("Archivo eliminado de la obra.")).toBeVisible();
  await waitFor(() => expect(screen.queryByText("Antes · Archivo 31")).not.toBeInTheDocument());
  expect(screen.getByRole("heading", { name: "Fotos y archivos" })).toHaveFocus();
});
it.each(["FILE_IMMUTABLE", "FILE_IN_USE"])("keeps the evidence and safe feedback after %s", async code => {
  const { fetcher } = setup([stored]); await screen.findByText("Antes · Archivo 31");
  fetcher.mockResolvedValueOnce(Response.json({ code, message: "SECRET TRACE" }, { status: 409 }));
  await userEvent.click(screen.getByRole("button", { name: "Eliminar archivo 31" }));
  await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Eliminar archivo" }));
  expect(await screen.findByRole("alert")).not.toHaveTextContent("SECRET");
  expect(screen.getByText("Antes · Archivo 31")).toBeVisible();
  expect(screen.queryByText("Archivo eliminado de la obra.")).not.toBeInTheDocument();
});
it("paginates beyond twenty stored files and returns to the first page on refresh", async () => {
  setup(Array.from({ length: 21 }, (_, i) => ({ ...stored, id: i + 1 })));
  await screen.findByText("Página 1 · 21 archivos");
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  await screen.findByText("Página 2 · 21 archivos");
  expect(screen.getByText("Antes · Archivo 21")).toBeVisible();
  expect(screen.getByRole("button", { name: "Siguiente" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Actualizar archivos" }));
  await screen.findByText("Página 1 · 21 archivos");
});
it("recovers a failed list without inventing an empty result", async () => {
  const { fetcher } = setup([stored]); await screen.findByText("Antes · Archivo 31");
  fetcher.mockRejectedValueOnce(new TypeError("private diagnostics"));
  await userEvent.click(screen.getByRole("button", { name: "Actualizar archivos" }));
  expect(await screen.findByRole("alert")).not.toHaveTextContent("private diagnostics");
  expect(screen.queryByText("Sin archivos en esta página")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Antes · Archivo 31")).toBeVisible();
});
it("aborts an upload on unmount and ignores its late response", async () => {
  const { fetcher, unmount } = setup(); await screen.findByText("Sin archivos en esta página");
  const pending = deferred<Response>(); fetcher.mockReturnValueOnce(pending.promise); select();
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  const signal = fetcher.mock.calls.at(-1)![1]!.signal!;
  unmount(); expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json(stored)));
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("removes visible evidence and selected bytes through the real session boundary on 401", async () => {
  const { fetcher } = setup([stored], "technician", false, true);
  await screen.findByText("Antes · Archivo 31"); select();
  fetcher.mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  await screen.findByRole("heading", { name: "Iniciar sesión" });
  expect(screen.queryByText("Antes · Archivo 31")).not.toBeInTheDocument();
  expect(screen.queryByAltText("Vista previa local de la foto seleccionada")).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalled();
});
it("clears the previous candidate when its replacement is invalid", async () => {
  setup(); await screen.findByText("Sin archivos en esta página"); select();
  select(new File([], "invalid.png", { type: "image/png" }));
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Subir archivo" })).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalled();
});
it("keeps keyboard focus in the radio group while changing stages", async () => {
  setup(); await screen.findByText("Sin archivos en esta página");
  const before = screen.getByRole("radio", { name: "Antes" });
  before.focus(); await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("radio", { name: "Durante" })).toHaveFocus();
  expect(screen.getByRole("radio", { name: "Durante" })).toBeChecked();
});
it("shows a useful fallback when a local image cannot be decoded", async () => {
  setup(); await screen.findByText("Sin archivos en esta página"); select();
  fireEvent.error(screen.getByAltText("Vista previa local de la foto seleccionada"));
  expect(screen.getByText(/Vista previa no disponible/)).toBeVisible();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});
it("cancels a pending upload on suspension without accepting a late result or retrying automatically", async () => {
  const { fetcher } = setup([], "technician", false, true);
  await screen.findByText("Sin archivos en esta página"); select();
  const pending = deferred<Response>(); fetcher.mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  const signal = fetcher.mock.calls.at(-1)![1]!.signal!;
  await act(async () => window.dispatchEvent(new Event("offline")));
  expect(signal.aborted).toBe(true);
  expect(screen.getByText("Conéctate a internet para continuar.")).toBeVisible();
  expect(screen.queryByRole("region", { name: "Subir evidencia" })).not.toBeInTheDocument();
  await act(async () => pending.resolve(Response.json(stored, { status: 201, headers: { Location: "/api/files/31" } })));
  expect(screen.queryByText("Archivo almacenado correctamente en la obra.")).not.toBeInTheDocument();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});
it("makes the entire HeroUI radio control clickable", async () => {
  setup(); await screen.findByText("Sin archivos en esta página");
  const radio = screen.getByRole("radio", { name: "Durante" });
  await userEvent.click(radio.closest('label')!.querySelector('[data-slot="radio-control"]')!);
  expect(radio).toBeChecked();
});

const pagedFiles = Array.from({ length: 21 }, (_, i) => ({ ...stored, id: i + 1 }));
it.each(["next", "previous", "refresh"])("hides stale file links and delete controls during delayed %s page loading", async direction => {
  const { fetcher } = setup(pagedFiles); await screen.findByText("Antes · Archivo 1"); select();
  if (direction !== "next") { await userEvent.click(screen.getByRole("button", { name: "Siguiente" })); await screen.findByText("Antes · Archivo 21"); }
  const pending = deferred<Response>(); fetcher.mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: direction === "next" ? "Siguiente" : direction === "previous" ? "Anterior" : "Actualizar archivos" }));
  expect(screen.queryByRole("list", { name: "Archivos almacenados" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Abrir imagen/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Eliminar archivo/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("navigation", { name: "Páginas de archivos" })).not.toBeInTheDocument();
  expect(screen.getByText("Cargando archivos…")).toBeVisible();
  expect(screen.getByAltText("Vista previa local de la foto seleccionada")).toBeVisible();
  const offset = direction === "next" ? 20 : 0;
  await act(async () => pending.resolve(Response.json({ items: pagedFiles.slice(offset, offset + 20), total: 21, limit: 20, offset })));
  expect(await screen.findByText(`Página ${offset / 20 + 1} · 21 archivos`)).toBeVisible();
  expect(screen.getByRole("button", { name: `Eliminar archivo ${offset + 1}` })).toBeEnabled();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
});
it("retries the requested page after failure without restoring previous file actions", async () => {
  const { fetcher } = setup(pagedFiles); await screen.findByText("Antes · Archivo 1");
  fetcher.mockResolvedValueOnce(Response.json({ code: "STORAGE_UNAVAILABLE" }, { status: 503 }));
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" })); await screen.findByRole("alert");
  expect(screen.queryByRole("list", { name: "Archivos almacenados" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Antes · Archivo 21")).toBeVisible();
  expect(new URL(String(fetcher.mock.calls.at(-1)![0])).searchParams.get("offset")).toBe("20");
});
it.each([200, 401])("ignores a superseded page response with HTTP %s after refresh", async status => {
  const { fetcher } = setup(pagedFiles, "technician", false, true); await screen.findByText("Antes · Archivo 1");
  const pending = deferred<Response>(); fetcher.mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" })); const signal = fetcher.mock.calls.at(-1)![1]!.signal!;
  await userEvent.click(screen.getByRole("button", { name: "Actualizar archivos" })); await screen.findByText("Página 1 · 21 archivos"); expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json(status === 200 ? { items: pagedFiles.slice(20), total: 21, limit: 20, offset: 20 } : { code: "SESSION_REQUIRED" }, { status })));
  expect(screen.getByText("Página 1 · 21 archivos")).toBeVisible(); expect(screen.queryByText("Antes · Archivo 21")).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument();
});
it("shows an empty page when the collection shrinks, then refreshes safely", async () => {
  const { fetcher } = setup(pagedFiles); await screen.findByText("Antes · Archivo 1");
  fetcher.mockResolvedValueOnce(Response.json({ items: [], total: 20, limit: 20, offset: 20 }));
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" })); expect(await screen.findByText("Sin archivos en esta página")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Eliminar archivo/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Actualizar archivos" })); expect(await screen.findByText("Antes · Archivo 1")).toBeVisible();
});
