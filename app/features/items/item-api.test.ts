import { afterEach, expect, it, vi } from "vitest";
import {
  createItem,
  getItem,
  getItemBalanceByCode,
  getItemWarehouseBalance,
  getWarehouseBalancesForItems,
  ItemFailure,
  itemError,
  listItems,
  listWarehouses,
  updateItem,
} from "./item-api";
import { balanceFixture, itemFixture, warehouseFixture, warehouseItemFixture } from "./item.fixtures";

const signal = () => new AbortController().signal;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("queries items with q, isActive, limit and offset, and decodes both management and warehouse views", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [itemFixture], total: 21, limit: 20, offset: 20 }))
    .mockResolvedValueOnce(Response.json({ items: [warehouseItemFixture], total: 1, limit: 20, offset: 0 }));
  vi.stubGlobal("fetch", fetcher);

  const mgmtPage = await listItems({ page: 2, q: "ART", isActive: true }, signal());
  expect(mgmtPage.items[0]).toEqual(itemFixture);
  expect(fetcher.mock.calls[0][0].search).toBe("?limit=20&offset=20&q=ART&isActive=true");

  const whPage = await listItems({ page: 1 }, signal());
  expect(whPage.items[0]).toEqual(warehouseItemFixture);
  expect(whPage.items[0]).not.toHaveProperty("currentListPrice");
});

it("rejects pagination overflow before transport", () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect(() => listItems({ page: 107374184 }, signal())).toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});

it("rejects malformed item fields and threshold inversions from server", async () => {
  const badItems = [
    { itemCode: "art-001" },
    { unit: "KG" },
    { currentListPrice: 85000 },
    { minimumStock: "5.000", criticalStock: "6.000" },
    { version: 0 },
    { extra: "unexpected" },
  ];
  for (const invalid of badItems) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ ...itemFixture, ...invalid })));
    await expect(getItem(101, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  }
});

it("sends POST and PATCH with expectedVersion and without itemCode or stock fields", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(itemFixture, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...itemFixture, version: 2 }));
  vi.stubGlobal("fetch", fetcher);

  await createItem({
    itemCode: "ART-001",
    name: "Gas refrigerante R-410A, cilindro 11,3 kg",
    unit: "UN",
    currentListPrice: "85000.00",
    minimumStock: "10.000",
    criticalStock: "5.000",
    location: "Pasillo A-01",
    description: null,
  }, signal());

  await updateItem(101, 1, { name: "Nombre nuevo", location: null }, signal());

  const [postCall, patchCall] = fetcher.mock.calls;
  expect(postCall[1]).toMatchObject({
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Omega-Request": "1" },
  });
  expect(JSON.parse(postCall[1].body)).not.toHaveProperty("stock");
  expect(patchCall[1]).toMatchObject({ method: "PATCH" });
  expect(JSON.parse(patchCall[1].body)).toEqual({
    expectedVersion: 1,
    name: "Nombre nuevo",
    location: null,
  });
});

it("requires 201 for createItem and 200 for updateItem", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(itemFixture, { status: 200 })));
  await expect(createItem({
    itemCode: "ART-001",
    name: "Gas",
    unit: "UN",
    currentListPrice: "85000.00",
    minimumStock: "10.000",
    criticalStock: "5.000",
    location: null,
    description: null,
  }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("maps ITEM_CODE_TAKEN, ITEM_CODE_IMMUTABLE, VERSION_CONFLICT, RATE_LIMITED and VALIDATION_FAILED", async () => {
  const cases: Array<[number, unknown, string | RegExp, Record<string, string>]> = [
    [409, { code: "ITEM_CODE_TAKEN" }, "Este código ya está asignado a otro artículo.", { itemCode: "Este código ya está asignado a otro artículo." }],
    [400, { code: "ITEM_CODE_IMMUTABLE" }, "El código del artículo no se puede cambiar.", { itemCode: "El código del artículo no se puede cambiar." }],
    [409, { code: "VERSION_CONFLICT" }, /Este artículo cambió mientras lo editabas/, {}],
    [429, { code: "RATE_LIMITED" }, /Espera un momento/, {}],
    [400, { code: "VALIDATION_FAILED", details: [{ field: "criticalStock", code: "OUT_OF_RANGE" }] }, /Revisa los campos indicados/, { criticalStock: "El stock crítico debe ser menor o igual al mínimo." }],
    [400, { code: "VALIDATION_FAILED", details: [{ field: "body", code: "UNEXPECTED_PARAMETER" }] }, /las existencias se cambian mediante movimientos/, { body: "El formulario contiene campos no permitidos; las existencias se cambian mediante movimientos." }],
  ];

  for (const [status, body, message, fields] of cases) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(body, { status })));
    try {
      await updateItem(101, 1, { name: "Test" }, signal());
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ItemFailure);
      const failure = error as ItemFailure;
      expect(failure.message).toMatch(message);
      expect(failure.fields).toEqual(fields);
    }
  }
});

it("loads warehouses and joins item balances by itemId", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [balanceFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [balanceFixture], total: 1, limit: 1, offset: 0 }));
  vi.stubGlobal("fetch", fetcher);

  const warehouses = await listWarehouses(signal());
  expect(warehouses).toEqual([warehouseFixture]);

  const map = await getWarehouseBalancesForItems(7, [101], signal());
  expect(map.get(101)).toBe("23.000");

  const detail = await getItemWarehouseBalance(7, 101, signal());
  expect(detail?.quantity).toBe("23.000");

  fetcher.mockResolvedValueOnce(Response.json({ items: [balanceFixture], total: 1, limit: 1, offset: 0 }));
  const byCode = await getItemBalanceByCode(7, "ART-001", signal());
  expect(byCode.itemId).toBe(101);
  expect(fetcher.mock.calls[3][0].search).toBe("?warehouseId=7&itemCode=ART-001&limit=1&offset=0");
});

it("dispatches session-required on 401 only when not aborted and formats itemError safely", async () => {
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })));
    await expect(getItem(101, signal())).rejects.toBeDefined();
    expect(listener).toHaveBeenCalledTimes(1);

    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })));
    await expect(getItem(101, controller.signal)).rejects.toBeDefined();
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener("omega:session-required", listener);
  }

  expect(itemError(new ItemFailure("FORBIDDEN", 403, "No tienes permiso para esta acción."))).toBe("No tienes permiso para esta acción.");
});

it("preserves HTTP 401 and dispatches session-required even when the response body stalls until timeout", async () => {
  vi.useFakeTimers();
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);

  function stalled401() {
    const body = new ReadableStream({
      start() {
        // Leave the stream open so the client deadline triggers while reading the body.
      },
    });
    return Promise.resolve(new Response(body, { status: 401 }));
  }

  try {
    vi.stubGlobal("fetch", vi.fn(stalled401));
    const pending = getItem(101, signal());
    const check = expect(pending).rejects.toMatchObject({ status: 401, code: "HTTP_401" });
    await vi.advanceTimersByTimeAsync(15_000);
    await check;
    expect(listener).toHaveBeenCalledTimes(1);

    const pendingBalances = getWarehouseBalancesForItems(7, [101], signal());
    const checkBalances = expect(pendingBalances).rejects.toMatchObject({ status: 401, code: "HTTP_401" });
    await vi.advanceTimersByTimeAsync(15_000);
    await checkBalances;
    expect(listener).toHaveBeenCalledTimes(2);
  } finally {
    window.removeEventListener("omega:session-required", listener);
  }
});

it("paginates multi-page warehouse lookups and resolves balances outside the first page", async () => {
  const page1Warehouses = Array.from({ length: 100 }, (_, index) => ({
    id: index + 1,
    name: `Bodega ${index + 1}`,
  }));
  const page2Warehouses = [{ id: 101, name: "Bodega Extra" }];

  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: page1Warehouses, total: 101, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: page2Warehouses, total: 101, limit: 100, offset: 100 }))
    .mockResolvedValueOnce(Response.json({ items: [balanceFixture], total: 105, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({
      items: [{ ...balanceFixture, itemId: 202, itemCode: "ART-202", quantity: "9.000" }],
      total: 1,
      limit: 1,
      offset: 0,
    }));
  vi.stubGlobal("fetch", fetcher);

  const warehouses = await listWarehouses(signal());
  expect(warehouses).toHaveLength(101);
  expect(fetcher.mock.calls[1][0].search).toBe("?kind=warehouses&limit=100&offset=100");

  const map = await getWarehouseBalancesForItems(7, [101, 202], signal());
  expect(map.get(101)).toBe("23.000");
  expect(map.get(202)).toBe("9.000");
  expect(fetcher.mock.calls[3][0].search).toBe("?warehouseId=7&itemId=202&limit=1&offset=0");
});
