import { afterEach, expect, it, vi } from "vitest";
import { loadSession } from "./session.server";
import { login } from "./session";

const view = { user: { id: 41, displayName: "Técnica de prueba", role: "technician" },
  idleExpiresAt: "2026-11-16T12:30:00Z", expiresAt: "2026-11-16T20:00:00Z" };
const request = new Request("https://untrusted.example/", { headers: { Cookie: "other=private; __Host-omega_session=test-only" } });
function respond(body: unknown, status = 200) {
  vi.stubEnv("OMEGA_LOGIN_ENABLED", "true");
  vi.stubEnv("OMEGA_API_ORIGIN", "https://api.example");
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("loads only from the configured upstream and forwards only the session cookie", async () => {
  const fetcher = respond({ ...view, secret: "not part of the view" });
  await expect(loadSession(request)).resolves.toEqual({ state: "authenticated", session: view });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0];
  expect(String(url)).toBe("https://api.example/api/auth/session");
  expect(Object.fromEntries(new Headers(init?.headers))).toEqual({ cookie: "__Host-omega_session=test-only" });
  expect(init).toMatchObject({ cache: "no-store", credentials: "same-origin", redirect: "error" });
});
it("does not read session data when disabled", async () => {
  const fetcher = respond(view);
  vi.stubEnv("OMEGA_LOGIN_ENABLED", "");
  expect(await loadSession(request)).toEqual({ state: "disabled" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  [401, { code: "SESSION_REQUIRED" }, "anonymous"],
  [401, { code: "UNEXPECTED" }, "unavailable"],
  [503, {}, "unavailable"],
  [200, { ...view, user: { ...view.user, role: "invented" } }, "unavailable"],
  [200, { ...view, idleExpiresAt: "never" }, "unavailable"],
] as const)("separates missing sessions from failed lookups: %s %j", async (status, body, state) => {
  respond(body, status);
  expect((await loadSession(request)).state).toBe(state);
});
it("posts only the credential pair to the browser origin without altering the password", async () => {
  const fetcher = respond(view);
  await expect(login("  Demo  ", " x ", new AbortController().signal)).resolves.toEqual(view);
  expect(fetcher).toHaveBeenCalledWith(new URL("/api/auth/login", window.location.origin), expect.objectContaining({
    method: "POST", credentials: "same-origin", cache: "no-store", body: JSON.stringify({ username: "Demo", password: " x " }),
    headers: { "Content-Type": "application/json", "X-Omega-Request": "1" },
  }));
});

it("fails closed without a configured upstream on a hosted site", async () => {
  const fetcher = respond(view);
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("OMEGA_API_ORIGIN", undefined);
  expect((await loadSession(request)).state).toBe("unavailable");
  expect(fetcher).not.toHaveBeenCalled();
});

it("distinguishes an unreachable upstream from an anonymous session or device connectivity", async () => {
  respond(view).mockRejectedValue(new TypeError("Connection refused"));
  expect(await loadSession(request)).toEqual({ state: "unavailable",
    message: "Omega no pudo conectarse al servicio de acceso. Vuelve a intentarlo en unos minutos." });
});

it("does not interpret rejected credentials on a session lookup as a login failure", async () => {
  respond({ code: "INVALID_CREDENTIALS" }, 401);
  expect(await loadSession(request)).toMatchObject({ state: "unavailable", message: expect.stringContaining("No pudimos verificar el acceso.") });
});

it("recognizes a lost connection while receiving a successful response body", async () => {
  respond(view).mockResolvedValue(new Response(new ReadableStream({
    start(stream) { stream.error(new TypeError("Connection reset")); },
  })));
  await expect(login("demo", "x", new AbortController().signal)).rejects.toMatchObject({ code: "NETWORK" });
});
