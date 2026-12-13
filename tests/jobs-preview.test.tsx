import { IncomingMessage, type ServerResponse } from "node:http";
import { Socket } from "node:net";
import { Writable } from "node:stream";
import { setTimeout } from "node:timers/promises";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountIds, clientIds, createV1Seed, jobIds } from "../app/features/jobs/testing/job.fixtures";
import { createJobsMockFetch, createJobsMockHandler } from "../app/features/jobs/testing/job-mock";
import { createJobMockStore } from "../app/features/jobs/testing/job-store";
import { actorCookie, exampleAccountCookie, selectedAccount } from "../examples/jobs/accounts";
import { browserOrigin, jobsMockApi, toRequest, writeResponse } from "../examples/jobs/mock-api-plugin";
import { JobsPreview } from "../examples/jobs/preview";

const port = 43219;
const origin = `http://localhost:${port}`;
const cookie = `${actorCookie}=gerencia.demo`;
const jobPath = `/api/jobs/${jobIds["OBR-001"]}`;
const job = {
  jobCode: "PR2C-TEST", name: "Obra Demo", location: "Chillán", clientId: clientIds["CLI-01"],
  startDate: "2026-11-23", endDate: "2026-12-04", supervisorId: accountIds["supervisor.demo"],
};
const writeHeaders = {
  Origin: origin, Cookie: cookie, "Content-Type": "application/json", "X-Omega-Request": "1",
};
const postHeaders = {
  ...writeHeaders,
  "Idempotency-Key": "a49ad44c-5129-473f-8027-0785b9298cf1",
};
const chunkedHeaders = { "Transfer-Encoding": "chunked" };
const mutationCases = [
  { method: "POST", path: "/api/jobs", headers: postHeaders,
    required: ["name", "location", "clientId", "startDate", "endDate", "jobCode", "supervisorId"] },
  { method: "PATCH", path: jobPath, headers: writeHeaders, required: ["version"] },
  { method: "PUT", path: `${jobPath}/assignments`, headers: writeHeaders,
    required: ["version", "supervisorId", "technicianIds"] },
];

function incoming({ path = "/api/jobs", method = "GET", host = `localhost:${port}`, headers = {}, body }:
  { path?: string; method?: string; host?: string; headers?: Record<string, string>; body?: string | null } = {}) {
  const socket = new Socket();
  Object.defineProperty(socket, "localPort", { value: port });
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = path;
  req.headers.host = host;
  const entries = Object.entries(headers);
  const bytes = typeof body === "string" ? Buffer.from(body) : undefined;
  if (bytes && !entries.some(([name]) => ["content-length", "transfer-encoding"].includes(name.toLowerCase()))) {
    entries.push(["Content-Length", String(bytes.byteLength)]);
  }
  req.rawHeaders = ["Host", host, ...entries.flat()];
  if (bytes) {
    for (let offset = 0; offset < bytes.length; offset += 4096) req.push(bytes.subarray(offset, offset + 4096));
  }
  if (body !== null) req.push(null);
  return req;
}

function outgoing() {
  const chunks: Buffer[] = [];
  const headers = new Map<string, string | string[]>();
  const writable = new Writable({ write(chunk: Buffer, _encoding, done) { chunks.push(chunk); done(); } });
  const res = Object.assign(writable, {
    statusCode: 200,
    setHeader: (name: string, value: string | string[]) => headers.set(name, value),
  }) as unknown as ServerResponse;
  return { res, headers, text: () => Buffer.concat(chunks).toString() };
}

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => Promise<void>;
function startMock() {
  const use = vi.fn<(middleware: Middleware) => void>();
  jobsMockApi().configureServer({ middlewares: { use } } as unknown as ViteDevServer);
  expect(use).toHaveBeenCalledTimes(1);
  return use.mock.calls[0][0];
}

async function dispatch(middleware: Middleware, req: IncomingMessage) {
  const output = outgoing();
  const next = vi.fn();
  await middleware(req, output.res, next);
  return { ...output, next };
}

afterEach(() => {
  document.cookie = exampleAccountCookie("");
  vi.unstubAllGlobals();
});

describe("jobs preview HTTP bridge", () => {
  it.each([
    [`127.0.0.1:${port}`, port, `http://127.0.0.1:${port}`], [`LOCALHOST:${port}`, port, origin],
    [`[::1]:${port}`, port, `http://[::1]:${port}`], ["localhost", 80, "http://localhost"],
    ["localhost:12", port, undefined], [`elsewhere.test:${port}`, port, undefined],
    [undefined, port, undefined], ["localhost", undefined, undefined],
  ] as const)("derives the browser origin for host %s and listener port %s", (host, actualPort, expected) => {
    expect(browserOrigin(host, actualPort)).toBe(expected);
  });

  it.each([
    { path: "/not-an-api?path=/api/jobs" }, { host: "example.test" }, { path: "*" },
    { path: "/api/auth/session", headers: { Cookie: cookie } },
    { path: `${jobPath}/costs`, headers: { Cookie: cookie } },
  ])("falls through for %j", async options => {
    const { next, res } = await dispatch(startMock(), incoming(options));
    expect(next).toHaveBeenCalledExactlyOnceWith();
    expect(res.writableEnded).toBe(false);
  });

  it.each([
    ["gerencia.demo", 200], ["finanzas.demo", 403], ["tecnico.inactivo.demo", 401], ["unknown.demo", 401],
  ])("serves only local synthetic client choices to %s", async (account, status) => {
    const { res, text, headers, next } = await dispatch(startMock(), incoming({
      path: "/api/clients?limit=20&offset=0&q=88888888-8", headers: { Cookie: `${actorCookie}=${account}` },
    }));
    expect(next).not.toHaveBeenCalled(); expect(res.statusCode).toBe(status);
    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("x-omega-mock")).toBe("OMEGA_D3_MOCK_ONLY_V1");
    if (status === 200) expect(JSON.parse(text())).toMatchObject({ total: 1, items: [{ id: clientIds["CLI-02"] }] });
  });

  it("preserves the method, URL, Origin, repeatable headers, and cancellation signal", async () => {
    const body = "unbuffered · Chillán";
    const req = incoming({ method: "POST", headers: { Cookie: cookie, Origin: origin }, body });
    req.rawHeaders.push("X-List", "one", "x-list", "two", "Cookie", "other=1");
    const controller = new AbortController();
    const request = toRequest(req, new URL("/api/jobs?limit=1", origin), controller.signal);
    expect(request.url).toBe(`${origin}/api/jobs?limit=1`);
    expect(request.method).toBe("POST");
    expect(request.headers.get("Origin")).toBe(origin);
    expect(request.headers.get("X-List")).toBe("one, two");
    expect(request.headers.get("Cookie")).toBe(`${cookie}; other=1`);
    expect(request.headers.get("Content-Length")).toBe(String(Buffer.byteLength(body)));
    expect(await request.text()).toBe(body);
    controller.abort();
    expect(request.signal.aborted).toBe(true);
    expect(toRequest(incoming({ method: "HEAD" }), new URL(origin), controller.signal).body).toBeNull();
  });

  it("writes a bodyless response and keeps Set-Cookie fields separate", async () => {
    const { res, headers, text } = outgoing();
    const response = new Response(null, { status: 204, headers: [
      ["Set-Cookie", "a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT"], ["Set-Cookie", "b=2"],
      ["Cache-Control", "no-store"],
    ] });
    await writeResponse(res, response);
    expect(res.statusCode).toBe(204);
    expect(res.writableEnded).toBe(true);
    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("set-cookie")).toEqual(["a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT", "b=2"]);
    expect(text()).toBe("");
  });

  it("uses the chosen account on GET and returns 401 with no session", async () => {
    const middleware = startMock();
    const list = await dispatch(middleware, incoming({ path: "/api/jobs?limit=1", headers: { Cookie: cookie } }));
    expect(list.res.statusCode).toBe(200);
    expect(list.headers.get("cache-control")).toBe("no-store");
    expect(list.headers.get("x-omega-mock")).toBe("OMEGA_D3_MOCK_ONLY_V1");
    expect(JSON.parse(list.text())).toMatchObject({ items: [{ jobCode: "OBR-001" }], total: 3, limit: 1 });
    expect(list.next).not.toHaveBeenCalled();
    for (const headers of [{}, { Cookie: `${actorCookie}=unknown.demo` }] as Record<string, string>[]) {
      const anonymous = await dispatch(middleware, incoming({ headers }));
      expect(anonymous.res.statusCode).toBe(401);
      expect(JSON.parse(anonymous.text())).toEqual({ code: "SESSION_REQUIRED" });
    }
  });

  it("serves the requested agenda page for an authenticated account", async () => {
    const { res, text, next } = await dispatch(startMock(), incoming({
      path: "/api/agenda?status=en_proceso&limit=1&offset=1", headers: { Cookie: cookie },
    }));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(text())).toMatchObject({
      items: [{ id: jobIds["OBR-002"], jobCode: "OBR-002", status: "en_proceso" }],
      total: 2, limit: 1, offset: 1,
    });
  });

  it.each(mutationCases)("requires a body for unframed $method", async ({ method, path, headers }) => {
    const { res, text, next } = await dispatch(startMock(), incoming({ method, path, headers }));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(text())).toEqual({ code: "VALIDATION_FAILED", details: [{ field: "body", code: "REQUIRED" }] });
  });

  it.each([true, false])("skips charset parsing for unframed PATCH (authenticated=%s)", async authenticated => {
    const { Origin, Cookie, "X-Omega-Request": guard } = writeHeaders;
    const { res, text, next } = await dispatch(startMock(), incoming({
      method: "PATCH", path: jobPath, headers: {
        Origin, "X-Omega-Request": guard, "Content-Type": "application/json; charset=latin1",
        ...(authenticated ? { Cookie } : {}),
      },
    }));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(authenticated ? 400 : 401);
    expect(JSON.parse(text())).toEqual(authenticated
      ? { code: "VALIDATION_FAILED", details: [{ field: "body", code: "REQUIRED" }] }
      : { code: "SESSION_REQUIRED" });
  });

  it.each(mutationCases)("rejects latin1 for $method framed with Content-Length: 0", async ({ method, path, headers }) => {
    const { res, text, next } = await dispatch(startMock(), incoming({
      method, path, headers: { ...headers, "Content-Type": "application/json; charset=latin1", "Content-Length": "0" },
      body: "",
    }));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(415);
    expect(JSON.parse(text())).toEqual({ code: "UNSUPPORTED_MEDIA_TYPE" });
  });

  it.each(mutationCases)("validates an empty UTF-8 JSON object for $method framed with Content-Length: 0",
    async ({ method, path, headers, required }) => {
      const { res, text, next } = await dispatch(startMock(), incoming({
        method, path, headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }, body: "",
      }));
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(text())).toEqual({
        code: "VALIDATION_FAILED", details: required.map(field => ({ field, code: "REQUIRED" })),
      });
    });

  it.each([
    { framing: "content-length", headers: writeHeaders },
    { framing: "chunked", headers: { ...writeHeaders, "transfer-encoding": "chunked" } },
  ])("forwards the $framing PATCH body and returns the edited job name", async ({ framing, headers: requestHeaders }) => {
    const name = "Obra Demo Editada";
    const req = incoming({
      path: jobPath, method: "PATCH", headers: requestHeaders, body: JSON.stringify({ version: 1, name }),
    });
    if (framing === "chunked") expect(req.rawHeaders).not.toContain("Content-Length");
    const { res, headers, text, next } = await dispatch(startMock(), req);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(headers.get("x-omega-mock")).toBe("OMEGA_D3_MOCK_ONLY_V1");
    expect(JSON.parse(text())).toMatchObject({ id: jobIds["OBR-001"], name, version: 2 });
  });

  it("forwards the PUT body and returns only the replacement technicians", async () => {
    const technicianId = accountIds["tecnico2.demo"];
    const { res, text, next } = await dispatch(startMock(), incoming({
      path: `${jobPath}/assignments`, method: "PUT", headers: writeHeaders,
      body: JSON.stringify({ version: 1, supervisorId: job.supervisorId, technicianIds: [technicianId] }),
    }));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(text())).toMatchObject({
      id: jobIds["OBR-001"], technicians: [{ id: technicianId }], version: 2,
    });
  });

  it("streams POST through PR 2b, preserves Location and shares one store until restart", async () => {
    const middleware = startMock();
    const send = (headers: Record<string, string>, payload: string, host?: string) =>
      dispatch(middleware, incoming({ method: "POST", headers, body: payload, host }));
    const rejected = await send({ ...postHeaders, Origin: `http://127.0.0.1:${port}` }, JSON.stringify(job));
    expect(rejected.res.statusCode).toBe(403);
    expect(JSON.parse(rejected.text())).toEqual({ code: "REQUEST_ORIGIN_REJECTED" });

    const created = await send({ ...postHeaders, Origin: `http://127.0.0.1:${port}` }, JSON.stringify(job), `127.0.0.1:${port}`);
    expect(created.res.statusCode).toBe(201);
    expect(created.headers.get("cache-control")).toBe("no-store");
    expect(created.headers.get("x-omega-mock")).toBe("OMEGA_D3_MOCK_ONLY_V1");
    const location = created.headers.get("location") as string;
    expect(location).toBe(`/api/jobs/${JSON.parse(created.text()).id}`);

    const req = () => incoming({ path: location, headers: { Cookie: `${actorCookie}=supervisor.demo` } });
    const detail = await dispatch(middleware, req());
    expect(JSON.parse(detail.text())).toMatchObject({ jobCode: job.jobCode });
    expect((await dispatch(startMock(), req())).res.statusCode).toBe(404);

    const tooBig = await send(postHeaders, JSON.stringify({ ...job, description: "x".repeat(120 * 1024) }));
    expect(tooBig.res.statusCode).toBe(413);
    expect(JSON.parse(tooBig.text())).toEqual({ code: "PAYLOAD_TOO_LARGE" });
  });

  it("aborts an incomplete upload when the client disconnects and skips writing", async () => {
    const req = incoming({ method: "POST", headers: { ...postHeaders, ...chunkedHeaders }, body: null });
    const { res, text } = outgoing();
    const next = vi.fn();
    const pending = startMock()(req, res, next);
    res.destroy();
    await pending;
    expect(text()).toBe("");
    expect(next).not.toHaveBeenCalled();
    expect(res.listenerCount("close")).toBe(0);
    req.destroy();
  });

  it("returns 413 after 103 KiB while the upload is still open", async () => {
    const req = incoming({ method: "POST", headers: { ...postHeaders, ...chunkedHeaders }, body: null });
    const pending = dispatch(startMock(), req);
    for (let remaining = 103 * 1024; remaining > 0; remaining -= 4096) {
      req.push(Buffer.alloc(Math.min(remaining, 4096), "x"));
    }
    try {
      const output = await Promise.race([pending, setTimeout(1000, undefined, { ref: false })]);
      expect(output?.res.statusCode, "expected 413 before sending EOF").toBe(413);
      expect(JSON.parse(output!.text())).toEqual({ code: "PAYLOAD_TOO_LARGE" });
      expect(req.readableEnded).toBe(false);
      expect(req.destroyed).toBe(false);
    } finally {
      req.push(null);
      await pending;
    }
  });

  it("does not write a response after a disconnect during a GET", async () => {
    const { res, text } = outgoing();
    const next = vi.fn();
    res.destroy();
    await startMock()(incoming({ headers: { Cookie: cookie } }), res, next);
    expect(text()).toBe("");
    expect(next).not.toHaveBeenCalled();
  });

  it("forwards bridge errors while the connection remains open", async () => {
    const { next } = await dispatch(startMock(), incoming({ method: "TRACE" }));
    expect(next).toHaveBeenCalledExactlyOnceWith(expect.any(TypeError));
  });
});

describe("example account chooser", () => {
  beforeEach(() => vi.stubGlobal("matchMedia", () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  })));

  const select = () => screen.getByRole("combobox", { name: "Elige una cuenta de ejemplo" });
  const clear = () => screen.getByRole("button", { name: "Quitar selección" });

  it("only recognizes one exact fixture alias for the actor cookie", () => {
    expect(selectedAccount(`other=1; ${cookie}`)).toMatchObject({ username: "gerencia.demo", role: "management" });
    for (const invalid of [
      "", `${actorCookie}=__proto__`, `${actorCookie}=gerencia.demo=x`, `${actorCookie}=%GG`,
      actorCookie, `prefix_${cookie}`, `${cookie}; ${cookie}`, `${cookie}; ${actorCookie}=supervisor.demo`,
    ]) expect(selectedAccount(invalid)).toBeUndefined();
  });

  it("renders all 11 Spanish options and persists selection on reload", async () => {
    const user = userEvent.setup();
    const labels = ["Gerencia", "Gerencia", "Administración y finanzas", "Bodega", "Supervisión", "Supervisión",
      "Técnico", "Técnico", "Solo lectura", "Solo lectura", "Técnico"];
    const { unmount } = render(<JobsPreview />);
    expect(screen.getByText("Datos ficticios para probar obras y agenda. No es una sesión de producción.")).toBeVisible();
    expect(select()).toHaveAccessibleName("Elige una cuenta de ejemplo");
    const options = within(select()).getAllByRole("option");
    const optionTexts = options.map(option => option.textContent);
    expect(optionTexts).toEqual(["Sin cuenta seleccionada",
      ...createV1Seed().accounts.map((account, i) => `${account.displayName} · ${labels[i]}`)]);
    expect(optionTexts.join("\n")).not.toMatch(/cuenta de ejemplo/i);
    expect(options).toHaveLength(12);
    expect(clear()).toBeDisabled();
    const cookieWrite = vi.spyOn(document, "cookie", "set");
    await user.selectOptions(select(), "gerencia.demo");
    expect(cookieWrite).toHaveBeenLastCalledWith(`${cookie}; SameSite=Strict; Path=/`);
    expect(document.cookie).toContain(cookie);
    expect(screen.getByRole("status")).toHaveTextContent(/^Cuenta de ejemplo seleccionada: Gerente Demo · Gerencia$/);
    unmount();
    render(<JobsPreview />);
    expect(select()).toHaveValue("gerencia.demo");
  });

  it("constrains the chooser and card width and lets the selected status wrap", () => {
    document.cookie = exampleAccountCookie("tecnico.inactivo.demo");
    render(<JobsPreview />);
    const chooser = select();
    expect(screen.getByRole("main")).toHaveClass("w-full", "min-w-0", "max-w-7xl", "grid-cols-1");
    expect(chooser.closest("section")).toHaveClass("grid", "w-full", "min-w-0", "max-w-full", "grid-cols-1", "gap-3",
      "rounded-2xl", "bg-surface", "px-2", "py-4", "shadow-surface", "sm:p-4");
    expect(chooser).toHaveClass("w-full", "min-w-0", "max-w-full", "box-border", "min-h-11");
    expect(clear()).toHaveClass("box-border", "h-auto", "min-h-11", "w-full", "min-w-0", "max-w-full", "whitespace-normal",
      "wrap-anywhere", "px-2", "py-2", "text-center", "sm:w-fit");
    expect(screen.getByRole("status")).toHaveClass("wrap-anywhere");
  });

  it("refreshes a cookie changed by another tab on focus and visibility changes", () => {
    document.cookie = exampleAccountCookie("gerencia.demo");
    render(<JobsPreview />);
    expect(select()).toHaveValue("gerencia.demo");

    document.cookie = exampleAccountCookie("supervisor.demo");
    fireEvent.focus(window);
    expect(select()).toHaveValue("supervisor.demo");
    expect(screen.getByRole("status")).toHaveTextContent("Supervisora Demo Uno · Supervisión");

    document.cookie = exampleAccountCookie("");
    fireEvent(document, new Event("visibilitychange"));
    expect(select()).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("Sin cuenta activa");
  });

  it("keeps the inactive fixture selectable and says that it has no session", async () => {
    const user = userEvent.setup();
    render(<JobsPreview />);
    await user.selectOptions(select(), "tecnico.inactivo.demo");
    expect(select()).toHaveValue("tecnico.inactivo.demo");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Cuenta de ejemplo seleccionada: Técnico Inactivo Demo · Técnico (inactiva: el servidor responderá sin sesión)",
    );
    const { res, text } = await dispatch(startMock(), incoming({ headers: { Cookie: document.cookie } }));
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(text())).toEqual({ code: "SESSION_REQUIRED" });
  });

  it("tabs to the chooser and restores its focus after clearing with Enter", async () => {
    const user = userEvent.setup();
    document.cookie = exampleAccountCookie("gerencia.demo");
    render(<JobsPreview />);
    await user.tab();
    expect(screen.getByRole("button", { name: "Elegir tema" })).toHaveFocus();
    await user.tab();
    expect(select()).toHaveFocus();
    await user.tab();
    expect(clear()).toHaveFocus();
    const cookieWrite = vi.spyOn(document, "cookie", "set");
    await user.keyboard("{Enter}");
    expect(select()).toHaveFocus();
    expect(clear()).toBeDisabled();
    expect(cookieWrite).toHaveBeenLastCalledWith(`${actorCookie}=; SameSite=Strict; Path=/; Max-Age=0`);
    expect(select()).toHaveValue("");
    expect(document.cookie).not.toContain(actorCookie);
    expect(screen.getByRole("status")).toHaveTextContent("Sin cuenta activa");
  });
  it("opens fixture-backed screens and discards the previous account's view on selection changes", async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn(createJobsMockFetch(createJobsMockHandler({
      store: createJobMockStore(createV1Seed()), allowedOrigin: window.location.origin,
      resolveActor: () => {
        const account = selectedAccount(document.cookie);
        return account?.isActive ? { accountId: account.id, role: account.role } : null;
      },
    })));
    vi.stubGlobal("fetch", fetcher);
    document.cookie = exampleAccountCookie("gerencia.demo");
    render(<JobsPreview />);
    expect(fetcher).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Abrir pantallas" }));
    expect(await screen.findByRole("link", { name: "OBR-002" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Menú" }));
    await user.click(screen.getByRole("link", { name: "Agenda" }));
    expect(await screen.findByRole("region", { name: "Resultados de agenda" })).toBeVisible();
    await user.selectOptions(select(), "tecnico.demo");
    expect(await screen.findByRole("link", { name: "OBR-001" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "OBR-002" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Menú" }));
    await user.click(screen.getByRole("link", { name: "Mi jornada" }));
    expect(await screen.findByRole("heading", { name: "Mi jornada" })).toBeVisible();
    await user.click(clear());
    expect(screen.queryByRole("region", { name: "Resultados de agenda" })).not.toBeInTheDocument();
  });

});
