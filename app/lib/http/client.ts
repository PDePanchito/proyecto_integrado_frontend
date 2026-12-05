import { AppError, isTimeoutError, responseError, type ErrorTranslator } from "./errors";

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

type DeadlineOptions<T> = {
  preserveClientErrors: true;
  validateResponse?: (decoded: T, response: Response) => void;
};

// Transport only: endpoints, schemas, authentication and idempotency belong to B1/B3 adapters.
export function createHttpClient({ baseUrl, fetcher = fetch, timeoutMs = 15_000, translateError }: ClientOptions) {
  const base = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  if (!/^https?:$/.test(base.protocol) || base.username || base.password) {
    throw new TypeError("The API base URL must be an HTTP(S) URL without credentials.");
  }

  return async function request<T>(
    path: string, { action, decode, signal, ...init }: RequestOptions<T>, deadlineOptions?: DeadlineOptions<T>,
  ): Promise<T> {
    const url = new URL(path, base);
    if (!path || path.startsWith("/") || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
      throw new TypeError("API paths must remain relative to the configured base URL.");
    }
    if (deadlineOptions) {
      return requestWithDeadline(url, init, action, decode, signal, timeoutMs, fetcher, translateError, deadlineOptions);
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

// D3 keeps an HTTP 4xx received before a deadline, including when its body stalls.
async function requestWithDeadline<T>(
  url: URL, init: RequestInit, action: string, decode: RequestOptions<T>["decode"], caller: AbortSignal | undefined,
  timeoutMs: number, fetcher: typeof fetch, translateError: ErrorTranslator | undefined,
  { validateResponse }: DeadlineOptions<T>,
): Promise<T> {
  const deadline = new AbortController();
  const signal = AbortSignal.any(caller ? [caller, deadline.signal] : [deadline.signal]);
  signal.throwIfAborted();
  const timer = setTimeout(() => deadline.abort(), timeoutMs);
  let interrupt!: () => void;
  const interrupted = new Promise<never>((_resolve, reject) => {
    interrupt = () => reject(signal.reason);
    signal.addEventListener("abort", interrupt, { once: true });
  });

  try {
    const pending = fetcher(url, {
      credentials: "omit", ...init, redirect: "error", signal: AbortSignal.any([signal]),
    });
    const response = await Promise.race([pending, interrupted]).catch(error => {
      void pending.then(late => late.body?.cancel(signal.reason)).catch(() => {});
      throw error;
    });
    const { status } = response;
    let body: unknown;
    try {
      if (status !== 204) body = await readJson(response, signal);
    } catch (error) {
      if (response.ok) throw error;
    }
    const received = !response.ok ? responseError(response, action, translateError?.(body, status)) : undefined;
    if (received && status >= 400 && status < 500 && (!caller?.aborted || isTimeoutError(caller.reason))) {
      return Promise.reject(received);
    }
    signal.throwIfAborted();
    if (received) return Promise.reject(received);
    try {
      if (body === undefined && status !== 204) throw new Error("Missing JSON");
      const decoded = decode(body, status);
      validateResponse?.(decoded, response);
      return decoded;
    } catch {
      return Promise.reject(new AppError("INVALID_RESPONSE", action, {
        reason: "la respuesta del servidor no tiene el formato esperado",
        recovery: "Verifica el estado del registro antes de reintentar y solicita ayuda si continúa.",
      }));
    }
  } catch {
    if (caller?.aborted) throw caller.reason;
    if (deadline.signal.aborted) throw new AppError("TIMEOUT", action, {
      reason: "el servidor tardó demasiado en responder",
      recovery: "Verifica si el cambio se registró antes de reintentar.",
    });
    throw new AppError("NETWORK", action, {
      reason: "no se pudo establecer conexión con el servidor",
      recovery: "Revisa tu conexión. Si enviaste un cambio, verifica su estado antes de reintentar.",
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", interrupt);
  }
}

async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  // Own the reader so cancellation also releases a stalled native stream.
  if (!response.body || response.bodyUsed || response.body.locked) return undefined;
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted) cancel();
    signal.throwIfAborted();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      try {
        text += decoder.decode(value, { stream: true });
      } catch {
        cancel();
        return undefined;
      }
    }
    try {
      return JSON.parse(text + decoder.decode());
    } catch {
      return undefined;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
