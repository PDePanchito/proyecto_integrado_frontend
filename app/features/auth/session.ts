import { createHttpClient } from "../../lib/http/client";
import { translateLoginError, translateSessionError } from "./session-errors";
import { isNavigationRole } from "../navigation/role-navigation";

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const timestamp = (value: unknown): value is string => typeof value === "string"
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));

function decodeSession(body: unknown) {
  if (!object(body) || !object(body.user)) throw new Error("Invalid session");
  const { id, displayName, role } = body.user;
  const { idleExpiresAt, expiresAt } = body;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 ||
      typeof displayName !== "string" || !displayName.trim() ||
      typeof role !== "string" || !isNavigationRole(role) || !timestamp(idleExpiresAt) ||
      !timestamp(expiresAt) || Date.parse(idleExpiresAt) > Date.parse(expiresAt)) throw new Error("Invalid session");
  return { user: { id, displayName, role }, idleExpiresAt, expiresAt };
}

const options = { decode: decodeSession, credentials: "same-origin", cache: "no-store" } as const;
export function login(username: string, password: string, signal: AbortSignal) {
  const request = createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href, translateError: translateLoginError });
  return request("auth/login", { ...options, signal, action: "iniciar sesión",
    method: "POST", headers: { "Content-Type": "application/json", "X-Omega-Request": "1" },
    body: JSON.stringify({ username: username.trim(), password }),
  });
}

export type SessionView = ReturnType<typeof decodeSession>;

function browserClient() {
  return createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href, translateError: translateSessionError });
}

export function readSession(signal: AbortSignal) {
  return browserClient()("auth/session", { ...options, signal, action: "comprobar tu sesión" });
}

const mutation = { method: "POST", headers: { "X-Omega-Request": "1" } } as const;

export function recordActivity(signal: AbortSignal) {
  return browserClient()("auth/session/activity", { ...options, ...mutation, signal, action: "actualizar tu sesión" });
}

export function logout(signal: AbortSignal) {
  return browserClient()("auth/logout", { ...options, ...mutation, signal, action: "cerrar sesión",
    decode: (body, status) => {
      if (status !== 204 || body !== undefined) throw new Error("Expected an empty logout response");
    },
  });
}
