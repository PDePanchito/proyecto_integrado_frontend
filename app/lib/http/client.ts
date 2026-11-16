import { AppError, responseError, type ErrorTranslator } from "./errors";

type ClientOptions = {
  baseUrl: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  translateError?: ErrorTranslator;
};
type RequestOptions<T> = Omit<RequestInit, "signal" | "redirect"> & {
  action: string;
  decode: (body: unknown, status: number) => T;
  signal?: AbortSignal;
};

// Transport only: endpoints, schemas, authentication and idempotency belong to B1/B3 adapters.
export function createHttpClient({ baseUrl, fetcher = fetch, timeoutMs = 15_000, translateError }: ClientOptions) {
  const base = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  if (!/^https?:$/.test(base.protocol) || base.username || base.password) {
    throw new TypeError("The API base URL must be an HTTP(S) URL without credentials.");
  }

  return async function request<T>(path: string, { action, decode, signal, ...init }: RequestOptions<T>): Promise<T> {
    const url = new URL(path, base);
    if (!path || path.startsWith("/") || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
      throw new TypeError("API paths must remain relative to the configured base URL.");
    }
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);

    try {
      const response = await fetcher(url, {
        credentials: "omit", ...init, redirect: "error", signal: controller.signal,
      });
      const body: unknown = response.status === 204 ? undefined : await response.json().catch((error: unknown) => {
        // Keep HTTP failure status even when a proxy returns HTML or an incomplete error body.
        if (response.ok && !(error instanceof SyntaxError)) throw error;
        return undefined;
      });
      if (!response.ok) throw responseError(response, action, translateError?.(body, response.status));
      try {
        if (body === undefined && response.status !== 204) throw new Error("Missing JSON");
        return decode(body, response.status);
      } catch {
        throw new AppError("INVALID_RESPONSE", action, {
          reason: "la respuesta del servidor no tiene el formato esperado",
          recovery: "Verifica el estado del registro antes de reintentar y solicita ayuda si continúa.",
        });
      }
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? new DOMException("Request cancelled", "AbortError");
      if (timedOut) throw new AppError("TIMEOUT", action, {
        reason: "el servidor tardó demasiado en responder",
        recovery: "Verifica si el cambio se registró antes de reintentar.",
      });
      if (error instanceof AppError) throw error;
      throw new AppError("NETWORK", action, {
        reason: "no se pudo establecer conexión con el servidor",
        recovery: "Revisa tu conexión. Si enviaste un cambio, verifica su estado antes de reintentar.",
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  };
}
