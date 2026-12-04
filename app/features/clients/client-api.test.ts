import { afterEach, expect, it, vi } from "vitest";
import {
  getClient, listClients, listClientsForSelector, saveClient, deleteClient, clientError, ClientFailure,
  clientSearchUnavailableNotice, isClientSearchUnsupported, resetClientSearchCapability,
} from "./client-api";
import { clientFixture as client } from "./client.fixtures";

const signal = () => new AbortController().signal;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetClientSearchCapability();
});
it("uses limit/offset only and rejects pagination overflow before transport", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ items: [client], total: 21, limit: 20, offset: 20 }));
  vi.stubGlobal("fetch", fetcher);
  expect((await listClients(2, signal())).items[0]).toEqual(client);
  expect(fetcher.mock.calls[0][0].search).toBe("?limit=20&offset=20");
  expect(() => listClients(107374184, signal())).toThrow(); expect(fetcher).toHaveBeenCalledTimes(1);
});
it.each([
  {}, { items: [], total: -1, limit: 20, offset: 0 }, { items: [], total: 0, limit: 1, offset: 0 },
  { items: [], total: 0, limit: 20, offset: 20 }, { items: [{}], total: 1, limit: 20, offset: 0 },
])("rejects malformed or mismatched list envelopes", async body => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
  await expect(listClients(1, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([
  { partyId: "5" }, { version: 0 }, { version: 2147483648 }, { createdAt: "yesterday" }, { updatedAt: null },
  { contact: { name: "Name", email: null } }, { address: {} }, { representative: { name: "Name" } }, { paymentTerms: 30 },
])("rejects malformed resource fields %j", async invalid => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...client, ...invalid })));
  await expect(getClient(8, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("sends POST and PATCH DTOs without identity metadata and limits management to contact", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(client, { status: 201 }))
    .mockImplementation(() => Promise.resolve(Response.json(client))); vi.stubGlobal("fetch", fetcher);
  const expanded = { ...client, contact: { ...client.contact, serverOnly: "private" } };
  await saveClient(expanded, undefined, false, signal()); await saveClient(expanded, client, false, signal()); await saveClient(expanded, client, true, signal());
  const requests = fetcher.mock.calls.map(call => call[1]);
  expect(requests.map(r => r.method)).toEqual(["POST", "PATCH", "PATCH"]);
  expect(requests[1]).toMatchObject({ credentials: "same-origin", cache: "no-store", headers: { "X-Omega-Request": "1", "Content-Type": "application/json" } });
  expect(JSON.parse(requests[0].body)).not.toHaveProperty("partyId"); expect(JSON.parse(requests[1].body)).not.toHaveProperty("createdAt");
  expect(JSON.parse(requests[2].body)).toEqual({ version: client.version, contact: client.contact });
});
it.each([200, 201, 202, 204])("requires exactly 204 for DELETE, received %s", async status => {
  const fetcher = vi.fn().mockResolvedValue(status === 204 ? new Response(null, { status }) : Response.json({}, { status }));
  vi.stubGlobal("fetch", fetcher); const operation = deleteClient(client, signal());
  if (status === 204) await expect(operation).resolves.toBeUndefined(); else await expect(operation).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "DELETE", body: JSON.stringify({ version: 2 }) });
});
it("does not expire a new session for an aborted older request", async () => {
  const listener = vi.fn(); window.addEventListener("omega:session-required", listener);
  const controller = new AbortController(); controller.abort();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })));
  try { await expect(getClient(8, controller.signal)).rejects.toBeDefined(); expect(listener).not.toHaveBeenCalled(); }
  finally { window.removeEventListener("omega:session-required", listener); }
});
it("maps duplicate and contact errors without trusting raw messages, paths or record IDs", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "VALIDATION_FAILED", message: "private raw error", existingClientId: 42,
    details: [{ field: "rut", code: "DUPLICATE" }, { field: "contact", code: "REQUIRED" }, { field: "__proto__", code: "REQUIRED" }],
  }, { status: 400 })));
  try { await saveClient(client, undefined, false, signal()); expect.fail("Expected rejection"); }
  catch (error) {
    expect(error).toBeInstanceOf(ClientFailure); expect(Object.keys((error as ClientFailure).fields)).toEqual(["rut", "contact.email"]);
    expect((error as ClientFailure).fields.rut).toContain("registrado"); expect(error).not.toHaveProperty("existingClientId");
    expect(clientError(error)).not.toContain("private raw error");
  }
});
it.each([[409, "VERSION_CONFLICT", "actualizó"], [409, "CLIENT_IN_USE", "asociados"], [403, "REQUEST_ORIGIN_REJECTED", "origen"],
  [500, "VERSION_CONFLICT", "servidor"], [404, "NOT_FOUND", "no está disponible"], [418, "FUTURE_CODE", "inesperada"]])(
  "keeps HTTP %s / %s distinct", async (status, code, message) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code, message: "sensitive" }, { status: Number(status) })));
    try { await getClient(8, signal()); expect.fail("Expected rejection"); }
    catch (error) { expect(clientError(error)).toContain(message); expect(clientError(error)).not.toContain("sensitive"); }
  },
);

const clientPage = (offset = 0) => ({ items: [client], total: offset + 1, limit: 20, offset });
const legacyDetail = { field: "query", code: "UNEXPECTED_PARAMETER" };
const legacyFailure = () => Response.json({ code: "VALIDATION_FAILED", details: [legacyDetail] }, { status: 400 });

it.each([
  ["search", "timeout"], ["fallback", "timeout"],
  ["search", "caller cancellation"], ["fallback", "caller cancellation"],
] as const)("handles a stalled %s 401 body on %s", async (mode, interruption) => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const response = new Response(null, { status: 401 });
  const fetcher = vi.fn<typeof fetch>();
  if (mode === "fallback") fetcher.mockResolvedValueOnce(legacyFailure());
  fetcher.mockImplementationOnce(async (_url, init) => {
    vi.spyOn(response, "json").mockImplementation(() => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));
    return response;
  });
  vi.stubGlobal("fetch", fetcher);
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    const result = listClients(1, controller.signal, "Aromos").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(response.json).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).search)).toEqual(mode === "fallback"
      ? ["?limit=20&offset=0&q=Aromos", "?limit=20&offset=0"] : ["?limit=20&offset=0&q=Aromos"]);
    if (interruption === "timeout") {
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await result).toMatchObject({ status: 401, code: "HTTP_401" });
      expect(listener).toHaveBeenCalledOnce();
    } else {
      controller.abort();
      expect(await result).toMatchObject({ name: "AbortError" });
      expect(listener).not.toHaveBeenCalled();
    }
  } finally {
    window.removeEventListener("omega:session-required", listener);
  }
});

it("accepts zero-offset UTC timestamps and preserves existing client fields on search", async () => {
  const record = { ...client, createdAt: "2026-12-01T10:15:00+00:00", deletedAt: null, rutKey: "legacy" };
  const page = { ...clientPage(), items: [record] };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(page)));
  await expect(listClients(1, signal(), "Aromos")).resolves.toEqual(page);
});

it.each(["2026-02-31T10:15:00Z", "2100-02-29T10:15:00+00:00"])("rejects an impossible search result timestamp %s", async createdAt => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...clientPage(), items: [{ ...client, createdAt }] })));
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("rejects duplicate client IDs within a selector page", async () => {
  const page = { ...clientPage(), items: [client, { ...client, legalName: "Otro cliente" }], total: 2 };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(page)));
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["   ", "á".repeat(201), ` ${"á".repeat(200)}`, "Cliente\r\n"])("rejects invalid stored legal names in search results (%j)", async legalName => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...clientPage(), items: [{ ...client, legalName }] })));
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("applies selector label checks to the fallback and subsequent cached browsing calls", async () => {
  const invalidPage = { ...clientPage(), items: [{ ...client, legalName: "Cliente\r\n" }] };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(legacyFailure())
    .mockResolvedValueOnce(Response.json(invalidPage))
    .mockResolvedValueOnce(Response.json(invalidPage))
    .mockResolvedValueOnce(Response.json(invalidPage));
  vi.stubGlobal("fetch", fetcher);

  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(listClients(1, signal(), "Pinos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(listClients(1, signal())).resolves.toEqual(invalidPage);
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).search)).toEqual([
    "?limit=20&offset=0&q=Aromos", "?limit=20&offset=0", "?limit=20&offset=0", "?limit=20&offset=0",
  ]);
});

it("accepts a search result with a 200-character legal name", async () => {
  const page = { ...clientPage(), items: [{ ...client, legalName: "á".repeat(200) }] };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(page)));
  await expect(listClients(1, signal(), "Aromos")).resolves.toEqual(page);
});

it.each([1, 100])("sends a trimmed client search of %s characters and returns a full client page", async length => {
  const term = ("á%_").repeat(length).slice(0, length);
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(clientPage()));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, signal(), ` ${term} `)).resolves.toEqual(clientPage());
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toEqual(new URL(`/api/clients?limit=20&offset=0&${new URLSearchParams({ q: term })}`, window.location.origin));
  expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: "same-origin", cache: "no-store" });
});

it("trims trailing whitespace controls before validating and sending q", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(clientPage()));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, signal(), "acme\n")).resolves.toEqual(clientPage());
  expect(new URL(String(fetcher.mock.calls[0][0])).search).toBe("?limit=20&offset=0&q=acme");
});

it.each([undefined, "Aromos"])("keeps the total on an empty beyond-end page with q=%j", async q => {
  const page = { ...clientPage(20), total: 1, items: [] };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(page)));
  await expect(listClients(2, signal(), q)).resolves.toEqual(page);
});

it("rejects a client search page with items beyond the filtered total", async () => {
  const page = { ...clientPage(20), total: 1 };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(page)));
  await expect(listClients(2, signal(), "Aromos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("rejects a selector page missing items within the filtered total", async () => {
  const page = { ...clientPage(), total: 2 };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(page)));
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["a short page", { ...clientPage(), total: 2 }],
  ["duplicate IDs", { ...clientPage(), items: [client, client], total: 2 }],
  ["a timestamp accepted by the legacy parser", { ...clientPage(), items: [{ ...client, createdAt: "2026-02-30T10:15:00Z" }] }],
] as const)("preserves directory decoding for %s", async (_kind, page) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(page)));
  await expect(listClients(1, signal())).resolves.toEqual(page);
});

it("preserves the directory's acceptance of a decodable body with HTTP 201", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(clientPage(), { status: 201 })));
  await expect(listClients(1, signal())).resolves.toEqual(clientPage());
});

it("uses selector decoding on initial browse, search and cleared search", async () => {
  const page = { ...clientPage(), items: [{ ...client, createdAt: "2026-12-01T10:15:00+00:00" }] };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(page));
  vi.stubGlobal("fetch", fetcher);

  await expect(listClientsForSelector(1, signal())).resolves.toEqual(page);
  await expect(listClientsForSelector(1, signal(), "Aromos")).resolves.toEqual(page);
  await expect(listClientsForSelector(1, signal())).resolves.toEqual(page);
  await expect(listClients(1, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).search)).toEqual([
    "?limit=20&offset=0", "?limit=20&offset=0&q=Aromos", "?limit=20&offset=0", "?limit=20&offset=0",
  ]);
});

it.each([
  ["HTTP 201", clientPage(), 201],
  ["a legacy legal name", { ...clientPage(), items: [{ ...client, legalName: "á".repeat(201) }] }, 200],
] as const)("rejects %s during unfiltered selector browsing and search while preserving directory decoding", async (_kind, page, status) => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation(async () => Response.json(page, { status })));
  await expect(listClientsForSelector(1, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(listClientsForSelector(1, signal(), "Aromos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(listClients(1, signal())).resolves.toEqual(page);
});

it("retries the exact legacy error once, reports unfiltered searches per call and resets capability", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(legacyFailure())
    .mockResolvedValueOnce(Response.json(clientPage(20)))
    .mockResolvedValueOnce(Response.json(clientPage(40)))
    .mockResolvedValueOnce(Response.json(clientPage()))
    .mockResolvedValueOnce(Response.json(clientPage()));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(2, signal(), " Aromos ")).resolves.toEqual({ ...clientPage(20), searchUnsupported: true });
  expect(isClientSearchUnsupported()).toBe(true);
  expect(clientSearchUnavailableNotice).toBe("Búsqueda no disponible. Recorre las páginas para elegir un cliente.");
  await expect(listClients(3, signal(), "pinos")).resolves.toEqual({ ...clientPage(40), searchUnsupported: true });
  await expect(listClients(1, signal())).resolves.toEqual(clientPage());
  resetClientSearchCapability();
  expect(isClientSearchUnsupported()).toBe(false);
  await expect(listClients(1, signal(), "pinos")).resolves.toEqual(clientPage());
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).search)).toEqual([
    "?limit=20&offset=20&q=Aromos", "?limit=20&offset=20", "?limit=20&offset=40", "?limit=20&offset=0",
    "?limit=20&offset=0&q=pinos",
  ]);
});

it.each(["", "  ", "a".repeat(101), "A\0B", "ac\u0007me"])("rejects invalid supplied q %j before transport even with cached fallback", async term => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(legacyFailure()).mockResolvedValueOnce(Response.json(clientPage()));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, signal(), term)).rejects.toMatchObject({ fields: { "query.q": expect.any(String) } });
  expect(fetcher).not.toHaveBeenCalled();
  await listClients(1, signal(), "Aromos");
  expect(isClientSearchUnsupported()).toBe(true);
  await expect(listClients(1, signal(), term)).rejects.toMatchObject({ fields: { "query.q": expect.any(String) } });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("preserves a genuine query.q validation error with search feedback", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED", message: "private server text", details: [{ field: "query.q", code: "OUT_OF_RANGE" }],
  }, { status: 400 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({
    code: "VALIDATION_FAILED", status: 400,
    message: "No pudimos cargar los clientes. Revisa los filtros indicados y vuelve a intentarlo.",
    fields: { "query.q": "Usa como máximo 100 caracteres para buscar clientes." },
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(isClientSearchUnsupported()).toBe(false);
});

it.each([
  [400, { code: "BAD_REQUEST", details: [legacyDetail] }],
  [400, { code: "VALIDATION_FAILED", details: [{ field: "query", code: "INVALID_TYPE" }] }],
  [400, { code: "VALIDATION_FAILED", details: [{ field: "query.q", code: "UNEXPECTED_PARAMETER" }] }],
  [400, { code: "VALIDATION_FAILED", details: [legacyDetail, { field: "query.limit", code: "OUT_OF_RANGE" }] }],
  [400, { code: "VALIDATION_FAILED", details: [{ ...legacyDetail, value: "Aromos" }] }],
  [400, { code: "VALIDATION_FAILED", details: [legacyDetail], message: "private server text" }],
  [401, { code: "SESSION_REQUIRED" }],
  [403, { code: "FORBIDDEN" }],
  [500, { code: "VALIDATION_FAILED", details: [legacyDetail] }],
] as const)("does not retry unrelated HTTP %s errors on client searches (%j)", async (status, body) => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ status });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(isClientSearchUnsupported()).toBe(false);
});

it("matches client search feedback to documented field and code pairs without falling back", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED",
    details: [
      legacyDetail,
      { field: "query.limit", code: "OUT_OF_RANGE" },
      { field: "query.offset", code: "INVALID_FORMAT" },
      { field: "query.limit", code: "DUPLICATE" },
      { field: "query.q", code: "FUTURE_CODE" },
      { field: "rut", code: "DUPLICATE" },
      { field: "query.page", code: "OUT_OF_RANGE" },
    ],
  }, { status: 400 }));
  vi.stubGlobal("fetch", fetcher);
  const error = await listClients(1, signal(), "Aromos").catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(ClientFailure);
  expect((error as ClientFailure).fields).toEqual({
    query: "La solicitud contiene campos no permitidos. Actualiza la página e inténtalo de nuevo.",
    "query.limit": "Selecciona una página y un tamaño de lista válidos.",
    "query.offset": "Revisa el formato de este campo.",
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(isClientSearchUnsupported()).toBe(false);
});

it("keeps pagination feedback on unfiltered browsing without attaching search errors", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED",
    details: [
      { field: "query.limit", code: "INVALID_TYPE" },
      { field: "query.q", code: "REQUIRED" },
    ],
  }, { status: 400 })));
  const error = await listClients(1, signal()).catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(ClientFailure);
  expect((error as ClientFailure).fields).toEqual({ "query.limit": "Revisa el tipo de dato de este campo." });
});

it("does not retry a failed legacy fallback or a request without q", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(legacyFailure())
    .mockResolvedValueOnce(legacyFailure()).mockResolvedValueOnce(legacyFailure());
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, signal())).rejects.toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(isClientSearchUnsupported()).toBe(false);
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(isClientSearchUnsupported()).toBe(true);
});

it("does not retry or cache the fallback when the search was cancelled", async () => {
  const controller = new AbortController();
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
    controller.abort();
    return legacyFailure();
  });
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, controller.signal, "Aromos")).rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(isClientSearchUnsupported()).toBe(false);
});

it.each(["unfiltered", "search", "fallback", "cached browse"] as const)("discards a successful %s page after cancellation", async mode => {
  const controller = new AbortController();
  const fetcher = vi.fn<typeof fetch>();
  if (mode === "fallback" || mode === "cached browse") fetcher.mockResolvedValueOnce(legacyFailure());
  if (mode === "cached browse") fetcher.mockResolvedValueOnce(Response.json(clientPage()));
  fetcher.mockImplementationOnce(async () => {
    controller.abort();
    return Response.json(clientPage());
  });
  vi.stubGlobal("fetch", fetcher);
  if (mode === "cached browse") await listClients(1, signal(), "Aromos");
  const pending = mode === "unfiltered" ? listClients(1, controller.signal) : listClients(1, controller.signal, "Aromos");
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).toHaveBeenCalledTimes(mode === "cached browse" ? 3 : mode === "fallback" ? 2 : 1);
});

it.each([undefined, "Aromos"])("skips client list transport for an already cancelled request with q=%j", async q => {
  const controller = new AbortController();
  controller.abort();
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, controller.signal, q)).rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).not.toHaveBeenCalled();
});

it("does not retry a client search after the network fails", async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ code: "NETWORK" });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(isClientSearchUnsupported()).toBe(false);
});

it("requires exactly 200 on client selector lists", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(clientPage(), { status: 201 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(1, signal(), "Aromos")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
