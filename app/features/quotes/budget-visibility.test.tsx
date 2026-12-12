import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { SessionBoundary } from "../auth/session-boundary";
import { JobBudget } from "../jobs/job-budget";
import type { BudgetVersion } from "./budget-api";

const job = {
  id: 31, jobCode: "OBR-031", name: "Obra sintética", client: { id: 41, name: "Cliente sintético" },
  status: "en_proceso", location: "Santiago", description: null, version: 1, budget: null, budgetId: null,
  startDate: "2026-12-01", endDate: "2026-12-31", closedAt: null,
  createdAt: "2026-12-01T15:00:00Z", updatedAt: "2026-12-01T15:00:00Z",
};
const budget = {
  id: 51, referenceJobId: 31, clientId: 41, jobId: null, latestVersionId: 101,
  approvedVersionId: null, linkedVersionId: null, versionIds: [101],
};
const draft: BudgetVersion = {
  id: 101, budgetId: 51, number: 1, version: 1, status: "draft", currency: "CLP",
  lines: [{ kind: "material", description: "Filtro guardado", quantity: "2.000", unitPrice: "50.00", lineSubtotal: "100.00" }],
  subtotal: "100.00", discountRate: "0.1000", discountAmount: "10.00", netSubtotal: "90.00",
  vatRate: "0.1900", vatAmount: "17.10", total: "107.10", sentAt: null, decision: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem("omega.lastActivityRequest");
});

function setup(version = draft) {
  // Model a recent session activity check so this scenario exercises reads only.
  localStorage.setItem("omega.lastActivityRequest", String(Date.now()));
  const session = {
    user: { id: 73, displayName: "Finanzas de prueba", role: "finance" },
    idleExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
  };
  const api = new Map<string, unknown>([
    ["/api/auth/session", session], ["/api/jobs/31", job], ["/api/budgets?jobId=31", budget],
    ["/api/budgets/51/versions/101", version],
  ]);
  const fetcher = vi.fn(async (input: URL, init?: RequestInit) => {
    const path = input.pathname + input.search;
    expect(init?.method ?? "GET").toBe("GET");
    expect(api.has(path)).toBe(true);
    const result = api.get(path);
    return result instanceof Response ? result : Response.json(result);
  });
  vi.stubGlobal("fetch", fetcher);

  const visible = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const router = createMemoryRouter([{ path: "/", Component: SessionBoundary, children: [
    { path: "jobs/31/budget", element: <JobBudget id={31} /> },
  ] }], { initialEntries: ["/jobs/31/budget"] });
  render(<RouterProvider router={router} />);
  function showPage(hidden: boolean) {
    visible.mockReturnValue(hidden);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
  }
  return { api, fetcher, session, showPage };
}

const textbox = (name: string) => screen.findByRole("textbox", { name });

it("retains unsaved budget description and discount after the same Finance session resumes", async () => {
  const { fetcher, showPage } = setup();
  const user = userEvent.setup();
  const description = await textbox("Descripción");
  const discount = await textbox("Descuento (%)");
  await user.clear(description);
  await user.type(description, "Filtro cotizado sin guardar");
  await user.clear(discount);
  await user.type(discount, "17,25");

  showPage(true);
  expect(description).not.toBeVisible();
  expect(discount).not.toBeVisible();
  showPage(false);

  expect(await textbox("Descripción")).toHaveValue("Filtro cotizado sin guardar");
  expect(await textbox("Descuento (%)")).toHaveValue("17,25");
  expect(fetcher.mock.calls.filter(([url]) => url.pathname === "/api/auth/session")).toHaveLength(2);
});

it("warns about a newer server revision before an unsaved draft can be submitted", async () => {
  const { api, showPage } = setup();
  const user = userEvent.setup();
  const description = await textbox("Descripción");
  await user.clear(description);
  await user.type(description, "Edición local");
  showPage(true);
  api.set("/api/budgets/51/versions/101", {
    ...draft, version: 2, lines: [{ ...draft.lines[0], description: "Edición de otra sesión" }],
  });
  showPage(false);

  expect(await screen.findByRole("alert")).toHaveTextContent("El presupuesto cambió mientras editabas.");
  expect(await textbox("Descripción")).toHaveValue("Edición local");
  expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Descartar mis cambios" }));
  expect(await textbox("Descripción")).toHaveValue("Edición de otra sesión");
});

it.each(["identity change", "expiry"] as const)("discards unsaved edits after session %s", async event => {
  const { api, session, showPage } = setup();
  const user = userEvent.setup();
  const description = await textbox("Descripción");
  await user.clear(description);
  await user.type(description, "Edición privada");
  showPage(true);
  api.set("/api/auth/session", event === "identity change" ? { ...session, user: { ...session.user, id: 74 } }
    : Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  showPage(false);

  if (event === "identity change") expect(await textbox("Descripción")).toHaveValue("Filtro guardado");
  else expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(description).not.toBeInTheDocument();
});

const sent: BudgetVersion = { ...draft, status: "sent", version: 2, sentAt: "2026-12-09T15:00:00Z" };

it.each(["same revision", "new revision", "new identity"] as const)(
  "scopes a pending rejection to the verified session and sent revision (%s)",
  async scenario => {
    const { api, fetcher, session, showPage } = setup(sent);
    const user = userEvent.setup();
    const rejection = await screen.findByRole("radio", { name: "Rechazar" });
    await user.click(rejection);
    const reason = await textbox("Motivo del rechazo");
    await user.type(reason, "  Cliente debe revisar el alcance.  ");
    expect(reason).toHaveFocus();

    showPage(true);
    expect(rejection).not.toBeVisible();
    expect(reason).not.toBeVisible();
    if (scenario === "new revision") api.set("/api/budgets/51/versions/101", { ...sent, version: 3 });
    if (scenario === "new identity") api.set("/api/auth/session", { ...session, user: { ...session.user, id: 74 } });
    showPage(false);

    const restoredRejection = await screen.findByRole("radio", { name: "Rechazar" });
    const register = screen.getByRole("button", { name: "Registrar decisión" });
    if (scenario === "same revision") {
      expect(restoredRejection).toBeChecked();
      expect(await textbox("Motivo del rechazo")).toHaveValue("  Cliente debe revisar el alcance.  ");
      expect(register).toBeEnabled();
    } else {
      expect(restoredRejection).not.toBeChecked();
      expect(screen.queryByRole("textbox", { name: "Motivo del rechazo" })).not.toBeInTheDocument();
      expect(register).toBeDisabled();
    }
    expect(fetcher.mock.calls.filter(([url]) => url.pathname === "/api/auth/session")).toHaveLength(2);
    expect(fetcher.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  },
);
