import { afterEach, expect, it, vi } from "vitest";
import { budgetsApi, type Budget, type BudgetVersion } from "./budget-api";

const reference = { id: 31, clientId: 41 };
const record: Budget = {
  id: 51, referenceJobId: 31, clientId: 41, jobId: 31, latestVersionId: 104,
  approvedVersionId: 103, linkedVersionId: 101, versionIds: [101, 102, 103, 104],
};
const current: BudgetVersion = {
  id: 104, budgetId: 51, number: 4, version: 1, status: "draft", currency: "CLP",
  lines: [{
    kind: "material", description: "Filtro sintético", quantity: "2.000", unitPrice: "50.00", lineSubtotal: "100.00",
  }],
  subtotal: "100.00", discountRate: "0.0000", discountAmount: "0.00", netSubtotal: "100.00",
  vatRate: "0.1900", vatAmount: "19.00", total: "119.00", sentAt: null, decision: null,
};
const approved: BudgetVersion = {
  ...current, id: 103, number: 3, version: 3, status: "approved", sentAt: "2026-12-09T15:00:00Z",
  decision: { actorId: 73, decidedAt: "2026-12-09T15:30:00Z", outcome: "approve", reason: null },
};

afterEach(() => vi.unstubAllGlobals());

it.each([
  { link: 101, expected: [104, 103, 101] },
  { link: 103, expected: [104, 103] },
])("loads only the distinct current, approved and linked versions when linked to $link", async ({ link, expected }) => {
  const budget = { ...record, linkedVersionId: link };
  const reads = new Map<string, Budget | BudgetVersion>([
    ["/api/budgets?jobId=31", budget],
    ["/api/budgets/51/versions/104", current],
    ["/api/budgets/51/versions/103", approved],
    ["/api/budgets/51/versions/101", { ...approved, id: 101, number: 1 }],
  ]);
  const fetcher = vi.fn(async (url: URL) => {
    const data = reads.get(url.pathname + url.search);
    return data ? Response.json(data) : Response.json({ code: "NOT_FOUND" }, { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);
  const { signal } = new AbortController();

  const result = await budgetsApi.find(reference, signal);
  expect(result?.budget.versionIds).toEqual([101, 102, 103, 104]);
  expect(result?.versions.map(version => version.id)).toEqual(expected);
  expect(fetcher.mock.calls.map(([url]) => url.pathname + url.search)).toEqual([
    "/api/budgets?jobId=31", ...expected.map(id => `/api/budgets/51/versions/${id}`),
  ]);
  await expect(budgetsApi.readVersion(budget, 102, signal)).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(fetcher.mock.lastCall?.[0].pathname).toBe("/api/budgets/51/versions/102");
});
