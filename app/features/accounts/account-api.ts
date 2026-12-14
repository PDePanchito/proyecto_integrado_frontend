import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";
import { recoveryTokenPattern } from "../auth/password-recovery-link";
import { isNavigationRole } from "../navigation/role-navigation";

const isObject = (body: unknown): body is Record<string, unknown> =>
  typeof body === "object" && body !== null && !Array.isArray(body);
const transport = { credentials: "same-origin", cache: "no-store" } as const;
export const accountPageSize = 20;

function decodeAccount(value: unknown) {
  if (!isObject(value)) throw new Error("Invalid account");
  const { id, username, displayName, role, isActive, recoveryAvailable } = value;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1 ||
      typeof username !== "string" || !username.trim() || typeof displayName !== "string" || typeof role !== "string" ||
      !isNavigationRole(role) || typeof isActive !== "boolean") throw new Error("Invalid account");
  return { id, username, displayName, role, isActive, recoveryAvailable: recoveryAvailable === true };
}

export type DirectoryAccount = ReturnType<typeof decodeAccount>;

function client() {
  return createHttpClient({
    baseUrl: new URL("/api/", window.location.origin).href,
    translateError(body, status) {
      if (status === 409 && isObject(body) && body.code === "LAST_ACTIVE_MANAGER") {
        return new AppError("LAST_ACTIVE_MANAGER", "desactivar la cuenta", {
          reason: "debe quedar al menos una cuenta de Gerencia activa",
          recovery: "Reactiva otra cuenta de Gerencia antes de volver a intentarlo.",
        }, status);
      }
      if (status === 409 && isObject(body) && body.code === "RECOVERY_CONTACT_MISSING") {
        return new AppError("RECOVERY_CONTACT_MISSING", "generar el enlace", {
          reason: "esta cuenta no tiene un número laboral verificado",
          recovery: "Solicita que FYAG verifique y registre su número.",
        }, status);
      }
    },
  });
}

async function authenticated<T>(operation: Promise<T>, signal: AbortSignal) {
  try {
    return await operation;
  } catch (error) {
    if (!signal.aborted && error instanceof AppError && error.status === 401) {
      window.dispatchEvent(new Event("omega:session-required"));
    }
    throw error;
  }
}

export function listAccounts(offset: number, signal: AbortSignal) {
  const query = new URLSearchParams({ limit: String(accountPageSize), offset: String(offset) });
  return authenticated(client()(`auth/accounts?${query}`, {
    ...transport, signal, action: "consultar las cuentas",
    decode(body) {
      if (!isObject(body) || !Array.isArray(body.items) || typeof body.total !== "number" ||
          !Number.isSafeInteger(body.total) || body.total < 0 || body.offset !== offset ||
          body.limit !== accountPageSize || body.items.length > accountPageSize) throw new Error("Invalid directory page");
      return { items: body.items.map(decodeAccount), total: body.total };
    },
  }), signal);
}

export function updateAccountStatus(account: DirectoryAccount, signal: AbortSignal) {
  return authenticated(client()(`auth/accounts/${account.id}/${account.isActive ? "deactivate" : "reactivate"}`, {
    ...transport, signal, method: "POST", headers: { "X-Omega-Request": "1" },
    action: account.isActive ? "desactivar la cuenta" : "reactivar la cuenta",
    decode(body, status) {
      if (status !== 204 || body !== undefined) throw new Error("Invalid account status response");
    },
  }), signal);
}

export function issuePasswordRecovery(id: number, signal: AbortSignal) {
  return authenticated(client()(`auth/accounts/${id}/password-recovery`, {
    ...transport, signal, method: "POST", headers: { "X-Omega-Request": "1" },
    action: "generar el enlace de recuperación",
    decode(body, status) {
      if (status !== 201 || !isObject(body)) throw new Error("Invalid recovery response");
      const { token, expiresAt, workPhone } = body;
      if (typeof token !== "string" || !recoveryTokenPattern.test(token) ||
          typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) ||
          typeof workPhone !== "string" || !/^\+[1-9]\d{7,14}$/.test(workPhone)) throw new Error("Invalid recovery response");
      return { token, expiresAt, workPhone };
    },
  }), signal);
}
