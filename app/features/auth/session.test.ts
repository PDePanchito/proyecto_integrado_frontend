import { afterEach, expect, it, vi } from "vitest";
import { loginMode } from "./session.server";
import { login, logout, readSession, recordActivity } from "./session";

const view = { user: { id: 41, displayName: "Técnica de prueba", role: "technician" },
  idleExpiresAt: "2026-11-16T12:30:00Z", expiresAt: "2026-11-16T20:00:00Z" };
function respond(body: unknown, status = 200) {
  vi.stubEnv("OMEGA_LOGIN_ENABLED", "true");
  vi.stubEnv("OMEGA_API_ORIGIN", "https://api.example");
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("reads the session once from the app origin with browser-managed cookies", async () => {
  const fetcher = respond({ ...view, secret: "not part of the view" });
  await expect(readSession(new AbortController().signal)).resolves.toEqual(view);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(new URL("/api/auth/session", window.location.origin), expect.objectContaining({
    credentials: "same-origin", cache: "no-store", redirect: "error",
  }));
});

it("leaves session handling disabled unless explicitly enabled", () => {
  vi.stubEnv("OMEGA_LOGIN_ENABLED", "");
  expect(loginMode()).toBe("disabled");
});

it("sends cookie-authenticated mutations with the required origin check header", async () => {
  const fetcher = respond(view);
  const signal = new AbortController().signal;
  await recordActivity(signal);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await logout(signal);
  for (const path of ["auth/session/activity", "auth/logout"]) {
    expect(fetcher).toHaveBeenCalledWith(new URL("/api/" + path, window.location.origin), expect.objectContaining({
      method: "POST", credentials: "same-origin", cache: "no-store", headers: { "X-Omega-Request": "1" },
    }));
  }
  fetcher.mockResolvedValueOnce(Response.json(view));
  await expect(logout(signal)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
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
  expect(loginMode()).toBe("unavailable");
  expect(fetcher).not.toHaveBeenCalled();
});

it("recognizes a lost connection while receiving a successful response body", async () => {
  respond(view).mockResolvedValue(new Response(new ReadableStream({
    start(stream) { stream.error(new TypeError("Connection reset")); },
  })));
  await expect(login("demo", "x", new AbortController().signal)).rejects.toMatchObject({ code: "NETWORK" });
});


it("uses request-scoped Worker bindings without falling back to another environment", () => {
  vi.stubEnv("OMEGA_LOGIN_ENABLED", "true");
  vi.stubEnv("OMEGA_API_ORIGIN", "https://node.example");
  expect(loginMode({})).toBe("disabled");
  expect(loginMode({ OMEGA_LOGIN_ENABLED: "true" })).toBe("unavailable");
  expect(loginMode({ OMEGA_LOGIN_ENABLED: "true", OMEGA_API_ORIGIN: "https://worker.example" })).toBe("enabled");
  expect(loginMode({ OMEGA_LOGIN_ENABLED: "false" })).toBe("disabled");
});
