import { render } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { vi } from "vitest";
import { SessionBoundary } from "../../app/features/auth/session-boundary";
import type { SessionView } from "../../app/features/auth/session";
import JobRoute, { loader } from "../../app/features/jobs/job-route";
import { createJobsMockFetch, createJobsMockHandler } from "../../app/features/jobs/testing/job-mock";
import { createJobMockStore } from "../../app/features/jobs/testing/job-store";
import { accountIds, createV1Seed, jobIds, type AccountRole } from "../../app/features/jobs/testing/job.fixtures";
import { sheetOptionsFixture } from "../../app/features/sheets/testing/sheet-options-fixture";
import { readySheetFixture, approvedSheetFixture, correctedSheetFixture, summaryFixture } from "../../app/features/sheets/testing/sheet-fixtures";

export const jobId = jobIds["OBR-001"], userId = accountIds["tecnico.demo"];
export function setup({ role = "technician", boundary = true, closed = false, empty = false, withoutEvidence = false, initialPath = "sheets", homeLoader }: {
  role?: AccountRole; boundary?: boolean; closed?: boolean; empty?: boolean; withoutEvidence?: boolean; initialPath?: "job" | "sheets"; homeLoader?: () => Promise<null>;
} = {}) {
  const session: SessionView = { user: { id: role === "supervisor" ? accountIds["supervisor.demo"] : userId, role, displayName: "Persona demo" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), expiresAt: new Date(Date.now() + 28_800_000).toISOString() };
  const seed = createV1Seed(); if (closed) seed.jobs[0].status = "finalizada";
  const store = createJobMockStore(seed);
  const jobs = createJobsMockFetch(createJobsMockHandler({ store, allowedOrigin: window.location.origin,
    resolveActor: () => ({ role, accountId: session.user.id }) }));
  let value = readySheetFixture(); value.jobId = jobId; value.author.id = userId;
  if (withoutEvidence) { value.currentVersion.photoFileIds = []; value.currentVersion.signatureFileId = null; }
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
  const history = vi.fn(async () => Response.json(approvedSheetFixture(readySheetFixture()).currentVersion));
  const correct = vi.fn(async () => { value = correctedSheetFixture(value); return Response.json(value, { status: 201, headers: { Location: `/api/service-sheets/${value.id}/versions/${value.currentVersionId}` } }); });
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.includes("/versions/")) return history();
    if (path.endsWith("/corrections")) return correct();
    if (path === "/api/service-sheets/71/submit") return submit();
    if (path === "/api/service-sheet-options") return options();
    if (["/api/auth/session", "/api/auth/session/activity"].includes(path)) return Promise.resolve(Response.json(session));
    if (path.endsWith("/service-sheets")) return init?.method === "POST" ? create() : list();
    if (path === "/api/service-sheets/71") return init?.method === "PATCH" ? write(input, init) : read();
    return jobs(input, init);
  }); vi.stubGlobal("fetch", fetcher);
  const router = createMemoryRouter([{ path: "/", element: boundary ? <SessionBoundary /> : <Outlet context={session} />,
    children: [{ path: "jobs/:jobId?/:action?", Component: JobRoute, loader }, { path: "home", element: <h1>Inicio</h1>, loader: homeLoader }], HydrateFallback: () => null,
  }], { initialEntries: [initialPath === "job" ? `/jobs/${jobId}` : `/jobs/${jobId}/sheets`] });
  render(<main id="contenido"><RouterProvider router={router} /></main>);
  return { history, correct, submit, fetcher, read, list, create, write, options, session, store, router, get value() { return value; }, set value(next) { value = next; } };
}
