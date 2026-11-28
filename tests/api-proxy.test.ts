// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { proxyApi } from "../workers/api-proxy";

const env = { OMEGA_LOGIN_ENABLED: "true", OMEGA_API_ORIGIN: "https://backend.example" };
const url = "https://frontend.example/api/clients?limit=20&offset=20";
const request = (init?: RequestInit) => new Request(url, init);

describe("Cloudflare API proxy", () => {
  it("forwards the exact path, query, method and body to the fixed upstream", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 7 }, { status: 201 }));
    const result = await proxyApi(request({
      method: "POST", body: '{"version":2}', headers: {
        "Content-Type": "application/json", Origin: "https://frontend.example",
        Cookie: "__Host-omega-session=synthetic", "X-Omega-Request": "1", "Idempotency-Key": "synthetic",
        "X-Forwarded-Host": "attacker.example", "X-Forwarded-For": "127.0.0.1", Authorization: "not forwarded",
      },
    }), env, fetcher);
    const [target, init] = fetcher.mock.calls[0];
    expect(String(target)).toBe("https://backend.example/api/clients?limit=20&offset=20");
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    const headers = new Headers(init?.headers);
    expect(headers.get("origin")).toBe("https://frontend.example");
    expect(headers.get("cookie")).toBe("__Host-omega-session=synthetic");
    expect(headers.get("x-omega-request")).toBe("1");
    expect(headers.get("idempotency-key")).toBe("synthetic");
    for (const key of ["authorization", "x-forwarded-host", "x-forwarded-for"]) expect(headers.has(key)).toBe(false);
    expect(await new Response(init?.body).text()).toBe('{"version":2}');
    expect(result.status).toBe(201);
    expect(await result.json()).toEqual({ id: 7 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["GET", "HEAD"])("forwards %s without a body and never invents an Origin", async method => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
    await proxyApi(request({ method }), env, fetcher);
    const init = fetcher.mock.calls[0][1];
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).has("origin")).toBe(false);
  });

  it.each(["", "false", undefined])("fails closed when login is disabled (%s)", async enabled => {
    const fetcher = vi.fn<typeof fetch>();
    const response = await proxyApi(request(), { ...env, OMEGA_LOGIN_ENABLED: enabled }, fetcher);
    expect(response.status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "not a URL", "http://backend.example", "https://user:pass@backend.example",
    "https://backend.example/api", "https://backend.example?target=other", "https://backend.example#fragment"])("fails closed for an invalid upstream (%s)", async origin => {
    const fetcher = vi.fn<typeof fetch>();
    const response = await proxyApi(request(), { ...env, OMEGA_API_ORIGIN: origin }, fetcher);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: "SERVICE_UNAVAILABLE" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["/api", "/apix/clients", "/clients", "//attacker.example/api/clients"])("does not forward non-API paths (%s)", async path => {
    const fetcher = vi.fn<typeof fetch>();
    const response = await proxyApi(new Request("https://frontend.example" + path), env, fetcher);
    expect(response.status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not let a double slash in an API path replace the upstream host", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
    await proxyApi(new Request("https://frontend.example/api//attacker.example/path?next=https://other.example"), env, fetcher);
    expect(new URL(String(fetcher.mock.calls[0][0])).origin).toBe(env.OMEGA_API_ORIGIN);
  });

  it("rejects unsupported methods before contacting the backend", async () => {
    const fetcher = vi.fn<typeof fetch>();
    expect((await proxyApi(request({ method: "PROPFIND" }), env, fetcher)).status).toBe(405);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([301, 302, 303, 307, 308])("blocks upstream redirects (%s) without replaying credentials", async status => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      status, headers: { Location: "https://other.example", "Set-Cookie": "unsafe=1" },
    }));
    const response = await proxyApi(request(), env, fetcher);
    expect(response.status).toBe(502);
    expect(response.headers.has("location")).toBe(false);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("preserves separate session cookies including logout expiry and prevents caching", async () => {
    const headers = new Headers({
      "Cache-Control": "public, max-age=999", "CDN-Cache-Control": "public",
      "Cloudflare-CDN-Cache-Control": "public",
    });
    const cookies = [
      "__Host-omega-session=synthetic; Path=/; Secure; HttpOnly; SameSite=Lax",
      "previous=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Secure",
    ];
    cookies.forEach(cookie => headers.append("Set-Cookie", cookie));
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204, headers }));
    const response = await proxyApi(request({ method: "DELETE" }), env, fetcher);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.getSetCookie()).toEqual(cookies);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("cdn-cache-control")).toBe(false);
    expect(response.headers.has("cloudflare-cdn-cache-control")).toBe(false);
  });

  it.each([400, 401, 403, 404, 409, 429, 500, 503])("preserves backend errors (%s) and retry instructions", async status => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code: "TEST_ERROR" }, {
      status, headers: { "Retry-After": "30" },
    }));
    const response = await proxyApi(request(), env, fetcher);
    expect(response.status).toBe(status);
    expect(response.headers.get("retry-after")).toBe("30");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ code: "TEST_ERROR" });
  });

  it("returns a safe gateway error without leaking upstream failures or retrying a write", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("private failure details"));
    const response = await proxyApi(request({ method: "POST", body: "{}" }), env, fetcher);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ code: "UPSTREAM_UNAVAILABLE" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("bounds upstream time and distinguishes timeouts from network failures", async () => {
    const timeout = new AbortController();
    const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      timeout.abort();
      expect(init?.signal?.aborted).toBe(true);
      throw new DOMException("timeout", "TimeoutError");
    });
    const response = await proxyApi(request(), env, fetcher);
    expect(spy).toHaveBeenCalledWith(60_000);
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({ code: "UPSTREAM_TIMEOUT" });
  });

  it("propagates cancellation without retrying the request", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      controller.abort();
      expect(init?.signal?.aborted).toBe(true);
      throw new DOMException("cancelled", "AbortError");
    });
    expect((await proxyApi(request({ signal: controller.signal }), env, fetcher)).status).toBe(502);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
