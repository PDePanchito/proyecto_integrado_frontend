import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { createMemoryRouter, RouterProvider } from "react-router";
import { SessionBoundary } from "../../app/features/auth/session-boundary";
import JobRoute, { loader } from "../../app/features/jobs/job-route";
import { createJobsMockFetch, createJobsMockHandler } from "../../app/features/jobs/testing/job-mock";
import { createJobMockStore } from "../../app/features/jobs/testing/job-store";
import { accountIds, createV1Seed, jobIds } from "../../app/features/jobs/testing/job.fixtures";
import { sheetOptionsFixture } from "../../app/features/sheets/testing/sheet-options-fixture";
import { sheetFixture, summaryFixture } from "../../app/features/sheets/testing/sheet-fixtures";
import { ThemeSwitch } from "../../components/theme-switch";
import "../jobs/styles.css";

const jobId = jobIds["OBR-001"], userId = accountIds["tecnico.demo"];
let sheet = sheetFixture(); sheet.jobId = jobId; sheet.author.id = userId;
const jobs = createJobsMockFetch(createJobsMockHandler({ store: createJobMockStore(createV1Seed()), allowedOrigin: window.location.origin,
  resolveActor: () => ({ role: "technician", accountId: userId }) }));
const session = { user: { id: userId, role: "technician", displayName: "Técnica demo" },
  idleExpiresAt: new Date(Date.now() + 1800000).toISOString(), expiresAt: new Date(Date.now() + 28800000).toISOString() };
const creations = new Map<string, typeof sheet>();
window.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (["/api/auth/session", "/api/auth/session/activity"].includes(url.pathname)) return Response.json(session);
  if (url.pathname === "/api/service-sheet-options") {
    const options = sheetOptionsFixture(), q = (url.searchParams.get("q") ?? "").toLowerCase();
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
  if (url.pathname === "/api/service-sheets/71") {
    if (init?.method === "PATCH") {
      const { expectedVersion, ...patch } = JSON.parse(String(init.body));
      if (expectedVersion !== sheet.version) return Response.json({ code: "VERSION_CONFLICT" }, { status: 409 });
      sheet = { ...sheet, version: sheet.version + 1, currentVersion: { ...sheet.currentVersion, ...patch } };
    }
    return Response.json(sheet);
  }
  return jobs(input, init);
};
const router = createMemoryRouter([{ path: "/", Component: SessionBoundary, HydrateFallback: () => null,
  children: [{ path: "jobs/:jobId?/:action?", Component: JobRoute, loader }],
}], { initialEntries: [`/jobs/${jobId}/sheets`] });
createRoot(document.getElementById("root")!).render(<I18nProvider locale="es-CL"><main id="contenido" className="mx-auto max-w-7xl px-4 py-6 sm:px-8">
  <header className="mb-5 flex flex-wrap items-center justify-between gap-3"><p>Demostración local · datos ficticios · cambios en memoria</p><ThemeSwitch /></header>
  <RouterProvider router={router} />
</main></I18nProvider>);
