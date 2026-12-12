import { afterEach, expect, it, vi } from "vitest";
import {
  createReceivable, explainReceivablesApiError, getReceivable, isUncertainReceivablesWrite,
  listReceivablePayments, listReceivables, postReceivablePayment, ReceivablesValidationError,
  type ReceivableDto,
} from "./receivables-api";

const documentKey = "b4ef149d-4df8-47a7-8092-2d4e639b204b";
const paymentKey = "62ce3a39-3993-4fbb-8e51-b64cb58c1b78";
const createInput = {
  clientId: "12", jobId: "31", documentNumber: " FV-1041 ", amount: "100000,0", dueOn: "2026-12-05",
};
const paymentInput = {
  documentId: "41", date: "2026-12-04", amount: "30000.00", reference: " TR-4012 ", idempotencyKey: paymentKey,
};
const created: ReceivableDto = {
  id: 41, clientId: 12, clientName: "Cliente de ejemplo", jobId: 31, jobName: "Obra de ejemplo",
  documentNumber: "FV-1041", currency: "CLP", amount: "100000.00", paidAmount: "0.00", balance: "100000.00",
  paymentCount: 0, dueOn: "2026-12-05", status: "overdue",
};
const partialPayment = { ...created, paidAmount: "30000.00", balance: "70000.00", paymentCount: 1 };
const payment = {
  id: 73, documentId: 41, paidOn: "2026-12-04", amount: "30000.00", reference: "TR-4012",
  registeredAt: "2026-12-04T16:00:00.000Z",
  registeredBy: { id: 8, username: "finance.demo", displayName: "Finanzas Demo" },
};
const receipt = { payment, balance: "70000.00" };

function stubFetch() {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => vi.unstubAllGlobals());

it("reads filtered documents, detail and payment history via the same-origin session", async () => {
  const page = { items: [partialPayment], total: 2, limit: 1, offset: 1 };
  const history = { items: [payment], total: 1, limit: 20, offset: 0 };
  const fetcher = stubFetch().mockResolvedValueOnce(Response.json(page))
    .mockResolvedValueOnce(Response.json(partialPayment)).mockResolvedValueOnce(Response.json(history));

  await expect(listReceivables({ status: "overdue", limit: 1, offset: 1 })).resolves.toEqual(page);
  await expect(getReceivable(41)).resolves.toEqual(partialPayment);
  await expect(listReceivablePayments(41)).resolves.toEqual(history);
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
    `${window.location.origin}/api/receivables?limit=1&offset=1&status=overdue`,
    `${window.location.origin}/api/receivables/41`,
    `${window.location.origin}/api/receivables/41/payments?limit=20&offset=0`,
  ]);
  for (const [, options] of fetcher.mock.calls) {
    expect(options).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" });
    expect(options?.body).toBeUndefined();
  }
});

it("serializes numeric IDs and normalizes a client-only document without including a job field", async () => {
  const clientOnly = { ...created, jobId: null, jobName: null };
  const fetcher = stubFetch().mockResolvedValueOnce(Response.json(clientOnly, { status: 201 }));
  await expect(createReceivable({ ...createInput, jobId: undefined }, documentKey)).resolves.toEqual(clientOnly);

  const [url, options] = fetcher.mock.calls[0];
  expect(String(url)).toBe(`${window.location.origin}/api/receivables`);
  expect(options).toMatchObject({
    method: "POST", credentials: "same-origin", cache: "no-store",
    body: JSON.stringify({ clientId: 12, documentNumber: "FV-1041", amount: "100000.00", dueOn: "2026-12-05" }),
    headers: { "Content-Type": "application/json", "X-Omega-Request": "1", "Idempotency-Key": documentKey },
  });
});

it("recognizes a lost document response and reuses the exact payload and key on retry", async () => {
  const fetcher = stubFetch().mockRejectedValueOnce(new TypeError("Network failure"))
    .mockResolvedValueOnce(Response.json(created, { status: 201 }));

  await expect(createReceivable(createInput, documentKey)).rejects.toSatisfy(isUncertainReceivablesWrite);
  expect(fetcher).toHaveBeenCalledOnce();
  await expect(createReceivable(createInput, documentKey)).resolves.toEqual(created);
  const [first, retry] = fetcher.mock.calls.map(([, options]) => options!);
  expect(first.body).toBe(JSON.stringify({
    clientId: 12, jobId: 31, documentNumber: "FV-1041", amount: "100000.00", dueOn: "2026-12-05",
  }));
  expect(retry.body).toBe(first.body);
  expect(retry.headers).toEqual(first.headers);
});

it.each([
  [429, () => new Response("<h1>Rate limited</h1>", { status: 429 })],
  [403, () => new Response("<h1>Proxy rejection</h1>", { status: 403 })],
  [409, () => Response.json({ code: "UNKNOWN_CONFLICT" }, { status: 409 })],
] as const)("preserves an uncertain write after a generic HTTP %i response on replay", async (status, proxyResponse) => {
  const fetcher = stubFetch().mockRejectedValueOnce(new TypeError("Response lost after commit"))
    .mockResolvedValueOnce(proxyResponse())
    .mockResolvedValueOnce(Response.json(receipt, { status: 201 }));

  await expect(postReceivablePayment(paymentInput)).rejects.toSatisfy(isUncertainReceivablesWrite);
  await expect(postReceivablePayment(paymentInput)).rejects.toSatisfy((error: unknown) => {
    expect(error).toMatchObject({ code: `HTTP_${status}`, status });
    return isUncertainReceivablesWrite(error);
  });
  await expect(postReceivablePayment(paymentInput)).resolves.toEqual(receipt);
  const writes = fetcher.mock.calls.map(([, options]) => ({ body: options?.body, headers: options?.headers }));
  expect(writes).toEqual([writes[0], writes[0], writes[0]]);
});

it("treats a mismatched payment receipt as uncertain and verifies the original payment on replay", async () => {
  const fetcher = stubFetch()
    .mockResolvedValueOnce(Response.json({ ...receipt, payment: { ...payment, reference: "Otra referencia" } }, { status: 201 }))
    .mockResolvedValueOnce(Response.json(receipt, { status: 201 }));

  await expect(postReceivablePayment(paymentInput)).rejects.toSatisfy(isUncertainReceivablesWrite);
  expect(fetcher).toHaveBeenCalledOnce();
  await expect(postReceivablePayment(paymentInput)).resolves.toEqual(receipt);
  const [[url, first], [, retry]] = fetcher.mock.calls;
  expect(String(url)).toBe(`${window.location.origin}/api/receivables/41/payments`);
  expect(first).toMatchObject({
    method: "POST", cache: "no-store", credentials: "same-origin",
    body: JSON.stringify({ paidOn: "2026-12-04", amount: "30000.00", reference: "TR-4012" }),
    headers: { "Content-Type": "application/json", "X-Omega-Request": "1", "Idempotency-Key": paymentKey },
  });
  expect(retry?.body).toBe(first?.body);
  expect(retry?.headers).toEqual(first?.headers);
});

it("rejects invalid input locally before starting a write", async () => {
  const fetcher = stubFetch();
  await expect(createReceivable({ ...createInput, clientId: "12e1" }, documentKey)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(postReceivablePayment({ ...paymentInput, amount: "0.00" })).rejects.toSatisfy((error: unknown) =>
    !isUncertainReceivablesWrite(error) && explainReceivablesApiError(error).includes("Revisa la fecha"));
  expect(fetcher).not.toHaveBeenCalled();
});

it("distinguishes a definitive balance conflict from a server failure and hides server text", async () => {
  stubFetch()
    .mockResolvedValueOnce(Response.json({ code: "PAYMENT_EXCEEDS_BALANCE", message: "Private backend details" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ code: "INTERNAL_ERROR", message: "Private backend details" }, { status: 500 }));

  await expect(postReceivablePayment(paymentInput)).rejects.toSatisfy((error: unknown) => {
    expect(error).toMatchObject({ code: "PAYMENT_EXCEEDS_BALANCE", status: 409 });
    expect(explainReceivablesApiError(error)).toBe("El monto supera el saldo pendiente. Actualiza el documento y revisa el monto del abono.");
    expect(isUncertainReceivablesWrite(error, true)).toBe(false);
    return !isUncertainReceivablesWrite(error);
  });
  await expect(postReceivablePayment(paymentInput)).rejects.toSatisfy(isUncertainReceivablesWrite);
});

it("maps validation fields to safe Spanish messages and drops unrecognized fields", async () => {
  stubFetch().mockResolvedValueOnce(Response.json({
    code: "VALIDATION_FAILED", message: "Private backend details",
    details: [{ field: "paidOn", code: "INVALID_FORMAT" }, { field: "private field name", code: "INVALID_FORMAT" }],
  }, { status: 400 }));

  await expect(postReceivablePayment(paymentInput)).rejects.toSatisfy((error: unknown) => {
    expect(error).toBeInstanceOf(ReceivablesValidationError);
    expect(error).toMatchObject({ fields: { paidOn: expect.stringMatching(/fecha del abono/i) } });
    expect(explainReceivablesApiError(error)).not.toMatch(/private/i);
    return !isUncertainReceivablesWrite(error);
  });
});

it.each([["FORBIDDEN", 403], ["NOT_FOUND", 404]] as const)("keeps a replay uncertain after %s without changing the first attempt", async (code, status) => {
  stubFetch().mockResolvedValueOnce(Response.json({ code }, { status }));

  await expect(postReceivablePayment(paymentInput)).rejects.toSatisfy((error: unknown) => {
    expect(error).toMatchObject({ code, status });
    expect(isUncertainReceivablesWrite(error)).toBe(false);
    return isUncertainReceivablesWrite(error, true);
  });
});

it("signals an expired session and keeps an unauthorized role signed in", async () => {
  const dispatch = vi.spyOn(window, "dispatchEvent");
  stubFetch()
    .mockResolvedValueOnce(Response.json({ code: "FORBIDDEN" }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }))
    .mockResolvedValueOnce(new Response("<h1>Session required</h1>", { status: 401 }));
  await expect(listReceivables()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  expect(dispatch.mock.calls.filter(([event]) => event.type === "omega:session-required")).toHaveLength(0);
  await expect(listReceivablePayments(41)).rejects.toMatchObject({ status: 401, code: "SESSION_REQUIRED" });
  expect(dispatch.mock.calls.filter(([event]) => event.type === "omega:session-required")).toHaveLength(1);
  await expect(postReceivablePayment(paymentInput)).rejects.toSatisfy((error: unknown) => {
    expect(error).toMatchObject({ status: 401, code: "HTTP_401" });
    expect(isUncertainReceivablesWrite(error)).toBe(false);
    return isUncertainReceivablesWrite(error, true);
  });
  expect(dispatch.mock.calls.filter(([event]) => event.type === "omega:session-required")).toHaveLength(2);
});
