import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { JobDetail } from "../jobs/job";
import type { Budget, BudgetVersion } from "./budget-api";
import { BudgetWorkspace } from "./budget-workspace";

const job: JobDetail<"finance"> = {
  id: 31, client: { id: 41, name: "Cliente Sintético" }, jobCode: "OBR-031", name: "Obra sintética",
  status: "en_proceso", location: "Santiago", description: null, version: 1,
  startDate: "2026-12-01", endDate: "2026-12-31", closedAt: null,
  createdAt: "2026-12-01T15:00:00Z", updatedAt: "2026-12-01T15:00:00Z",
};
const draftLine = { kind: "material", description: "Filtro sintético", quantity: "2.500", unitPrice: "12000.01" } as const;
const initialBudget: Budget = {
  id: 51, referenceJobId: 31, clientId: 41, jobId: null, latestVersionId: 101,
  approvedVersionId: null, linkedVersionId: null, versionIds: [101],
};
const initialVersion: BudgetVersion = {
  id: 101, budgetId: 51, number: 1, version: 1, status: "draft", currency: "CLP",
  lines: [{ ...draftLine, lineSubtotal: "30000.03" }], subtotal: "30000.03", discountRate: "0.1000",
  discountAmount: "3000.00", netSubtotal: "27000.03", vatRate: "0.1900", vatAmount: "5130.01",
  total: "32130.04", sentAt: null, decision: null,
};
const sentAt = "2026-12-09T15:00:00Z";
const decidedAt = "2026-12-09T15:30:00Z";

function mount(record = job) {
  return render(<RouterProvider router={createMemoryRouter([
    { path: "/", element: <BudgetWorkspace job={record} /> },
  ])} />);
}

function problem(status: number, code: string) {
  return Response.json({ code, message: "private diagnostic" }, { status });
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const textbox = (name: string) => screen.getByRole("textbox", { name });

afterEach(() => vi.unstubAllGlobals());

it("persists the edit, approval, revision history and explicit link to a previous approval", async () => {
  const user = userEvent.setup();
  let budget: Budget | null = null;
  let first = initialVersion;
  let second: BudgetVersion | undefined;
  const writes: [string, string, unknown][] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: URL, init: RequestInit) => {
    expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
    const { pathname, search } = url;
    if (!init.method) {
      if (pathname === "/api/budgets") {
        expect(search).toBe("?jobId=31");
        return budget ? Response.json(budget) : problem(404, "NOT_FOUND");
      }
      if (pathname === "/api/budgets/51/versions/101") return Response.json(first);
      if (pathname === "/api/budgets/51/versions/102") return Response.json(second);
      throw new Error("Unexpected budget read");
    }
    const headers = new Headers(init.headers);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("X-Omega-Request")).toBe("1");
    expect(headers.has("Idempotency-Key")).toBe(false);
    writes.push([init.method, pathname, JSON.parse(String(init.body))]);
    switch (pathname) {
      case "/api/budgets":
        budget = initialBudget;
        return Response.json({ budget, version: first }, { status: 201 });
      case "/api/budgets/51/versions/101":
        first = {
          ...first, version: 2, lines: [{ ...draftLine, quantity: "3.000", lineSubtotal: "36000.03" }],
          subtotal: "36000.03", discountAmount: "3600.00", netSubtotal: "32400.03", vatAmount: "6156.01", total: "38556.04",
        };
        return Response.json(first);
      case "/api/budgets/51/versions/101/send":
        first = { ...first, status: "sent", version: 3, sentAt };
        return Response.json(first);
      case "/api/budgets/51/versions/101/decision":
        first = { ...first, status: "approved", version: 4, decision: { actorId: 73, decidedAt, outcome: "approve", reason: "Cliente confirma." } };
        budget = { ...budget!, approvedVersionId: first.id };
        return Response.json(first);
      case "/api/budgets/51/versions":
        second = { ...first, id: 102, number: 2, status: "draft", version: 1, sentAt: null, decision: null };
        budget = { ...budget!, latestVersionId: second.id, versionIds: [101, 102] };
        return Response.json({ budget, version: second }, { status: 201 });
      case "/api/budgets/51/versions/101/link":
        budget = { ...budget!, jobId: 31, linkedVersionId: 101 };
        return Response.json(budget);
      default: throw new Error("Unexpected budget mutation");
    }
  }));

  const view = mount();
  await user.click(await screen.findByRole("button", { name: "Crear borrador" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Agrega al menos una línea");
  await user.click(button("Agregar material"));
  await user.type(textbox("Descripción"), draftLine.description);
  await user.type(textbox("Cantidad"), "2,5");
  await user.type(textbox("Precio unitario"), "12000,01");
  await user.type(textbox("Descuento (%)"), "10");
  await user.click(button("Crear borrador"));
  expect(await screen.findByText("32.130,04 CLP")).toBeVisible();
  expect(button("Guardar borrador")).toBeDisabled();

  await user.clear(textbox("Cantidad"));
  await user.type(textbox("Cantidad"), "3");
  expect(button("Marcar como enviada")).toBeDisabled();
  await user.click(button("Guardar borrador"));
  expect(await screen.findByText("38.556,04 CLP")).toBeVisible();

  await user.click(button("Marcar como enviada"));
  await user.click(button("Confirmar envío"));
  await user.click(await screen.findByRole("radio", { name: "Aprobar" }));
  await user.type(textbox("Motivo de la aprobación (opcional)"), "Cliente confirma.");
  await user.click(button("Registrar decisión"));
  expect(await screen.findByText("Cuenta #73")).toBeVisible();
  expect(screen.getByText("Fecha de la decisión")).toBeVisible();
  expect(screen.getByText("Cliente confirma.")).toBeVisible();
  expect(screen.getByText("Sin versión vinculada")).toBeVisible();

  await user.click(button("Crear nueva versión"));
  expect(await screen.findByRole("heading", { name: "Editar versión 2" })).toBeVisible();
  expect(screen.getByText("Sin versión vinculada")).toBeVisible();
  await user.clear(textbox("Descripción"));
  await user.type(textbox("Descuento (%)"), ",");
  await user.click(button("Vincular versión aprobada"));
  await user.click(button("Confirmar vínculo"));
  expect(await screen.findByText("Versión 1 vinculada a la obra.")).toBeVisible();
  expect(textbox("Descripción")).toHaveValue("");
  expect(textbox("Descuento (%)")).toHaveValue("10,");
  expect(button("Guardar borrador")).toBeEnabled();

  const editedDraft = { lines: [{ ...draftLine, quantity: "3.000" }], discountRate: "0.1000" };
  expect(writes).toEqual([
    ["POST", "/api/budgets", { jobId: 31, clientId: 41, lines: [draftLine], discountRate: "0.1000" }],
    ["PUT", "/api/budgets/51/versions/101", { version: 1, ...editedDraft }],
    ["POST", "/api/budgets/51/versions/101/send", { version: 2 }],
    ["POST", "/api/budgets/51/versions/101/decision", { version: 3, decision: "approve", reason: "Cliente confirma." }],
    ["POST", "/api/budgets/51/versions", { baseVersionId: 101, ...editedDraft }],
    ["POST", "/api/budgets/51/versions/101/link", { version: 4 }],
  ]);
  view.unmount();

  mount({ ...job, status: "finalizada", closedAt: decidedAt });
  expect(await screen.findByText("Versión 1")).toBeVisible();
  expect(screen.getByText("La obra está finalizada. Puedes consultar el presupuesto y sus versiones.")).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Cantidad" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /vincular|nueva versión|enviada/i })).not.toBeInTheDocument();
  await user.click(button(/Versión a consultar/));
  await user.click(await screen.findByRole("option", { name: "Versión 1 · Aprobada" }));
  const history = within(screen.getByRole("article", { name: "Versión 1" }));
  expect(history.getByText("38.556,04 CLP")).toBeVisible();
  expect(history.getByText("Cliente confirma.")).toBeVisible();
  expect(history.getByText("Filtro sintético")).toBeVisible();
});

it("keeps the prior link effective until the latest approval explicitly replaces it", async () => {
  const user = userEvent.setup();
  const first: BudgetVersion = {
    ...initialVersion, version: 3, status: "approved", sentAt,
    decision: { actorId: 73, decidedAt, outcome: "approve", reason: null },
  };
  const second = { ...first, id: 102, number: 2, version: 7 };
  const record = { ...initialBudget, jobId: job.id, latestVersionId: 102, approvedVersionId: 102, linkedVersionId: 101, versionIds: [101, 102] };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(record))
    .mockResolvedValueOnce(Response.json(second))
    .mockResolvedValueOnce(Response.json(first))
    .mockResolvedValueOnce(Response.json({ ...record, linkedVersionId: 102 }))
    .mockResolvedValueOnce(Response.json(second));
  vi.stubGlobal("fetch", fetcher);

  mount();
  expect(await screen.findByText("Versión 1")).toBeVisible();
  await user.click(button("Reemplazar versión vinculada"));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Versión 2 reemplazará el vínculo con la versión 1.");
  await user.click(button("Confirmar vínculo"));
  expect(await screen.findByText("Versión 2 vinculada a la obra.")).toBeVisible();
  expect(fetcher).toHaveBeenNthCalledWith(4, new URL("/api/budgets/51/versions/102/link", window.location.origin),
    expect.objectContaining({ method: "POST", body: '{"version":7}' }));
  expect(screen.getByText("Versión aprobada vinculada a la obra").parentElement).toHaveTextContent("Versión 2");
});

it("requires a rejection reason, blocks stale writes until refresh and clears data on expiry", async () => {
  const user = userEvent.setup();
  const sent: BudgetVersion = { ...initialVersion, status: "sent", version: 2, sentAt };
  const reason = "Cliente pide otro alcance.";
  const rejected: BudgetVersion = {
    ...sent, status: "rejected", version: 4, decision: { actorId: 73, decidedAt, outcome: "reject", reason },
  };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(initialBudget))
    .mockResolvedValueOnce(Response.json(sent))
    .mockResolvedValueOnce(problem(409, "VERSION_CONFLICT"))
    .mockResolvedValueOnce(Response.json(initialBudget))
    .mockResolvedValueOnce(Response.json({ ...sent, version: 3 }))
    .mockResolvedValueOnce(Response.json(rejected))
    .mockResolvedValueOnce(problem(401, "SESSION_REQUIRED"));
  vi.stubGlobal("fetch", fetcher);
  const requiresSession = vi.fn();
  window.addEventListener("omega:session-required", requiresSession, { once: true });
  try {
    mount();
    await user.click(await screen.findByRole("radio", { name: "Rechazar" }));
    await user.click(button("Registrar decisión"));
    expect(textbox("Motivo del rechazo")).toHaveFocus();
    expect(fetcher).toHaveBeenCalledTimes(2);

    await user.type(textbox("Motivo del rechazo"), reason);
    await user.click(button("Registrar decisión"));
    expect(await screen.findByRole("alert")).toHaveTextContent("La versión cambió.");
    expect(button("Registrar decisión")).toBeDisabled();
    await user.click(button("Actualizar presupuesto"));

    await user.click(await screen.findByRole("radio", { name: "Rechazar" }));
    await user.type(textbox("Motivo del rechazo"), reason);
    await user.click(button("Registrar decisión"));
    expect(fetcher).toHaveBeenLastCalledWith(new URL("/api/budgets/51/versions/101/decision", window.location.origin),
      expect.objectContaining({ body: '{"version":3,"decision":"reject","reason":"Cliente pide otro alcance."}' }));
    expect(await screen.findByText(reason)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Registrar decisión" })).not.toBeInTheDocument();
    await user.click(button("Crear nueva versión"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Tu sesión venció.");
    expect(requiresSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(draftLine.description)).not.toBeInTheDocument();
    expect(screen.queryByText("private diagnostic")).not.toBeInTheDocument();
  } finally {
    window.removeEventListener("omega:session-required", requiresSession);
  }
});

it("checks the current revision after linking and protects unsaved edits if another session sent it", async () => {
  const user = userEvent.setup();
  const first: BudgetVersion = {
    ...initialVersion, version: 3, status: "approved", sentAt,
    decision: { actorId: 73, decidedAt, outcome: "approve", reason: null },
  };
  const second = { ...initialVersion, id: 102, number: 2 };
  const record = { ...initialBudget, latestVersionId: 102, approvedVersionId: 101, versionIds: [101, 102] };
  const sent: BudgetVersion = { ...second, status: "sent", version: 2, sentAt };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(record))
    .mockResolvedValueOnce(Response.json(second))
    .mockResolvedValueOnce(Response.json(first))
    .mockResolvedValueOnce(Response.json({ ...record, jobId: 31, linkedVersionId: 101 }))
    .mockResolvedValueOnce(Response.json(sent))
    .mockResolvedValueOnce(Response.json(first));
  vi.stubGlobal("fetch", fetcher);

  mount();
  const description = await screen.findByRole("textbox", { name: "Descripción" });
  await user.clear(description);
  await user.type(description, "Edición local");
  await user.click(button("Vincular versión aprobada"));
  await user.click(button("Confirmar vínculo"));

  expect(await screen.findByText("Versión 1 vinculada a la obra.")).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("El presupuesto cambió mientras editabas.");
  expect(textbox("Descripción")).toHaveValue("Edición local");
  expect(button("Guardar borrador")).toBeDisabled();
  const history = within(screen.getByRole("article", { name: "Versión 2" }));
  expect(history.getByText("Enviada")).toBeVisible();
  expect(history.getByText(draftLine.description)).toBeVisible();
  await user.click(button("Descartar mis cambios"));
  expect(screen.queryByRole("textbox", { name: "Descripción" })).not.toBeInTheDocument();
  expect(button("Registrar decisión")).toBeDisabled();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method)).toHaveLength(1);
});

it("requests historical details on selection and keeps the current draft available if history fails", async () => {
  const user = userEvent.setup();
  const current = { ...initialVersion, id: 102, number: 2 };
  const record = { ...initialBudget, latestVersionId: 102, versionIds: [101, 102] };
  const historical: BudgetVersion = {
    ...initialVersion, version: 3, status: "rejected", sentAt,
    decision: { actorId: 73, decidedAt, outcome: "reject", reason: "Cliente revisa el alcance." },
  };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(record))
    .mockResolvedValueOnce(Response.json(current))
    .mockResolvedValueOnce(problem(404, "NOT_FOUND"))
    .mockResolvedValueOnce(Response.json(historical));
  vi.stubGlobal("fetch", fetcher);

  mount();
  expect(await screen.findByRole("article", { name: "Versión 2" })).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
  await user.click(button(/Versión a consultar/));
  await user.click(await screen.findByRole("option", { name: "Versión 1" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("El registro solicitado no está disponible.");
  expect(textbox("Descripción")).toBeEnabled();
  await user.click(button("Reintentar"));
  expect(await screen.findByRole("article", { name: "Versión 1" })).toHaveTextContent("Cliente revisa el alcance.");
  expect(fetcher).toHaveBeenCalledTimes(4);
});
