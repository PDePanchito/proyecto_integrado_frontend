import { Button } from "@heroui/react";
import type { StoredFile } from "../../app/features/files/file";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { createMemoryRouter, RouterProvider } from "react-router";
import { SessionBoundary } from "../../app/features/auth/session-boundary";
import JobRoute, { loader } from "../../app/features/jobs/job-route";
import { createJobsMockFetch, createJobsMockHandler } from "../../app/features/jobs/testing/job-mock";
import { createJobMockStore } from "../../app/features/jobs/testing/job-store";
import { accountIds, createV1Seed, jobIds } from "../../app/features/jobs/testing/job.fixtures";
import { sheetOptionsFixture } from "../../app/features/sheets/testing/sheet-options-fixture";
import trialCatalog from "./trial-catalog.json";
import { sheetFixture, readySheetFixture, approvedSheetFixture, correctedSheetFixture, summaryFixture } from "../../app/features/sheets/testing/sheet-fixtures";
import { ThemeSwitch } from "../../components/theme-switch";
import "../jobs/styles.css";

const jobId = jobIds["OBR-001"], userId = accountIds["tecnico.demo"];
const workflow = new URLSearchParams(window.location.search).has("workflow");
const seedPhotos = workflow && new URLSearchParams(window.location.search).has("seedPhotos");
const useTrialCatalog = new URLSearchParams(window.location.search).has("trialCatalog");
let sheet = workflow || useTrialCatalog || new URLSearchParams(window.location.search).has("missingEvidence")
  ? readySheetFixture() : approvedSheetFixture(readySheetFixture());
sheet.jobId = jobId; sheet.author.id = userId;
if (useTrialCatalog) Object.assign(sheet.currentVersion, { serviceTypeId: null, checklistVersion: null, answers: [] });
const jobs = createJobsMockFetch(createJobsMockHandler({ store: createJobMockStore(createV1Seed()), allowedOrigin: window.location.origin,
  resolveActor: () => ({ role: "technician", accountId: userId }) }));
const session = { user: { id: userId, role: "technician", displayName: "Técnica demo" },
  idleExpiresAt: new Date(Date.now() + 1800000).toISOString(), expiresAt: new Date(Date.now() + 28800000).toISOString() };
const creations = new Map<string, typeof sheet>();
let failSignature = false, submitFailure: "lost" | "rate" | undefined;
let loseCorrection = false;
const history = new Map([[sheet.currentVersionId, structuredClone(sheet.currentVersion)]]);
const corrections = new Map<string, typeof sheet>();
const submissions = new Map<string, typeof sheet>();
const stored: StoredFile[] = [801, 802, 803].map((id, index) => ({ id, jobId, sheetId: 501, uploadedBy: userId,
  kind: "photo", slot: (["before", "during", "after"] as const)[index], contentType: "image/jpeg", byteSize: 1024,
  checksumSha256: "a".repeat(64), createdAt: "2026-12-11T12:01:00Z", immutableAt: sheet.currentVersion.approvedAt }));
stored.push({ ...stored[0], id: 804, kind: "signature", slot: "signature", contentType: "image/png" });
const uploads = new Map<string, StoredFile>();
if (workflow) { stored.length = 0; sheet.currentVersion.photoFileIds = []; sheet.currentVersion.signatureFileId = null; }
let nextSeedId = 8000;
function seedWorkflowPhotos() {
  if (!seedPhotos) return;
  nextSeedId = Math.max(nextSeedId, 8000 + stored.length);
  for (const slot of ["before", "during", "after"] as const) stored.push({
    id: nextSeedId++, jobId, uploadedBy: userId, sheetId: null, immutableAt: null,
    kind: "photo", slot, contentType: "image/jpeg", byteSize: 1024, checksumSha256: "a".repeat(64),
    createdAt: new Date(Date.parse(sheet.currentVersion.createdAt) + 60_000).toISOString(),
  });
}
seedWorkflowPhotos();
if (new URLSearchParams(window.location.search).has("missingEvidence")) {
  sheet.currentVersion.photoFileIds = [801, 802, 803]; sheet.currentVersion.signatureFileId = 900;
  stored.splice(0, 1); stored.forEach(file => { file.sheetId = sheet.currentVersionId; });
}

window.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (/^\/api\/service-sheets\/71\/versions\/\d+$/.test(url.pathname)) return Response.json(history.get(Number(url.pathname.split("/").at(-1))));
  if (url.pathname === "/api/service-sheets/71/corrections") {
    const key = new Headers(init?.headers).get("Idempotency-Key")!;
    if (!corrections.has(key)) {
      if (JSON.parse(String(init?.body)).expectedVersion !== sheet.version) return Response.json({ code: "VERSION_CONFLICT" }, { status: 409 });
      if (sheet.currentVersion.status !== "approved") return Response.json({ code: "SHEET_NOT_APPROVED" }, { status: 409 });
      history.set(sheet.currentVersionId, structuredClone(sheet.currentVersion));
      sheet = correctedSheetFixture(sheet); corrections.set(key, structuredClone(sheet));
      seedWorkflowPhotos();
      if (loseCorrection) { loseCorrection = false; throw new TypeError("Synthetic lost correction"); }
    }
    const value = corrections.get(key)!;
    return Response.json(value, { status: 201, headers: { Location: `/api/service-sheets/${value.id}/versions/${value.currentVersionId}`, "X-Omega-Preview": "OMEGA_D6_HISTORY_PREVIEW_ONLY_V1" } });
  }
  if (url.pathname === "/api/service-sheets/71/submit") {
    const key = new Headers(init?.headers).get("Idempotency-Key")!;
    if (!submissions.has(key)) {
      if (submitFailure === "rate") { submitFailure = undefined; return Response.json({ code: "LABOR_RATE_NOT_CONFIGURED" }, { status: 409 }); }
      if (JSON.parse(String(init?.body)).expectedVersion !== sheet.version) return Response.json({ code: "VERSION_CONFLICT" }, { status: 409 });
      sheet = approvedSheetFixture(sheet); submissions.set(key, sheet);
      for (const file of stored) if (sheet.currentVersion.photoFileIds.includes(file.id) || sheet.currentVersion.signatureFileId === file.id) file.immutableAt = sheet.currentVersion.approvedAt;
      if (submitFailure === "lost") { submitFailure = undefined; throw new TypeError("Synthetic lost receipt"); }
    }
    return Response.json(submissions.get(key), { headers: { "X-Omega-Preview": "OMEGA_D6_SUBMIT_PREVIEW_ONLY_V1" } });
  }
  if (url.pathname === "/api/files") {
    if (init?.method === "POST") {
      if (failSignature) { failSignature = false; return Response.json({ code: "STORAGE_UNAVAILABLE" }, { status: 503 }); }
      const data = init.body as FormData, key = String(data.get("uploadId"));
      if (!uploads.has(key)) {
        const slot = data.get("slot") as StoredFile["slot"], bytes = data.get("file") as Blob;
        const file: StoredFile = { id: 900 + uploads.size, jobId, uploadedBy: userId, sheetId: null, immutableAt: null,
          kind: slot === "signature" ? "signature" : slot === "document" ? "document" : "photo", slot,
          contentType: bytes.type as StoredFile["contentType"], byteSize: bytes.size, checksumSha256: "a".repeat(64),
          // Keep uploads on the same synthetic clock as approvals and corrections.
          createdAt: new Date(Date.parse(sheet.currentVersion.createdAt) + 60_000).toISOString() };
        uploads.set(key, file); stored.push(file);
      }
      const file = uploads.get(key)!;
      return Response.json(file, { status: 201, headers: { Location: `/api/files/${file.id}` } });
    }
    const offset = Number(url.searchParams.get("offset"));
    return Response.json({ items: stored.slice(offset, offset + 20), total: stored.length, limit: 20, offset }, { headers: { "X-Omega-Preview": "OMEGA_D6_EVIDENCE_PREVIEW_ONLY_V1" } });
  }
  if (/^\/api\/files\/\d+$/.test(url.pathname)) {
    const index = stored.findIndex(file => file.id === Number(url.pathname.split("/").at(-1)));
    if (index < 0) return Response.json({ code: "FILE_NOT_FOUND" }, { status: 404 });
    if (init?.method === "DELETE") {
      if (stored[index].immutableAt) return Response.json({ code: "FILE_IMMUTABLE" }, { status: 409 });
      stored.splice(index, 1); return new Response(null, { status: 204 });
    }
    return Response.json(stored[index]);
  }
  if (["/api/auth/session", "/api/auth/session/activity"].includes(url.pathname)) return Response.json(session);
  if (url.pathname === "/api/service-sheet-options") {
    const defaults = sheetOptionsFixture(), options = useTrialCatalog ? { ...defaults, ...trialCatalog } : defaults;
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    options.materials.items = options.materials.items.filter(item => `${item.name} ${item.itemCode}`.toLowerCase().includes(q));
    options.materials.total = options.materials.items.length;
    return Response.json(options);
  }
  if (url.pathname.endsWith("/service-sheets")) {
    if (init?.method === "POST") {
      const key = new Headers(init.headers).get("Idempotency-Key")!;
      if (!creations.has(key)) { sheet = { ...sheetFixture(), jobId, author: sheet.author }; creations.set(key, sheet); }
      return Response.json(creations.get(key), { status: 201, headers: { Location: "/api/service-sheets/71" } });
    }
    return Response.json({ items: [summaryFixture(sheet)], total: 1, limit: 20, offset: 0 });
  }
  if (url.pathname === `/api/service-sheets/71/versions/${sheet.currentVersionId}/evidence`) return Response.json({
    sheetId: sheet.id, versionId: sheet.currentVersionId, revision: sheet.version,
    photos: stored.filter(file => sheet.currentVersion.photoFileIds.includes(file.id)).sort((a, b) => a.id - b.id),
    signature: stored.find(file => file.id === sheet.currentVersion.signatureFileId) ?? null,
  });
  if (url.pathname === "/api/service-sheets/71") {
    if (init?.method === "PATCH") {
      const { expectedVersion, ...patch } = JSON.parse(String(init.body));
      if (expectedVersion !== sheet.version) return Response.json({ code: "VERSION_CONFLICT" }, { status: 409 });
      sheet = { ...sheet, version: sheet.version + 1, currentVersion: { ...sheet.currentVersion, ...patch } };
      for (const file of stored) if (sheet.currentVersion.photoFileIds.includes(file.id) || sheet.currentVersion.signatureFileId === file.id) file.sheetId = sheet.currentVersionId;
    }
    return Response.json(sheet);
  }
  return jobs(input, init);
};
const router = createMemoryRouter([{ path: "/", Component: SessionBoundary, HydrateFallback: () => null,
  children: [{ path: "jobs/:jobId?/:action?", Component: JobRoute, loader }],
}], { initialEntries: [workflow ? `/jobs/${jobId}` : `/jobs/${jobId}/sheets`] });
createRoot(document.getElementById("root")!).render(<I18nProvider locale="es-CL"><main id="contenido" className="mx-auto max-w-7xl px-4 py-6 sm:px-8">
  <header className="mb-5 flex flex-wrap items-center justify-between gap-3"><p>Demostración local · datos ficticios · cambios en memoria</p><ThemeSwitch /></header>
  {useTrialCatalog && <p className="mb-4" role="note">Catálogo ficticio para probar las hojas de servicio.</p>}
  {seedPhotos && <p className="mb-4" role="note">Fotos ficticias precargadas por versión. Este escenario no prueba el selector ni la carga de archivos.</p>}
  <Button className="mb-4 min-h-11" variant="secondary" onPress={() => { failSignature = true; }}>Simular error en próxima firma</Button>
  <Button className="mb-4 min-h-11" variant="secondary" onPress={() => { submitFailure = "lost"; }}>Simular respuesta perdida al enviar</Button>
  <Button className="mb-4 min-h-11" variant="secondary" onPress={() => { submitFailure = "rate"; }}>Simular tarifa faltante</Button>
  <Button className="mb-4 min-h-11" variant="secondary" onPress={() => { loseCorrection = true; }}>Simular respuesta perdida al corregir</Button>
  <RouterProvider router={router} />
</main></I18nProvider>);
