import { afterEach, expect, it, vi } from "vitest";
import { getSupplier, listSuppliers, saveSupplier, setSupplierActive, SupplierFailure, supplierError } from "./supplier-api";
import { supplierDraft } from "./supplier";
import { supplierFixture as supplier, supplierWithoutBankFixture } from "./supplier.fixtures";
import { validateSupplier } from "./supplier-validation";

const signal = () => new AbortController().signal;
const input = (value = supplier, mode: "create" | "edit" | "contact" = "edit") => validateSupplier(supplierDraft(value), mode).value;
const sent = (fetcher: ReturnType<typeof vi.fn>, index = 0) => JSON.parse(fetcher.mock.calls[index][1].body);
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("lists with limit/offset only by default and rejects pagination overflow before transport", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ items: [supplierWithoutBankFixture], total: 21, limit: 20, offset: 20 }));
  vi.stubGlobal("fetch", fetcher);
  expect((await listSuppliers({ page: 2 }, signal())).items[0]).toEqual(supplierWithoutBankFixture);
  expect(fetcher.mock.calls[0][0].href).toMatch(/\/api\/suppliers\?limit=20&offset=20$/);
  expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: "same-origin", cache: "no-store" });
  expect(() => listSuppliers({ page: 107374184 }, signal())).toThrow(); expect(fetcher).toHaveBeenCalledTimes(1);
});
it("sends a trimmed search and the status filter only when present", async () => {
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ items: [], total: 0, limit: 20, offset: 0 })));
  vi.stubGlobal("fetch", fetcher);
  await listSuppliers({ page: 1, q: "  66.666.666-6 & 100%_ ", isActive: false }, signal());
  await listSuppliers({ page: 1, q: "   ", isActive: true }, signal());
  expect(fetcher.mock.calls.map(([url]) => new URL(url).search)).toEqual([
    "?limit=20&offset=0&q=66.666.666-6+%26+100%25_&isActive=false", "?limit=20&offset=0&isActive=true"]);
});
it("names the supplier list in load failures", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "BAD_REQUEST" }, { status: 422 })));
  await expect(listSuppliers({ page: 1 }, signal())).rejects.toMatchObject({ message: expect.stringMatching(/^No se pudo cargar el listado de proveedores: /) });
});
it.each([
  {}, { items: [], total: -1, limit: 20, offset: 0 }, { items: [], total: 0, limit: 1, offset: 0 },
  { items: [], total: 0, limit: 20, offset: 20 }, { items: [{}], total: 1, limit: 20, offset: 0 },
])("rejects malformed list envelopes %j", async body => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
  await expect(listSuppliers({ page: 1 }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([
  { supplierCode: "prv-01" }, { supplierCode: 1 }, { rut: "66.666.666-6" }, { paymentDays: 366 }, { paymentDays: 1.5 }, { paymentDays: "30" },
  { isActive: "true" }, { isActive: undefined }, { paymentTerms: 30 }, { contact: { name: "Nombre", email: null } }, { version: 0 },
  { bankAccount: {} }, { bankAccount: { bank: "Banco", accountType: "otra", accountNumber: "1234" } }, { bankAccount: "1234" },
  { createdAt: "ayer" },
])("rejects malformed supplier fields %j", async invalid => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...supplier, ...invalid })));
  await expect(getSupplier(21, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("accepts a detail with a null account or without the bankAccount key", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ ...supplier, bankAccount: null }))
    .mockResolvedValueOnce(Response.json(supplierWithoutBankFixture)));
  expect((await getSupplier(21, signal())).bankAccount).toBeNull();
  expect(await getSupplier(21, signal())).not.toHaveProperty("bankAccount");
});
it("sends create with code and account, and never sends identity metadata", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json(supplier, { status: 201 })); vi.stubGlobal("fetch", fetcher);
  await saveSupplier(input(supplier, "create"), undefined, "create", signal());
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "POST", headers: { "X-Omega-Request": "1", "Content-Type": "application/json" } });
  expect(sent(fetcher)).toEqual({
    supplierCode: "PRV-01", rut: supplier.rut, legalName: supplier.legalName, businessLine: supplier.businessLine, contact: supplier.contact,
    paymentDays: 30, paymentTerms: null, bankAccount: supplier.bankAccount,
  });
});
it("requires 201 for create and 200 for edits", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(supplier, { status: 200 })));
  await expect(saveSupplier(input(supplier, "create"), undefined, "create", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(supplier, { status: 201 })));
  await expect(saveSupplier(input(), supplier, "edit", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("sends bank data in a Finance edit only when it changed", async () => {
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json(supplier))); vi.stubGlobal("fetch", fetcher);
  await saveSupplier(input(), supplier, "edit", signal());
  const changed = input(); changed.bankAccount = { ...supplier.bankAccount!, accountNumber: "DEMO-0000-0002" };
  await saveSupplier(changed, supplier, "edit", signal());
  const removed = input(); removed.bankAccount = null;
  await saveSupplier(removed, supplier, "edit", signal());
  await saveSupplier(input(supplierWithoutBankFixture), supplierWithoutBankFixture, "edit", signal());
  expect(fetcher.mock.calls.map(call => call[1].method)).toEqual(["PATCH", "PATCH", "PATCH", "PATCH"]);
  expect(sent(fetcher, 0)).toEqual({ rut: supplier.rut, legalName: supplier.legalName, businessLine: supplier.businessLine,
    contact: supplier.contact, paymentDays: 30, paymentTerms: null, version: 1 });
  expect(sent(fetcher, 1).bankAccount).toEqual({ bank: "Banco Demo", accountType: "corriente", accountNumber: "DEMO-0000-0002" });
  expect(sent(fetcher, 2)).toMatchObject({ bankAccount: null, version: 1 });
  expect(sent(fetcher, 3)).not.toHaveProperty("bankAccount");
  for (let index = 0; index < 4; index++) expect(sent(fetcher, index)).not.toHaveProperty("supplierCode");
});
it("limits Management to contact and sends activation changes with the version", async () => {
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json(supplier))); vi.stubGlobal("fetch", fetcher);
  await saveSupplier(input(supplierWithoutBankFixture, "contact"), supplierWithoutBankFixture, "contact", signal());
  await setSupplierActive(supplier, false, signal());
  expect(sent(fetcher, 0)).toEqual({ contact: supplier.contact, version: 1 });
  expect(sent(fetcher, 1)).toEqual({ isActive: false, version: 1 });
  expect(fetcher.mock.calls[1][0].href).toMatch(/\/api\/suppliers\/21$/);
});
it("maps duplicate, format and range details to the supplier fields", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "VALIDATION_FAILED", details: [
    { field: "rut", code: "DUPLICATE" }, { field: "supplierCode", code: "DUPLICATE" }, { field: "paymentDays", code: "OUT_OF_RANGE" },
    { field: "contact", code: "REQUIRED" }, { field: "bankAccount.accountNumber", code: "INVALID_FORMAT" }, { field: "bankAccount", code: "INVALID_TYPE" },
    { field: "legalName", code: "SOMETHING_NEW" }, { field: "constructor", code: "REQUIRED" }, { field: "rut" }, "rut",
  ] }, { status: 400 })));
  const failure = await saveSupplier(input(supplier, "create"), undefined, "create", signal()).catch(error => error);
  expect(failure).toBeInstanceOf(SupplierFailure);
  expect(failure.fields).toEqual({
    rut: "Este RUT ya está registrado como proveedor. Revisa el proveedor existente.",
    supplierCode: "Este código ya está asignado a otro proveedor.",
    paymentDays: "Ingresa un número entero de días entre 0 y 365.",
    "contact.email": "Ingresa un correo electrónico o un teléfono de contacto.",
    "bankAccount.accountNumber": "Ingresa el número de cuenta con números, letras o guiones (4 a 30 caracteres).",
    "bankAccount.bank": "Revisa el tipo de dato de este campo.",
    legalName: "Revisa este campo. El servidor rechazó su valor.",
  });
  expect(supplierError(failure)).toMatch(/No pudimos guardar el proveedor/);
});
it("uses a neutral duplicate RUT message when editing a supplier", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "VALIDATION_FAILED", details: [
    { field: "rut", code: "DUPLICATE" }, { field: "supplierCode", code: "DUPLICATE" },
  ] }, { status: 400 })));
  const failure = await saveSupplier(input(), supplier, "edit", signal()).catch(error => error);
  expect(failure).toBeInstanceOf(SupplierFailure);
  expect(failure.fields.rut).toBe("Este RUT pertenece a otro registro. Revisa el RUT antes de guardar.");
  expect(failure.fields.supplierCode).toBe("Este código ya está asignado a otro proveedor.");
});
it.each([
  [409, { code: "VERSION_CONFLICT" }, /cambió mientras lo editabas/], [404, { code: "NOT_FOUND" }, /no está disponible/],
  [500, { code: "INTERNAL_ERROR" }, /servidor no pudo/], [403, { code: "FORBIDDEN" }, /no tiene permiso/],
])("explains HTTP %s in Spanish", async (status, body, message) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body, { status })));
  const failure = await saveSupplier(input(), supplier, "edit", signal()).catch(error => error);
  expect(supplierError(failure)).toMatch(message);
});
const operations = [
  ["list", (abort: AbortSignal) => listSuppliers({ page: 1 }, abort)],
  ["detail", (abort: AbortSignal) => getSupplier(21, abort)],
  ["create", (abort: AbortSignal) => saveSupplier(input(supplier, "create"), undefined, "create", abort)],
  ["edit", (abort: AbortSignal) => saveSupplier(input(), supplier, "edit", abort)],
  ["status change", (abort: AbortSignal) => setSupplierActive(supplier, false, abort)],
] as const;
async function observeSessionEnd(test: (required: ReturnType<typeof vi.fn>) => Promise<void>) {
  const required = vi.fn(); window.addEventListener("omega:session-required", required);
  try { await test(required); } finally { window.removeEventListener("omega:session-required", required); }
}
it.each(operations)("ends the session on a complete 401 from the %s request", (_name, run) => observeSessionEnd(async required => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })));
  await expect(run(signal())).rejects.toMatchObject({ status: 401, code: "SESSION_REQUIRED" });
  expect(required).toHaveBeenCalledOnce();
}));
it.each(operations)("keeps a 401 whose body stalls past the deadline and ends the session for the %s request", (_name, run) => observeSessionEnd(async required => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const cancel = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new ReadableStream({ cancel }), { status: 401 })));
  const rejected = expect(run(signal())).rejects.toMatchObject({ status: 401, code: "HTTP_401" });
  await vi.advanceTimersByTimeAsync(14_999);
  expect(required).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await rejected;
  expect(required).toHaveBeenCalledOnce(); expect(cancel).toHaveBeenCalledOnce();
}));
it.each(operations)("does not end the session when the caller cancels the %s request before its 401 arrives", (_name, run) => observeSessionEnd(async required => {
  let respond!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise<Response>(resolve => { respond = resolve; })));
  const controller = new AbortController();
  const pending = run(controller.signal);
  controller.abort();
  respond(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  await expect(pending).rejects.toBe(controller.signal.reason);
  expect(required).not.toHaveBeenCalled();
}));
it.each(operations)("does not end the session when the caller cancels the %s request while its 401 body stalls", (_name, run) => observeSessionEnd(async required => {
  const cancel = vi.fn();
  const fetcher = vi.fn().mockResolvedValue(new Response(new ReadableStream({ cancel }), { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  const controller = new AbortController();
  const pending = run(controller.signal);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  await new Promise(resolve => setTimeout(resolve, 0));
  controller.abort();
  await expect(pending).rejects.toBe(controller.signal.reason);
  expect(cancel).toHaveBeenCalledOnce(); expect(required).not.toHaveBeenCalled();
}));
