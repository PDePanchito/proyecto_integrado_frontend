import { Button } from "@heroui/react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { createMemoryRouter, RouterProvider } from "react-router";
import { JobFiles } from "../../app/features/files/job-files";
import type { StoredFile } from "../../app/features/files/file";
import { ThemeSwitch } from "../../components/theme-switch";
import "./styles.css";

// Browser-only fixture; never imported by an application entry point.
let fail = false;
const pagination = new URLSearchParams(window.location.search).has("pagination");
let releasePage: (() => void) | undefined;
let records: StoredFile[] = pagination ? Array.from({ length: 21 }, (_, index) => ({ id: index + 101, jobId: 7, sheetId: null, uploadedBy: 9,
  kind: "photo", slot: "before", contentType: "image/jpeg", byteSize: 1024, checksumSha256: "a".repeat(64),
  immutableAt: null, createdAt: "2026-12-10T12:00:00Z" })) : [];
const receipts = new Map<string, StoredFile>();
window.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (!url.pathname.startsWith("/api/files")) throw new Error("OMEGA_D6_FILES_PREVIEW_ONLY_V1");
  if (url.pathname !== "/api/files" && !/^\/api\/files\/\d+$/.test(url.pathname)) throw new Error("Unknown fixture path");
  if (fail) { fail = false; return Response.json({ code: "STORAGE_UNAVAILABLE" }, { status: 503 }); }
  if (init?.method === "DELETE") { records = records.filter(file => `/api/files/${file.id}` !== url.pathname); return new Response(null, { status: 204 }); }
  if (init?.method === "POST") {
    const body = init.body as FormData;
    const key = String(body.get("uploadId"));
    const slot = String(body.get("slot")) as StoredFile["slot"];
    const file: StoredFile = receipts.get(key) ?? { id: receipts.size + 1, jobId: 7, sheetId: null, uploadedBy: 9,
      kind: slot === "document" ? "document" : "photo", slot, contentType: slot === "document" ? "application/pdf" : "image/jpeg",
      byteSize: 1024, checksumSha256: "a".repeat(64), immutableAt: null, createdAt: new Date().toISOString() };
    if (!receipts.has(key)) records.unshift(file);
    receipts.set(key, file);
    return Response.json(file, { status: 201, headers: { Location: `/api/files/${file.id}` } });
  }
  const offset = Number(url.searchParams.get("offset"));
  if (pagination && offset === 20) await new Promise<void>(resolve => { releasePage = resolve; });
  return Response.json({ items: records.slice(offset, offset + 20), total: records.length, limit: 20, offset });
};
const previewRole = "technician";
const router = createMemoryRouter([{ path: "/", element: <JobFiles jobId={7} userId={9} role={previewRole} closed={false} /> }]);
createRoot(document.getElementById("root")!).render(<I18nProvider locale="es-CL">
  <main className="mx-auto grid max-w-4xl gap-5 p-4 text-foreground sm:p-8">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold text-accent">OMEGA · FYAG</p><h1 className="text-2xl font-semibold">Mantención de cámara de frío</h1></div><ThemeSwitch /></header>
    <p>Datos ficticios · vista previa local. Sin almacenamiento real ni descarga de contenido.</p>
    {pagination && <Button variant="secondary" className="min-h-11 w-fit" onPress={() => { releasePage?.(); releasePage = undefined; }}>Completar página demorada</Button>}
    <RouterProvider router={router} />
    <Button variant="secondary" className="w-fit" onPress={() => { fail = true; }}>Simular falla en próxima solicitud</Button>
  </main>
</I18nProvider>);
