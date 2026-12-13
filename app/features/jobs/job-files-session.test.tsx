import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import JobRoute, { loader } from "./job-route";
import { accountIds, createV1Seed, jobIds } from "./testing/job.fixtures";
import { createJobsMockFetch, createJobsMockHandler } from "./testing/job-mock";
import { createJobMockStore } from "./testing/job-store";

const jobId = jobIds["OBR-001"];
const jobPath = `/jobs/${jobId}`;
const preview = "Vista previa local de la foto seleccionada";
const stored = { id: 31, kind: "photo", slot: "during", jobId, sheetId: null, contentType: "image/png",
  byteSize: 15, checksumSha256: "a".repeat(64), uploadedBy: accountIds["tecnico.demo"],
  createdAt: "2026-12-10T12:00:00Z", immutableAt: null };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function receipt() { return Response.json(stored, { status: 201, headers: { Location: "/api/files/31" } }); }
function setup(homeLoader?: () => Promise<null>) {
  const session: SessionView = { user: { id: accountIds["tecnico.demo"], role: "technician", displayName: "Técnica demo" },
    idleExpiresAt: new Date(Date.now() + 1800000).toISOString(), expiresAt: new Date(Date.now() + 28800000).toISOString() };
  const seed = createV1Seed();
  const store = createJobMockStore(seed);
  const jobs = createJobsMockFetch(createJobsMockHandler({ store, allowedOrigin: window.location.origin,
    resolveActor: () => ({ role: session.user.role, accountId: session.user.id }) }));
  const sessionRead = vi.fn(async () => Response.json(session));
  const jobRead = vi.fn(jobs);
  const upload = vi.fn(async () => receipt());
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/auth/session") return sessionRead();
    if (path === "/api/auth/session/activity") return Response.json(session);
    if (path === "/api/auth/logout") return new Response(null, { status: 204 });
    if (path === "/api/files") return init?.method === "POST" ? upload()
      : Response.json({ items: [], total: 0, limit: 20, offset: 0 });
    return jobRead(input, init);
  });
  vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{ Component: SessionBoundary, HydrateFallback: () => null, children: [
    { path: "jobs/:jobId", Component: JobRoute, loader }, { path: "/", element: <h1>Inicio</h1>, loader: homeLoader },
  ] }], { initialEntries: [jobPath] });
  const rendered = render(<main id="contenido"><RouterProvider router={router} /></main>);
  const posts = () => fetcher.mock.calls.filter(([, init]) => init?.method === "POST" && init.body instanceof FormData);
  return { ...rendered, router, session, sessionRead, jobRead, upload, posts };
}
async function select() {
  await userEvent.click(await screen.findByRole("button", { name: "Ver fotos y archivos" }));
  await screen.findByText("Sin archivos en esta página");
  await userEvent.click(screen.getByRole("radio", { name: "Durante" }));
  expect(screen.getByRole("button", { name: "Seleccionar foto" })).toBeVisible();
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(["synthetic photo"], "foto-demo.png", { type: "image/png" })] },
  });
  expect(screen.getByAltText(preview)).toBeVisible();
}
async function suspend(mode: "offline" | "hidden") {
  if (mode === "hidden") vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await act(async () => { (mode === "offline" ? window : document).dispatchEvent(new Event(mode === "offline" ? "offline" : "visibilitychange")); });
}
async function resume(mode: "offline" | "hidden") {
  if (mode === "hidden") vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  await act(async () => { (mode === "offline" ? window : document).dispatchEvent(new Event(mode === "offline" ? "online" : "visibilitychange")); });
}
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:job-evidence");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });

it.each(["offline", "hidden"] as const)("retains a selected photo through %s and waits for the parent job revalidation", async mode => {
  const { session, sessionRead, jobRead, posts } = setup();
  await select();
  const image = screen.getByAltText(preview);
  const verify = deferred<Response>(); sessionRead.mockReturnValueOnce(verify.promise);
  const job = deferred<Response>();
  const currentJob = await jobRead.getMockImplementation()!(new URL(`/api${jobPath}`, window.location.origin).href);
  jobRead.mockReturnValueOnce(job.promise);
  await suspend(mode);
  expect(image).toBeInTheDocument(); expect(image).not.toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  await resume(mode);
  expect(image).not.toBeVisible();
  await act(async () => verify.resolve(Response.json(session)));
  expect(await screen.findByText("Cargando la obra…")).toBeVisible();
  expect(image).not.toBeVisible();
  expect(screen.queryByRole("button", { name: "Subir archivo" })).not.toBeInTheDocument();
  await act(async () => job.resolve(currentJob));
  expect(await screen.findByRole("button", { name: "Subir archivo" })).toBeEnabled();
  expect(screen.getByAltText(preview)).toBe(image); expect(image).toBeVisible();
  expect(screen.getByRole("radio", { name: "Durante" })).toBeChecked();
  expect(posts()).toHaveLength(0);
});

it("retains a photo picked while returning from native picker suspends the session for verification", async () => {
  const { session, sessionRead, jobRead, posts } = setup();
  await userEvent.click(await screen.findByRole("button", { name: "Ver fotos y archivos" }));
  await screen.findByText("Sin archivos en esta página");
  await userEvent.click(screen.getByRole("radio", { name: "Durante" }));

  const verify = deferred<Response>();
  sessionRead.mockReturnValueOnce(verify.promise);
  const currentJob = await jobRead.getMockImplementation()!(new URL(`/api${jobPath}`, window.location.origin).href);
  const job = deferred<Response>();
  jobRead.mockReturnValueOnce(job.promise);

  // Opening native iOS Photos/Camera hides and resumes the tab right before input.onChange fires.
  await suspend("hidden");
  await resume("hidden");
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(["camera capture"], "captura-ios.jpg", { type: "image/jpeg" })] },
  });

  await act(async () => verify.resolve(Response.json(session)));
  await act(async () => job.resolve(currentJob));

  expect(screen.getByAltText(preview)).toBeVisible();
  const uploadButton = await screen.findByRole("button", { name: "Subir archivo" });
  expect(uploadButton).toBeEnabled();
  await userEvent.click(uploadButton);
  expect(await screen.findByText("Archivo almacenado correctamente en la obra.")).toBeVisible();
  expect(posts()).toHaveLength(1);
});

it.each(["offline", "hidden"] as const)("aborts an in-flight upload on %s and explicitly retries the same bytes, slot and UUID", async mode => {
  const { upload, posts } = setup(); await select();
  const pending = deferred<Response>(); upload.mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  const first = posts()[0][1]!;
  await suspend(mode);
  expect(first.signal!.aborted).toBe(true);
  expect(screen.getByAltText(preview)).not.toBeVisible();
  // A response from the cancelled upload cannot expire the resumed session.
  await act(async () => pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })));
  await resume(mode);
  expect(await screen.findByRole("button", { name: "Reintentar misma subida" })).toBeEnabled();
  expect(posts()).toHaveLength(1);
  expect(screen.queryByText("Archivo almacenado correctamente en la obra.")).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar misma subida" }));
  await screen.findByText("Archivo almacenado correctamente en la obra.");
  expect(posts()).toHaveLength(2);
  const original = first.body as FormData;
  const retry = posts()[1][1]!.body as FormData;
  for (const field of ["uploadId", "slot", "jobId"]) expect(retry.get(field)).toBe(original.get(field));
  expect(await (retry.get("file") as Blob).text()).toBe(await (original.get("file") as Blob).text());
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:job-evidence");
});

it.each(["401", "logout", "identity", "role", "session"] as const)("discards selected evidence on actual %s changes", async change => {
  const { session, sessionRead, posts } = setup(); await select();
  if (change === "logout") await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
  else {
    if (change === "identity") session.user.id = accountIds["tecnico2.demo"];
    if (change === "role") session.user.role = "management";
    if (change === "session") session.expiresAt = new Date(Date.parse(session.expiresAt) + 1000).toISOString();
    if (change === "401") sessionRead.mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
    await act(async () => window.dispatchEvent(new Event("focus")));
  }
  await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:job-evidence"));
  expect(screen.queryByAltText(preview)).not.toBeInTheDocument();
  expect(posts()).toHaveLength(0);
});

it("keeps the recovered selection when navigation is cancelled and clears it on confirmed departure", async () => {
  const { router } = setup(); await select();
  await suspend("offline"); await resume("offline");
  await screen.findByRole("button", { name: "Subir archivo" });
  await act(async () => { await router.navigate("/"); });
  expect(screen.getByRole("alertdialog", { name: "¿Salir de los archivos?" })).toHaveTextContent("Perderás la selección");
  await userEvent.click(screen.getByRole("button", { name: "Seguir aquí" }));
  expect(screen.getByAltText(preview)).toBeVisible();
  await act(async () => { await router.navigate("/"); });
  await userEvent.click(screen.getByRole("button", { name: "Salir" }));
  await screen.findByRole("heading", { name: "Inicio" });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:job-evidence");
  expect(screen.queryByAltText(preview)).not.toBeInTheDocument();
});

it("preserves the candidate through a recoverable parent read failure and explicit retry", async () => {
  const { jobRead, posts } = setup(); await select();
  jobRead.mockResolvedValueOnce(Response.json({ code: "INTERNAL_ERROR" }, { status: 500 }));
  await suspend("offline"); await resume("offline");
  const detail = await screen.findByRole("region", { name: "Detalle de la obra" });
  expect(await within(detail).findByRole("alert")).toHaveTextContent("Inténtalo más tarde");
  expect(screen.getByAltText(preview)).not.toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("button", { name: "Subir archivo" })).toBeEnabled();
  expect(screen.getByAltText(preview)).toBeVisible();
  expect(posts()).toHaveLength(0);
});

it.each([[403, "FORBIDDEN"], [404, "NOT_FOUND"]] as const)("discards evidence when job revalidation returns %s", async (status, code) => {
  const { jobRead, posts } = setup(); await select();
  jobRead.mockResolvedValueOnce(Response.json({ code }, { status }));
  await suspend("offline"); await resume("offline");
  const detail = await screen.findByRole("region", { name: "Detalle de la obra" });
  await within(detail).findByRole("alert");
  expect(screen.queryByAltText(preview)).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:job-evidence");
  expect(posts()).toHaveLength(0);
});

it("drops the uploader when revalidation finds a closed job and does not revive it on another suspension", async () => {
  const { jobRead, posts } = setup(); await select();
  const response = await jobRead.getMockImplementation()!(new URL(`/api${jobPath}`, window.location.origin).href);
  const job = await response.json();
  job.status = "finalizada"; job.closedAt = "2026-12-11T12:00:00Z";
  jobRead.mockImplementation(async () => Response.json(job));
  await suspend("offline"); await resume("offline");
  expect(await screen.findByText(/La obra está finalizada:/)).toBeVisible();
  expect(screen.queryByAltText(preview)).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:job-evidence");
  await suspend("offline"); await resume("offline");
  await screen.findByText(/La obra está finalizada:/);
  expect(screen.queryByRole("button", { name: "Seleccionar foto", hidden: true })).not.toBeInTheDocument();
  expect(posts()).toHaveLength(0);
});

it("expires by the session clock while offline and clears the cancelled upload", async () => {
  const { upload, posts } = setup(); await select();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const pending = deferred<Response>(); upload.mockReturnValueOnce(pending.promise);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Subir archivo" })));
  await suspend("offline");
  expect(posts()[0][1]!.signal!.aborted).toBe(true);
  await act(async () => vi.advanceTimersByTime(1800000));
  expect(screen.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByAltText(preview)).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:job-evidence");
  await act(async () => pending.resolve(receipt()));
  expect(screen.queryByText("Archivo almacenado correctamente en la obra.")).not.toBeInTheDocument();
  expect(posts()).toHaveLength(1);
});


it.each([201, 401, 500])("cancels immediately on confirmed departure and ignores late %s while the destination loads", async status => {
  const destination = deferred<null>();
  const { router, upload, posts } = setup(() => destination.promise);
  await select();
  const pending = deferred<Response>(); upload.mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  await act(async () => { void router.navigate("/"); });
  await userEvent.click(screen.getByRole("button", { name: "Seguir aquí" }));
  expect(posts()[0][1]!.signal!.aborted).toBe(false);
  expect(screen.getByAltText(preview)).toBeVisible();
  await act(async () => { void router.navigate("/"); });
  expect(screen.getByRole("button", { name: "Salir" })).toHaveClass("min-h-11");
  expect(screen.getByRole("button", { name: "Seguir aquí" })).toHaveClass("min-h-11");
  await userEvent.click(screen.getByRole("button", { name: "Salir" }));
  expect(router.state.navigation.state).toBe("loading");
  expect(posts()[0][1]!.signal!.aborted).toBe(true);
  expect(screen.queryByAltText(preview)).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:job-evidence");
  await act(async () => pending.resolve(status === 201 ? receipt() : Response.json({ code: status === 401 ? "SESSION_REQUIRED" : "INTERNAL_ERROR" }, { status })));
  expect(screen.queryByText("Archivo almacenado correctamente en la obra.")).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument();
  await act(async () => destination.resolve(null));
  expect(await screen.findByRole("heading", { name: "Inicio" })).toBeVisible();
  expect(posts()).toHaveLength(1);
});

it.each(["discard", "leave"] as const)("hides the %s dialog during suspension without discarding the pending upload", async dialog => {
  const { router, upload, posts } = setup(); await select();
  upload.mockResolvedValueOnce(Response.json({ code: "STORAGE_UNAVAILABLE" }, { status: 503 }));
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  await screen.findByRole("button", { name: "Descartar este envío" });
  if (dialog === "discard") await userEvent.click(screen.getByRole("button", { name: "Descartar este envío" }));
  else await act(async () => { void router.navigate("/"); });
  expect(screen.getByRole("alertdialog", { name: dialog === "discard" ? "¿Descartar el envío pendiente?" : "¿Salir de los archivos?" })).toBeVisible();
  await suspend("offline");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  expect(posts()).toHaveLength(1);
  await resume("offline");
  if (dialog === "leave") await userEvent.click(await screen.findByRole("button", { name: "Seguir aquí" }));
  expect(await screen.findByRole("button", { name: "Reintentar misma subida" })).toBeEnabled();
  expect(screen.getByAltText(preview)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar misma subida" }));
  await screen.findByText("Archivo almacenado correctamente en la obra.");
  expect((posts()[1][1]!.body as FormData).get("uploadId")).toBe((posts()[0][1]!.body as FormData).get("uploadId"));
});

it("returns focus to the enabled picker after a successful upload", async () => {
  setup(); await select();
  await userEvent.click(screen.getByRole("button", { name: "Subir archivo" }));
  await screen.findByText("Archivo almacenado correctamente en la obra.");
  expect(screen.getByRole("button", { name: "Seleccionar foto" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Seleccionar foto" })).toHaveFocus();
});
