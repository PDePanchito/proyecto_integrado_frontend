import { afterEach, expect, it, vi } from "vitest";
import { getClient, listClients, saveClient, deleteClient, clientError, ClientFailure } from "./client-api";
import { clientFixture as client } from "./client.fixtures";

const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());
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
