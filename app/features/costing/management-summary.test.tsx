import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import { SessionBoundary } from "../auth/session-boundary";
import type { NavigationRole } from "../navigation/role-navigation";
import ProtectedSection from "../navigation/protected-route";
import { formatClp, formatDecimal, ManagementSummary } from "./management-summary";

const sessionFor = (role: NavigationRole): SessionView => ({
  user: { id: 10, role, displayName: "Persona Demo" },
  idleExpiresAt: "2030-01-01T01:00:00Z",
  expiresAt: "2030-01-01T08:00:00Z",
});

const job3 = {
  id: 3,
  jobCode: "OBR-003",
  name: "Cámara frigorífica Chillán",
  client: { id: 1, name: "Agroindustria Demo" },
  location: "Chillán",
  startDate: "2026-11-01",
  endDate: "2026-12-20",
  status: "en_proceso" as const,
  version: 1,
  supervisor: { id: 51, displayName: "Supervisor Demo" },
};

const job4 = {
  ...job3,
  id: 4,
  jobCode: "OBR-004",
  name: "Túnel de enfriamiento Sur",
  status: "finalizada" as const,
};

const obra3Costs = {
  jobId: 3,
  status: "en_proceso" as const,
  currency: "CLP" as const,
  materials: {
    status: "available" as const,
    amount: "13000.00000",
    movementCount: 2,
    items: [],
  },
  labor: {
    status: "available" as const,
    hours: "4.000",
    amount: "72000.00000",
    contributions: [
      {
        sheetKey: "11",
        versionKey: "21",
        approvedAt: "2026-12-10T15:00:00.000000Z",
        hours: "4.000",
        rateId: 1,
        hourlyRate: "18000.00",
        amount: "72000.00000",
      },
    ],
  },
  budget: { status: "unavailable" as const, reason: "NOT_INTEGRATED" as const, amount: null },
  realCost: { amount: "85000.00000", partial: false as const, knownAmount: "85000.00000" },
  estimatedMargin: { status: "unavailable" as const, amount: null },
  collected: { status: "unavailable" as const, reason: "NOT_INTEGRATED" as const, amount: null },
  closure: null,
};

function openSummaryRoute(role: NavigationRole = "management") {
  const router = createMemoryRouter([
    {
      path: "/",
      element: <Outlet context={sessionFor(role)} />,
      children: [
        { path: "panel/:section", Component: ProtectedSection },
        { path: "jobs/:jobId/:action?", element: <p>Ruta obra destino</p> },
      ],
    },
  ], { initialEntries: ["/panel/summary"] });
  render(<RouterProvider router={router} />);
  return router;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("formats monetary and quantity decimal strings accurately without float precision loss", () => {
  expect(formatClp(null)).toBe("No disponible");
  expect(formatClp("13000.00000")).toBe("$13.000 CLP");
  expect(formatClp("72000.00000")).toBe("$72.000 CLP");
  expect(formatClp("85000.00000")).toBe("$85.000 CLP");
  expect(formatClp("-12500.50000")).toBe("-$12.500,5 CLP");
  expect(formatClp("9999999999999999.99")).toBe("$9.999.999.999.999.999,99 CLP");
  expect(formatDecimal("4.000")).toBe("4");
});

it("keeps account lock notice, paginates jobs without N+1 cost requests, and shows exact D12 values on selection", async () => {
  const lockEvent = {
    id: "00000000-0000-4000-8000-000000000001",
    occurredAt: "2026-12-12T15:00:00.000Z",
    actor: { kind: "system" },
    module: "auth",
    action: "auth.account_locked",
    entity: "account",
    outcome: "success",
    record: { kind: "account", id: 12, label: "bodega.demo" },
    related: [],
    details: {},
  };

  const pageOneJobs = [
    job3,
    ...Array.from({ length: 19 }, (_, index) => ({
      ...job3,
      id: 100 + index,
      jobCode: `OBR-${100 + index}`,
      name: `Obra demo ${index + 1}`,
    })),
  ];

  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    void init;
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/audit/events") {
      return Response.json({ items: [lockEvent], total: 1, limit: 20, offset: 0 });
    }
    if (url.pathname === "/api/jobs") {
      const offset = Number(url.searchParams.get("offset") ?? "0");
      return Response.json({
        items: offset === 0 ? pageOneJobs : [job4],
        total: 21,
        limit: 20,
        offset,
      });
    }
    if (url.pathname === "/api/jobs/3/costs") {
      return Response.json(obra3Costs);
    }
    throw new Error(`Unexpected request: ${url.pathname}${url.search}`);
  });
  vi.stubGlobal("fetch", fetcher);

  openSummaryRoute("management");

  expect(await screen.findByRole("heading", { name: "Resumen", level: 1 })).toBeVisible();
  expect(await screen.findByRole("region", { name: "Avisos de bloqueo de cuenta" })).toBeVisible();
  const table = await screen.findByRole("grid", { name: "Obras en resumen de gestión" });
  expect(within(table).getByText("OBR-003")).toBeVisible();
  expect(screen.getByText("Sin obra seleccionada")).toBeVisible();
  expect(screen.getByText("Elige una obra del listado para consultar sus costos reales, ver su detalle o abrir sus hojas de servicio.")).toBeVisible();

  // No costs endpoint fetched while listing or paginating.
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  expect(await within(await screen.findByRole("grid", { name: "Obras en resumen de gestión" })).findByText("OBR-004")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Anterior" }));
  await screen.findByText("OBR-003");
  expect(fetcher.mock.calls.some(([input]) => String(input).includes("/costs"))).toBe(false);

  // Select OBR-003 -> single GET /api/jobs/3/costs call.
  const costButtons = screen.getAllByRole("button", { name: "Ver costos" });
  await userEvent.click(costButtons[0]);

  const summary = await screen.findByRole("region", { name: /Resumen financiero · OBR-003/ });
  expect(await within(summary).findByText("$13.000 CLP")).toBeVisible();
  expect(within(summary).getByText("$72.000 CLP")).toBeVisible();
  expect(within(summary).getByText("4 h aprobadas.")).toBeVisible();
  expect(within(summary).getByText("Esta obra aún no tiene un cierre financiero registrado.")).toBeVisible();
  expect(within(summary).getByText("$85.000 CLP")).toBeVisible();
  expect(within(summary).getAllByText("No disponible")).toHaveLength(3);
  expect(within(summary).getByRole("link", { name: "Ver detalle de la obra" })).toHaveAttribute("href", "/jobs/3");
  expect(within(summary).getByRole("link", { name: "Ver hojas y evidencias" })).toHaveAttribute("href", "/jobs/3/sheets");

  const costCalls = fetcher.mock.calls.filter(([input]) => String(input).includes("/costs"));
  expect(costCalls).toHaveLength(1);
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it("displays Costo parcial and closure snapshot accurately without inventing totals", async () => {
  const partialClosedCosts = {
    jobId: 4,
    status: "finalizada" as const,
    currency: "CLP" as const,
    materials: { status: "available" as const, amount: "20000.00000", movementCount: 1, items: [] },
    labor: {
      status: "unavailable" as const,
      reason: "LABOR_RATE_NOT_CONFIGURED" as const,
      amount: null,
      hours: null,
      contributions: null,
    },
    budget: { status: "unavailable" as const, reason: "NOT_INTEGRATED" as const, amount: null },
    realCost: { amount: null, partial: true as const, knownAmount: "20000.00000" },
    estimatedMargin: { status: "unavailable" as const, amount: null },
    collected: { status: "unavailable" as const, reason: "NOT_INTEGRATED" as const, amount: null },
    closure: {
      closedAt: "2026-12-11T14:30:00.000000Z",
      closedBy: { id: 10, displayName: "Gerencia Demo" },
      snapshot: {
        schemaVersion: 1 as const,
        materials: { amount: "20000.00000", movementCount: 1, items: [] },
        labor: { hours: "2.000", amount: "36000.00000", contributions: [] },
        budget: { status: "unavailable" as const, reason: "NOT_INTEGRATED" as const, amount: null },
        realCost: "56000.00000",
        sheetFacts: { approvedSignedCount: 1, pendingCount: 0, observedCount: 0 },
      },
    },
  };

  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/audit/events") return Response.json({ items: [], total: 0, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs") return Response.json({ items: [job4], total: 1, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs/4/costs") return Response.json(partialClosedCosts);
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetcher);

  openSummaryRoute("management");
  await screen.findByText("OBR-004");
  await userEvent.click(screen.getByRole("button", { name: "Ver costos" }));

  const summary = await screen.findByRole("region", { name: /Resumen financiero · OBR-004/ });
  expect(await within(summary).findByText("Costo parcial")).toBeVisible();
  expect(within(summary).getByText("Subtotal conocido: $20.000 CLP")).toBeVisible();
  expect(within(summary).getByText("Falta tarifa aplicable a las horas aprobadas.")).toBeVisible();
  expect(within(summary).getByText("Costos registrados al cierre")).toBeVisible();
  expect(within(summary).getByText("Hojas de servicio al cierre")).toBeVisible();
  expect(within(summary).getByText("$56.000 CLP")).toBeVisible();
  expect(within(summary).getByText(/1 aprobadas firmadas · 0 pendientes · 0 observadas/)).toBeVisible();
});

it("handles empty job lists, retries API failures cleanly, and discards stale costs when switching jobs", async () => {
  let releaseFirstCost!: (res: Response) => void;
  const deferredJob3 = new Promise<Response>(resolve => { releaseFirstCost = resolve; });
  let listCalls = 0;

  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/audit/events") return Response.json({ items: [], total: 0, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs") {
      listCalls++;
      if (listCalls === 1) return Response.json({ code: "INTERNAL_ERROR" }, { status: 500 });
      if (url.searchParams.get("status") === "finalizada") {
        return Response.json({ items: [], total: 0, limit: 20, offset: 0 });
      }
      return Response.json({ items: [job3, job4], total: 2, limit: 20, offset: 0 });
    }
    if (url.pathname === "/api/jobs/3/costs") return deferredJob3;
    if (url.pathname === "/api/jobs/4/costs") {
      return Response.json({
        ...obra3Costs,
        jobId: 4,
        materials: { ...obra3Costs.materials, amount: "5000.00000" },
        realCost: { amount: "77000.00000", partial: false, knownAmount: "77000.00000" },
      });
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetcher);

  openSummaryRoute("management");

  await screen.findByRole("button", { name: "Reintentar" });
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  await screen.findByText("OBR-003");

  // Filter yields clean empty state with no invented values.
  await userEvent.click(screen.getByRole("button", { name: "Finalizadas" }));
  expect(await screen.findByText("Sin obras para mostrar")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Todas" }));
  await screen.findByText("OBR-003");

  const buttons = screen.getAllByRole("button", { name: "Ver costos" });
  await userEvent.click(buttons[0]);
  await userEvent.click(buttons[1]);

  expect(await screen.findByText("$77.000 CLP")).toBeVisible();

  await act(async () => {
    releaseFirstCost(Response.json(obra3Costs));
  });
  await waitFor(() => expect(screen.queryByText("$85.000 CLP")).toBeNull());
});

it.each(["warehouse", "technician", "finance", "supervisor", "reader"] as const)(
  "denies /panel/summary access to %s without fetching audit, jobs, or costing data",
  async role => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    openSummaryRoute(role);

    expect(await screen.findByRole("heading", { name: "Acceso restringido" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Resumen" })).toBeNull();
    expect(screen.queryByText(/Costo real/)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it.each(["warehouse", "technician"] as const)(
  "blocks direct render of ManagementSummary for %s without issuing requests",
  role => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    render(<ManagementSummary role={role} />);

    expect(screen.getByRole("alert")).toHaveTextContent(/no tiene permiso para consultar el resumen financiero/);
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it("displays available budget, margin, and collected strings (including 0.00) with ID de versión label", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    void init;
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/audit/events") return Response.json({ items: [], total: 0, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs") return Response.json({ items: [job3, job4], total: 2, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs/3/costs") {
      return Response.json({
        ...obra3Costs,
        budget: { status: "available", budgetKey: "42", versionKey: "101", amount: "150000.00" },
        estimatedMargin: { status: "available", amount: "65000.00000" },
        collected: { status: "available", amount: "0.00" },
      });
    }
    if (url.pathname === "/api/jobs/4/costs") {
      return Response.json({
        ...obra3Costs,
        jobId: 4,
        budget: { status: "available", budgetKey: "43", versionKey: "102", amount: "200000.00" },
        estimatedMargin: { status: "available", amount: "115000.00000" },
        collected: { status: "available", amount: "95000.00" },
      });
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetcher);

  openSummaryRoute("management");
  await screen.findByText("OBR-003");
  expect(screen.queryByText(/hasta integrar D8 y D10/)).toBeNull();

  const buttons = screen.getAllByRole("button", { name: "Ver costos" });
  await userEvent.click(buttons[0]);

  const summary3 = await screen.findByRole("region", { name: /Resumen financiero · OBR-003/ });
  expect(await within(summary3).findByText("$150.000 CLP")).toBeVisible();
  expect(within(summary3).getByText("Presupuesto 42 · ID de versión 101")).toBeVisible();
  expect(within(summary3).queryByText(/^Versión 101$/)).toBeNull();
  expect(within(summary3).getByText("$65.000 CLP")).toBeVisible();
  expect(within(summary3).getByText("Presupuesto aprobado menos el costo real de la obra.")).toBeVisible();
  expect(within(summary3).getByText("$0 CLP")).toBeVisible();
  expect(within(summary3).queryByText("No disponible")).toBeNull();

  await userEvent.click(buttons[1]);
  const summary4 = await screen.findByRole("region", { name: /Resumen financiero · OBR-004/ });
  expect(await within(summary4).findByText("$200.000 CLP")).toBeVisible();
  expect(within(summary4).getByText("Presupuesto 43 · ID de versión 102")).toBeVisible();
  expect(within(summary4).getByText("$115.000 CLP")).toBeVisible();
  expect(within(summary4).getByText("$95.000 CLP")).toBeVisible();
});

it("exports Excel and PDF reports for the selected job and handles failures without losing visible costs", async () => {
  const createObjectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-report");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

  let exportMode: "ok" | "forbidden" | "html" | "missingMime" | "401" = "ok";
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/audit/events") return Response.json({ items: [], total: 0, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs") return Response.json({ items: [job3, job4], total: 2, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs/3/costs") return Response.json(obra3Costs);
    if (url.pathname === "/api/jobs/3/costs/export") {
      if (exportMode === "forbidden") return new Response(JSON.stringify({ code: "FORBIDDEN" }), { status: 403 });
      if (exportMode === "401") return new Response(JSON.stringify({ code: "SESSION_REQUIRED" }), { status: 401 });
      if (exportMode === "html") return new Response("<html>error</html>", { status: 200, headers: { "content-type": "text/html" } });
      if (exportMode === "missingMime") return new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 });
      const format = url.searchParams.get("format");
      if (format === "xlsx") {
        return new Response(new Uint8Array([80, 75, 3, 4]), {
          status: 200,
          headers: {
            "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content-disposition": 'attachment; filename="costos-OBR-003.xlsx"',
          },
        });
      }
      if (format === "pdf") {
        return new Response(new Uint8Array([37, 80, 68, 70]), {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="costos-OBR-003.pdf"',
          },
        });
      }
    }
    throw new Error(`Unexpected request: ${url.pathname}${url.search}`);
  });
  vi.stubGlobal("fetch", fetcher);

  const sessionEvents = vi.fn();
  window.addEventListener("omega:session-required", sessionEvents);
  try {
    openSummaryRoute("management");
    await screen.findByText("OBR-003");
    await userEvent.click(screen.getAllByRole("button", { name: "Ver costos" })[0]);
    const summary3 = await screen.findByRole("region", { name: /Resumen financiero · OBR-003/ });
    await within(summary3).findByText("$85.000 CLP");

    await userEvent.click(within(summary3).getByRole("button", { name: "Exportar Excel" }));
    await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(1));
    expect(createObjectUrl).toHaveBeenCalledTimes(1);

    await userEvent.click(within(summary3).getByRole("button", { name: "Exportar PDF" }));
    await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(2));

    exportMode = "forbidden";
    await userEvent.click(within(summary3).getByRole("button", { name: "Exportar Excel" }));
    expect(await within(summary3).findByRole("alert")).toHaveTextContent(/permiso/i);
    expect(within(summary3).getByText("$85.000 CLP")).toBeVisible();

    exportMode = "html";
    await userEvent.click(within(summary3).getByRole("button", { name: "Exportar PDF" }));
    expect(await within(summary3).findByRole("alert")).toHaveTextContent(/formato esperado/i);

    exportMode = "missingMime";
    await userEvent.click(within(summary3).getByRole("button", { name: "Exportar PDF" }));
    expect(await within(summary3).findByRole("alert")).toHaveTextContent(/formato esperado/i);
    expect(anchorClick).toHaveBeenCalledTimes(2);

    exportMode = "401";
    await userEvent.click(within(summary3).getByRole("button", { name: "Exportar PDF" }));
    await waitFor(() => expect(sessionEvents).toHaveBeenCalledTimes(1));
  } finally {
    window.removeEventListener("omega:session-required", sessionEvents);
  }
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it("cancels pending export when SessionBoundary suspends, ignores late 200 and 401, allows retry, and expires on active 401", async () => {
  const createObjectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-report");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const session: SessionView = {
    user: { id: 10, role: "management", displayName: "Gerencia Demo" },
    idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    expiresAt: new Date(Date.now() + 28_800_000).toISOString(),
  };
  let pendingExport: ReturnType<typeof deferred<Response>> | undefined;
  let sessionReply: ReturnType<typeof deferred<Response>> | undefined;
  let nextExportMode: "defer" | "pdf" | "active401" = "defer";

  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/auth/session") return sessionReply ? sessionReply.promise : Response.json(session);
    if (url.pathname === "/api/auth/session/activity") return Response.json(session);
    if (url.pathname === "/api/auth/logout") return new Response(null, { status: 204 });
    if (url.pathname === "/api/audit/events") return Response.json({ items: [], total: 0, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs") return Response.json({ items: [job3], total: 1, limit: 20, offset: 0 });
    if (url.pathname === "/api/jobs/3/costs") return Response.json(obra3Costs);
    if (url.pathname === "/api/jobs/3/costs/export") {
      if (nextExportMode === "active401") return new Response(JSON.stringify({ code: "SESSION_REQUIRED" }), { status: 401 });
      if (nextExportMode === "pdf") {
        return new Response(new Uint8Array([37, 80, 68, 70]), {
          status: 200,
          headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="costos-OBR-003.pdf"' },
        });
      }
      pendingExport = deferred<Response>();
      return pendingExport.promise;
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetcher);

  const router = createMemoryRouter([{
    Component: SessionBoundary,
    HydrateFallback: () => null,
    children: [
      { path: "panel/:section", Component: ProtectedSection },
      { path: "/", element: <h1>Inicio</h1> },
    ],
  }], { initialEntries: ["/panel/summary"] });
  render(<main id="contenido"><RouterProvider router={router} /></main>);

  await screen.findByText("OBR-003");
  await userEvent.click(screen.getByRole("button", { name: "Ver costos" }));
  const summary3 = await screen.findByRole("region", { name: /Resumen financiero · OBR-003/ });
  await within(summary3).findByText("$85.000 CLP");

  // 1) Late 200 after visibilitychange suspension must not trigger download, and resuming unlocks retry.
  await userEvent.click(within(summary3).getByRole("button", { name: "Exportar PDF" }));
  await waitFor(() => expect(pendingExport).toBeDefined());
  sessionReply = deferred<Response>();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(summary3).not.toBeVisible();

  await act(async () => {
    pendingExport!.resolve(new Response(new Uint8Array([37, 80, 68, 70]), {
      status: 200,
      headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="costos-OBR-003.pdf"' },
    }));
  });
  expect(anchorClick).not.toHaveBeenCalled();
  expect(createObjectUrl).not.toHaveBeenCalled();

  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    sessionReply!.resolve(Response.json(session));
  });
  sessionReply = undefined;
  await waitFor(() => expect(summary3).toBeVisible());
  await waitFor(() => expect(within(summary3).getByRole("button", { name: "Exportar PDF" })).toBeEnabled());

  // 2) Late 401 after visibilitychange suspension must not terminate the resumed session.
  pendingExport = undefined;
  await userEvent.click(within(summary3).getByRole("button", { name: "Exportar PDF" }));
  await waitFor(() => expect(pendingExport).toBeDefined());
  sessionReply = deferred<Response>();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });

  await act(async () => {
    pendingExport!.resolve(new Response(JSON.stringify({ code: "SESSION_REQUIRED" }), { status: 401 }));
  });
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    sessionReply!.resolve(Response.json(session));
  });
  sessionReply = undefined;
  await waitFor(() => expect(summary3).toBeVisible());
  expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).toBeNull();

  // Retry succeeds cleanly once back in active session.
  nextExportMode = "pdf";
  await userEvent.click(within(summary3).getByRole("button", { name: "Exportar PDF" }));
  await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(1));

  // 3) Active (non-suspended) 401 closes the session and demands sign-in.
  nextExportMode = "active401";
  await userEvent.click(within(summary3).getByRole("button", { name: "Exportar Excel" }));
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
});
