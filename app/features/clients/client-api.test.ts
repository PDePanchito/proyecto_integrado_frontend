import { afterEach, expect, it, vi } from "vitest";
import {
  getClient, listClients, saveClient, deleteClient, clientError, ClientFailure, listClientsForSelector,
  clientSearchUnavailableNotice, clientSelectorError, isClientSearchUnsupported, resetClientSearchCapability,
} from "./client-api";
import { AppError } from "../../lib/http/errors";
import { clientFixture as client } from "./client.fixtures";

const signal = () => new AbortController().signal;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetClientSearchCapability();
});
it("uses limit/offset only and rejects pagination overflow before transport", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ items: [client], total: 21, limit: 20, offset: 20 }));
  vi.stubGlobal("fetch", fetcher);
  expect((await listClients(2, signal())).items[0]).toEqual(client);
  expect(fetcher.mock.calls[0][0].search).toBe("?limit=20&offset=20");
  expect(() => listClients(107374184, signal())).toThrow(); expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([400, 403, 422, 429])("uses plural feedback for client list HTTP %s", async status => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ code: "BAD_REQUEST" }, { status }));
  vi.stubGlobal("fetch", fetcher);
  const feedback = { status, message: expect.stringMatching(/^No se pudieron cargar los clientes: /) };
  await expect(listClients(1, signal())).rejects.toMatchObject(feedback);
  await expect(listClientsForSelector(1, signal())).rejects.toMatchObject(feedback);
  expect(fetcher).toHaveBeenCalledTimes(2);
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

it("creates a client with omitted nullable fields using the original POST DTO", async () => {
  const input = {
    rut: client.rut, legalName: client.legalName, businessLine: client.businessLine,
    address: { line: client.address.line, commune: client.address.commune, region: client.address.region },
    contact: { name: client.contact.name, email: client.contact.email },
  };
  const receipt = { ...client, version: 1 };
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(receipt, { status: 201 }));
  vi.stubGlobal("fetch", fetcher);
  // Exercise the wire-shaped caller that omits the form model's nullable keys.
  await expect(saveClient(input as Parameters<typeof saveClient>[0], undefined, false, signal())).resolves.toEqual(receipt);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(new URL("/api/clients", window.location.origin), {
    credentials: "same-origin", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal),
    method: "POST", headers: { "Content-Type": "application/json", "X-Omega-Request": "1" },
    body: JSON.stringify({ ...input, representative: null }),
  });
});

const selectorPage = (record = client, offset = 0) => ({ items: [record], total: offset + 1, limit: 20, offset });
const unsupported = { code: "VALIDATION_FAILED", details: [{ field: "query", code: "UNEXPECTED_PARAMETER" }] };
const listOptions = { credentials: "same-origin", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) };
const searchUrl = (search: string) => new URL(`/api/clients?${search}`, window.location.origin);

it("sends only the encoded, trimmed search and standard GET options", async () => {
  const body = selectorPage(client, 20);
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClients(2, signal(), "  A&B %_/é  ")).resolves.toEqual(body);
  const url = searchUrl("limit=20&offset=20&q=A%26B+%25_%2F%C3%A9");
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(url, listOptions);
  expect(new Request(url, fetcher.mock.calls[0][1]).method).toBe("GET");
});

it("returns an empty search page without marking search unsupported", async () => {
  const emptyPage = { items: [], total: 0, limit: 20, offset: 0 };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(emptyPage, { status: 200 }))
    .mockResolvedValueOnce(Response.json(selectorPage()));
  vi.stubGlobal("fetch", fetcher);

  const result = await listClientsForSelector(1, signal(), "No match");

  expect(fetcher).toHaveBeenCalledExactlyOnceWith(searchUrl("limit=20&offset=0&q=No+match"), listOptions);
  expect(result).toEqual(emptyPage);
  expect(isClientSearchUnsupported()).toBe(false);
});

it("retries an unsupported search once, caches the capability, and resets it", async () => {
  const body = selectorPage();
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(unsupported, { status: 400 }))
    .mockResolvedValueOnce(Response.json(body))
    .mockResolvedValueOnce(Response.json(body))
    .mockResolvedValueOnce(Response.json(body));
  vi.stubGlobal("fetch", fetcher);
  expect(isClientSearchUnsupported()).toBe(false);
  await expect(listClients(1, signal(), "a")).resolves.toEqual({ ...body, searchUnsupported: true });
  expect(isClientSearchUnsupported()).toBe(true);
  expect(clientSearchUnavailableNotice).toBe("Búsqueda no disponible. Recorre las páginas para elegir un cliente.");
  await expect(listClientsForSelector(1, signal(), "b")).resolves.toEqual({ ...body, searchUnsupported: true });
  resetClientSearchCapability();
  await expect(listClientsForSelector(1, signal(), "c")).resolves.toEqual(body);
  expect(fetcher.mock.calls).toEqual([
    [searchUrl("limit=20&offset=0&q=a"), listOptions], [searchUrl("limit=20&offset=0"), listOptions],
    [searchUrl("limit=20&offset=0"), listOptions], [searchUrl("limit=20&offset=0&q=c"), listOptions],
  ]);
});

it("retries search after the session-required event", async () => {
  const body = selectorPage();
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(unsupported, { status: 400 }))
    .mockResolvedValueOnce(Response.json(body))
    .mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))
    .mockResolvedValueOnce(Response.json(body));
  vi.stubGlobal("fetch", fetcher);

  await expect(listClientsForSelector(1, signal(), "a")).resolves.toEqual({ ...body, searchUnsupported: true });
  expect(isClientSearchUnsupported()).toBe(true);
  // The inherited list dispatches the same window event when a session expires.
  await expect(listClients(1, signal())).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
  expect(isClientSearchUnsupported()).toBe(false);
  await expect(listClientsForSelector(1, signal(), "b")).resolves.toEqual(body);
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(fetcher).toHaveBeenNthCalledWith(4, searchUrl("limit=20&offset=0&q=b"), listOptions);
});

it("ignores a delayed legacy rejection after session expiry and a successful new-session search", async () => {
  let finishOldSearch!: (response: Response) => void;
  const oldResponse = new Promise<Response>(resolve => { finishOldSearch = resolve; });
  const body = selectorPage();
  const fetcher = vi.fn<typeof fetch>()
    .mockReturnValueOnce(oldResponse)
    .mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))
    .mockImplementation(async () => Response.json(body));
  vi.stubGlobal("fetch", fetcher);

  const oldSearch = listClientsForSelector(1, signal(), "old").catch((error: unknown) => error);
  await expect(listClients(1, signal())).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
  await expect(listClientsForSelector(1, signal(), "new")).resolves.toEqual(body);
  finishOldSearch(Response.json(unsupported, { status: 400 }));
  const oldResult = await oldSearch;

  await expect(listClientsForSelector(1, signal(), "next")).resolves.toEqual(body);
  expect(fetcher.mock.calls.map(([url]) => (url as URL).searchParams.get("q"))).toEqual(["old", null, "new", "next"]);
  expect(isClientSearchUnsupported()).toBe(false);
  expect(oldResult).toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
});

it("validates the UTF-16 search limit while legacy fallback is cached", async () => {
  vi.useFakeTimers();
  const body = selectorPage();
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(unsupported, { status: 400 }))
    .mockImplementation(async () => Response.json(body));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClientsForSelector(1, signal(), "a")).resolves.toEqual({ ...body, searchUnsupported: true });
  expect(isClientSearchUnsupported()).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(2);

  const message = "Usa un texto de búsqueda de hasta 100 caracteres.";
  await expect(listClientsForSelector(1, signal(), "a".repeat(99) + "🔧")).rejects.toMatchObject({
    status: 400, code: "VALIDATION_FAILED", message, fields: { "query.q": message },
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([false, true])("retries at five minutes and handles another rejection=%s", async rejectsAgain => {
  vi.useFakeTimers();
  const body = selectorPage();
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(unsupported, { status: 400 }))
    .mockImplementation(async () => Response.json(body));
  vi.stubGlobal("fetch", fetcher);
  const browsing = { ...body, searchUnsupported: true };

  await expect(listClientsForSelector(1, signal(), "a")).resolves.toEqual(browsing);
  vi.advanceTimersByTime(299_999);
  expect(isClientSearchUnsupported()).toBe(true);
  await expect(listClientsForSelector(1, signal(), "b")).resolves.toEqual(browsing);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher).toHaveBeenNthCalledWith(3, searchUrl("limit=20&offset=0"), listOptions);

  vi.advanceTimersByTime(1);
  expect(isClientSearchUnsupported()).toBe(false);
  if (rejectsAgain) fetcher.mockResolvedValueOnce(Response.json(unsupported, { status: 400 }));
  await expect(listClientsForSelector(1, signal(), "c")).resolves.toEqual(rejectsAgain ? browsing : body);
  expect(fetcher).toHaveBeenNthCalledWith(4, searchUrl("limit=20&offset=0&q=c"), listOptions);
  expect(isClientSearchUnsupported()).toBe(rejectsAgain);
  if (rejectsAgain) {
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(fetcher).toHaveBeenNthCalledWith(5, searchUrl("limit=20&offset=0"), listOptions);
    vi.advanceTimersByTime(299_999);
    expect(isClientSearchUnsupported()).toBe(true);
    vi.advanceTimersByTime(1);
    await expect(listClientsForSelector(1, signal(), "d")).resolves.toEqual(body);
    expect(fetcher).toHaveBeenNthCalledWith(6, searchUrl("limit=20&offset=0&q=d"), listOptions);
    expect(isClientSearchUnsupported()).toBe(false);
  } else {
    expect(fetcher).toHaveBeenCalledTimes(4);
  }
});

it("preserves the requested offset for fallback and cached client browsing", async () => {
  const lastClient = { ...client, id: 21, legalName: "Client 21" };
  const secondPage = selectorPage(lastClient, 20);
  const thirdPage = { items: [], total: 21, limit: 20, offset: 40 };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(unsupported, { status: 400 }))
    .mockResolvedValueOnce(Response.json(secondPage))
    .mockResolvedValueOnce(Response.json(thirdPage));
  vi.stubGlobal("fetch", fetcher);

  await expect(listClientsForSelector(2, signal(), "Client")).resolves.toEqual({ ...secondPage, searchUnsupported: true });
  expect(fetcher.mock.calls).toEqual([
    [searchUrl("limit=20&offset=20&q=Client"), listOptions],
    [searchUrl("limit=20&offset=20"), listOptions],
  ]);

  await expect(listClientsForSelector(3, signal(), "Client")).resolves.toEqual({ ...thirdPage, searchUnsupported: true });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher).toHaveBeenNthCalledWith(3, searchUrl("limit=20&offset=40"), listOptions);
});

it.each([
  [403, unsupported, "a"], [400, unsupported, undefined], [400, { code: "BAD_REQUEST" }, "a"],
  [400, null, "a"], [400, { code: "VALIDATION_FAILED" }, "a"],
  [400, { ...unsupported, details: [null] }, "a"],
  [400, { ...unsupported, details: [{ field: 10, code: "REQUIRED" }, { field: "query.q", code: null }] }, "a"],
  [400, { ...unsupported, details: [{ field: "query.q", code: "UNEXPECTED_PARAMETER" }] }, "a"],
  [400, { ...unsupported, details: [{ field: "query", code: "INVALID_FORMAT" }] }, "a"],
  [400, { ...unsupported, details: [...unsupported.details, { field: "query.limit", code: "OUT_OF_RANGE" }] }, "a"],
] as const)("does not retry selector HTTP %s with %j and q=%s", async (status, body, q) => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClientsForSelector(1, signal(), q)).rejects.toMatchObject({ status });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(isClientSearchUnsupported()).toBe(false);
});

it.each([
  ["query.q", "REQUIRED", "Ingresa un texto de búsqueda."],
  ["query.q", "INVALID_TYPE", "Usa un solo texto de búsqueda."],
  ["query.q", "INVALID_FORMAT", "Revisa el formato del texto de búsqueda."],
  ["query.q", "OUT_OF_RANGE", "Usa un texto de búsqueda de hasta 100 caracteres."],
  ["query.limit", "INVALID_TYPE", "Indica un solo tamaño de lista."],
  ["query.limit", "INVALID_FORMAT", "Indica el tamaño de lista con un número entero."],
  ["query.limit", "OUT_OF_RANGE", "Selecciona una página y un tamaño de lista válidos."],
  ["query.offset", "INVALID_TYPE", "Selecciona una sola página."],
  ["query.offset", "INVALID_FORMAT", "Revisa el formato de la página seleccionada."],
  ["query.offset", "OUT_OF_RANGE", "Selecciona una página y un tamaño de lista válidos."],
] as const)("shows selector feedback for %s / %s without falling back", async (field, code, message) => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({
    code: "VALIDATION_FAILED", message: "Raw server message", details: [{ field, code }],
  }, { status: 400 }));
  vi.stubGlobal("fetch", fetcher);
  const feedback = { status: 400, code: "VALIDATION_FAILED", message, fields: { [field]: message } };
  await expect(listClientsForSelector(1, signal(), "a")).rejects.toMatchObject(feedback);
  await expect(listClients(1, signal(), "a")).rejects.toMatchObject(feedback);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenNthCalledWith(1, searchUrl("limit=20&offset=0&q=a"), listOptions);
  expect(fetcher).toHaveBeenNthCalledWith(2, searchUrl("limit=20&offset=0&q=a"), listOptions);
  expect(isClientSearchUnsupported()).toBe(false);
});

it.each([
  { field: "query.q", code: "FUTURE_CODE" },
  { field: "query.q", code: ["REQUIRED"] },
  { field: ["query.q"], code: "REQUIRED" },
])("uses generic selector feedback for unsupported detail %j", async detail => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED", details: [detail],
  }, { status: 400 })));
  const error = await listClientsForSelector(1, signal(), "a").catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(ClientFailure);
  expect((error as ClientFailure).fields).toEqual({});
  expect(clientSelectorError(error)).toBe("No pudimos cargar los clientes. Revisa los filtros indicados y vuelve a intentarlo.");
});

it("combines selector validation messages and ignores undisclosed paths and codes", async () => {
  const pageMessage = "Selecciona una página y un tamaño de lista válidos.";
  const searchMessage = "Ingresa un texto de búsqueda.";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED",
    details: [
      { field: "query.limit", code: "OUT_OF_RANGE" },
      { field: "query.offset", code: "OUT_OF_RANGE" },
      { field: "query.q", code: "REQUIRED" },
      { field: "query.q", code: "FUTURE_CODE" },
      { field: "query.private", code: "REQUIRED" },
    ],
  }, { status: 400 })));
  const error = await listClientsForSelector(1, signal()).catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(ClientFailure);
  expect((error as ClientFailure).fields).toEqual({
    "query.limit": pageMessage, "query.offset": pageMessage, "query.q": searchMessage,
  });
  expect(clientSelectorError(error)).toBe(`${pageMessage} ${searchMessage}`);
});

it("does not retry a second unsupported response from the unfiltered fallback", async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(unsupported, { status: 400 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClientsForSelector(1, signal(), "a")).rejects.toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  ["i\u0307pek", "İpek"], ["ışık", "IŞIK"], ["STRASSE", "Straße"],
])("accepts the database's search match for %s in %s", async (q, legalName) => {
  const body = selectorPage({ ...client, legalName });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
  await expect(listClientsForSelector(1, signal(), q)).resolves.toEqual(body);
});

it.each([200, 201, 202, 203, 204, 205, 206, 207, 208, 226])("only accepts selector success status 200, received %s", async status => {
  const body = selectorPage();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(status === 204 || status === 205
    ? new Response(null, { status }) : Response.json(body, { status })));
  const pending = listClientsForSelector(1, signal());
  if (status === 200) await expect(pending).resolves.toEqual(body);
  else await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([0, 1.5, 107374184])("rejects invalid selector page %s before fetch", async page => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  await expect(listClientsForSelector(page, signal())).rejects.toMatchObject({ status: 400 });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  { name: "blank", q: "   ", message: "Ingresa un texto de búsqueda." },
  { name: "control character", q: "a\u0000b", message: "Revisa el formato del texto de búsqueda." },
  { name: "control character within a dotted RUT", q: "66.\t666.666-6", message: "Revisa el formato del texto de búsqueda." },
  ...[
    ["101 ASCII units", "a".repeat(101)],
    ["101 units with a surrogate pair", "a".repeat(99) + "🔧"],
    ["100 emojis", "🔧".repeat(100)],
    ["101 units with a lone high surrogate", "a".repeat(100) + "\ud83d"],
    ["101 units in a spaced dotted RUT", "66." + " ".repeat(89) + "666.666-6"],
  ].map(([name, q]) => ({ name, q, message: "Usa un texto de búsqueda de hasta 100 caracteres." })),
])("rejects selector search with $name before fetch", async ({ q, message }) => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  await expect(listClientsForSelector(1, signal(), q)).rejects.toMatchObject({
    status: 400, code: "VALIDATION_FAILED", message, fields: { "query.q": message },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  { name: "one character", q: "a", sent: "a" },
  { name: "a dotted RUT", q: "66.666.666-6", sent: "66666666-6" },
  { name: "a dotted RUT with trailing space", q: "66.666.666-6 ", sent: "66666666-6" },
  { name: "a dotted legal name", q: "Frío S.A.", sent: "Frío S.A." },
  { name: "a legal name with a dotted number", q: "Empresa 1.000", sent: "Empresa 1.000" },
  { name: "a bare dotted number", q: "1.000", sent: "1.000" },
  { name: "100 ASCII units", q: "a".repeat(100), sent: "a".repeat(100) },
  { name: "50 emojis", q: "🔧".repeat(50), sent: "🔧".repeat(50) },
  { name: "100 units with a lone high surrogate", q: "a".repeat(99) + "\ud83d", sent: "a".repeat(99) + "\ufffd" },
])("sends selector search with $name after trimming", async ({ q, sent }) => {
  const body = selectorPage();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body));
  vi.stubGlobal("fetch", fetcher);
  await expect(listClientsForSelector(1, signal(), `  ${q}  `)).resolves.toEqual(body);
  expect(fetcher).toHaveBeenCalledOnce();
  expect((fetcher.mock.calls[0][0] as URL).searchParams.get("q")).toBe(sent);
});

it("uses the exact selector 413 message and keeps the inherited save message", async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({
    code: "PAYLOAD_TOO_LARGE",
  }, { status: 413 }));
  vi.stubGlobal("fetch", fetcher);
  const selectorFailure = await listClientsForSelector(1, signal(), "a").catch((error: unknown) => error);
  expect(selectorFailure).toMatchObject({ status: 413 });
  expect(clientSelectorError(selectorFailure)).toBe("La solicitud supera el tamaño permitido.");
  const saveFailure = await saveClient(client, undefined, false, signal()).catch((error: unknown) => error);
  expect(saveFailure).toMatchObject({ status: 413 });
  expect(clientError(saveFailure)).toBe("La solicitud es demasiado grande. Reduce el tamaño de los datos y vuelve a intentarlo.");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  [401, "Tu sesión terminó.", 1], [403, "no tienes permiso", 0],
  [413, "La solicitud supera el tamaño permitido.", 0], [429, "límite de solicitudes", 0],
] as const)("keeps stalled selector HTTP %s during caller and internal deadlines", async (status, message, events) => {
  vi.useFakeTimers();
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    for (const kind of ["caller", "internal"] as const) {
      listener.mockClear();
      const controller = new AbortController();
      const cancel = vi.fn();
      const stream = new ReadableStream({ cancel });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { status })));
      const pending = listClientsForSelector(1, controller.signal).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(0);
      expect(stream.locked).toBe(true);
      if (kind === "caller") controller.abort(new DOMException("Deadline", "TimeoutError"));
      else await vi.advanceTimersByTimeAsync(15_000);
      const error = await pending;
      expect(error).toMatchObject({ status, code: `HTTP_${status}` });
      expect(clientSelectorError(error)).toContain(message);
      expect(listener).toHaveBeenCalledTimes(events);
      expect(cancel).toHaveBeenCalledOnce();
      expect(stream.locked).toBe(false);
    }
  } finally {
    window.removeEventListener("omega:session-required", listener);
  }
});

it.each([401, 403, 413])("gives navigation precedence over a stalled selector HTTP %s", async status => {
  const caller = new AbortController();
  const cancel = vi.fn();
  const stream = new ReadableStream({ cancel });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { status })));
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    const pending = listClientsForSelector(1, caller.signal);
    await vi.waitFor(() => expect(stream.locked).toBe(true));
    caller.abort();
    await expect(pending).rejects.toBe(caller.signal.reason);
    expect(listener).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener("omega:session-required", listener);
  }
});

it.each([
  [new AppError("TIMEOUT", "cargar", ""), "Omega tardó demasiado"],
  [new DOMException("Deadline", "TimeoutError"), "Omega tardó demasiado"],
  [new AppError("HTTP_504", "cargar", "", 504), "Omega tardó demasiado"],
  [new AppError("NETWORK", "cargar", ""), "No pudimos conectar"],
  [new AppError("INVALID_RESPONSE", "cargar", ""), "formato esperado"],
  [new AppError("HTTP_404", "cargar", "", 404), "No pudimos cargar la lista"],
  [new AppError("HTTP_500", "cargar", "", 500), "El servidor no pudo"],
  [new Error("private"), "No pudimos completar la solicitud"],
] as const)("formats selector failure %s in Spanish", (error, message) => {
  expect(clientSelectorError(error)).toContain(message);
});

it.each([
  [null, 418, "inesperada"],
  [{ code: "VALIDATION_FAILED" }, 400, "campos indicados"],
  [{ code: "VALIDATION_FAILED", details: [{ field: "legalName", code: "FUTURE" }] }, 400, "valor"],
  [{ code: "FUTURE" }, 415, "formato enviado"],
] as const)("keeps inherited client feedback for %j at HTTP %s", async (body, status, message) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body, { status })));
  const error = await saveClient(client, undefined, false, signal()).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ status });
  const feedback = error instanceof ClientFailure && error.fields.legalName || clientError(error);
  expect(feedback).toContain(message);
});

it("keeps the inherited client save status check and formatter", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(client, { status: 200 })));
  const error = await saveClient(client, undefined, false, signal()).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(clientError(error)).toContain("Consulta el listado antes de repetir un cambio");
});

const maxClientFields = {
  ...client,
  legalName: "🔧".repeat(200), businessLine: "b".repeat(200), paymentTerms: "p".repeat(500),
  address: { line: "l".repeat(250), commune: "c".repeat(100), region: "r".repeat(100), postalCode: "p".repeat(20) },
  contact: { name: "n".repeat(150), email: "e".repeat(254 - "@example.test".length) + "@example.test", phone: "+123456789012345" },
  representative: { name: "n".repeat(150), rut: client.rut },
};

it("accepts the selector's maximum-length client fields and compatible extensions", async () => {
  const body = selectorPage({ ...maxClientFields, address: { ...maxClientFields.address, note: { label: "Demo" } } } as typeof client);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
  await expect(listClientsForSelector(1, signal())).resolves.toEqual(body);
});

it.each([
  ["2026-11-26T12:00:00.000123Z", "2026-11-26T12:00:00.000123001Z"],
  ["2026-11-26T12:00:00.100Z", "2026-11-26T12:00:00.1Z"],
])("accepts selector timestamps in chronological order or equal: %s and %s", async (createdAt, updatedAt) => {
  const body = selectorPage({ ...client, createdAt, updatedAt });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
  await expect(listClientsForSelector(1, signal())).resolves.toEqual(body);
});

it("rejects selector timestamps out of order within a millisecond", async () => {
  const body = selectorPage({
    ...client, createdAt: "2026-11-26T12:00:00.000123001Z", updatedAt: "2026-11-26T12:00:00.000123Z",
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
  await expect(listClientsForSelector(1, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  { legalName: maxClientFields.legalName + "a" },
  { businessLine: maxClientFields.businessLine + "a" },
  { paymentTerms: maxClientFields.paymentTerms + "a" },
  { address: { ...maxClientFields.address, line: maxClientFields.address.line + "a" } },
  { address: { ...maxClientFields.address, commune: maxClientFields.address.commune + "a" } },
  { address: { ...maxClientFields.address, region: maxClientFields.address.region + "a" } },
  { address: { ...maxClientFields.address, postalCode: maxClientFields.address.postalCode + "a" } },
  { contact: { ...maxClientFields.contact, name: maxClientFields.contact.name + "a" } },
  { contact: { ...maxClientFields.contact, email: "a" + maxClientFields.contact.email } },
  { contact: { ...maxClientFields.contact, phone: maxClientFields.contact.phone + "1" } },
  { contact: { ...client.contact, email: null, phone: null } },
  { representative: { ...maxClientFields.representative, name: maxClientFields.representative.name + "a" } },
  { representative: { ...maxClientFields.representative, rut: "invalid" } },
  { createdAt: "2026-11-31T12:00:00Z" },
  { updatedAt: "2026-11-25T12:00:00Z" },
])("rejects an invalid stored selector field %j", async invalid => {
  const body = selectorPage({ ...client, ...invalid });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
  await expect(listClientsForSelector(1, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  { ...client, id: 9 },
  { ...client, id: 9, partyId: 6 },
])("rejects duplicate client identities in the selector", async duplicate => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    ...selectorPage(), items: [client, duplicate], total: 2,
  })));
  await expect(listClientsForSelector(1, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("translates selector session expiry once and respects navigation from its listener", async () => {
  const caller = new AbortController();
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    const error = await listClientsForSelector(1, signal()).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ status: 401, code: "SESSION_REQUIRED" });
    expect(listener).toHaveBeenCalledOnce();
    listener.mockImplementationOnce(() => caller.abort());
    await expect(listClientsForSelector(1, caller.signal)).rejects.toBeDefined();
    expect(caller.signal.aborted).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
  } finally {
    window.removeEventListener("omega:session-required", listener);
  }
});
