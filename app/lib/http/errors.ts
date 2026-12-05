export type ErrorDetail = { reason: string; recovery: string };

const statusDetails: Record<number, ErrorDetail> = {
  400: { reason: "los datos enviados no son válidos", recovery: "Revisa los campos e inténtalo nuevamente." },
  401: { reason: "la sesión no está disponible o venció", recovery: "Inicia sesión para continuar." },
  403: { reason: "no tienes permiso para esta operación", recovery: "Solicita acceso a la persona administradora." },
  404: { reason: "el registro solicitado no está disponible", recovery: "Actualiza la lista y verifica el registro." },
  409: { reason: "el registro cambió o entra en conflicto con otro", recovery: "Actualiza los datos antes de volver a intentarlo." },
  422: { reason: "los datos no cumplen las condiciones requeridas", recovery: "Revisa los campos y las condiciones de la operación." },
  429: { reason: "se alcanzó el límite de solicitudes", recovery: "Espera un momento antes de intentarlo nuevamente." },
};

export class AppError extends Error {
  constructor(
    public readonly code: string,
    action: string,
    detail: ErrorDetail | string,
    public readonly status?: number,
    public readonly requestId?: string,
  ) {
    const prefix = action === "cargar los clientes" ? "No se pudieron" : "No se pudo";
    super(typeof detail === "string" ? detail : `${prefix} ${action}: ${detail.reason}. ${detail.recovery}`);
    this.name = "AppError";
  }
}

// An API adapter may map documented codes or legacy messages to curated Spanish.
// Never return raw server text, stack traces, or unvalidated parameters here.
export type ErrorTranslator = (body: unknown, status: number) => AppError | ErrorDetail | undefined;

export function responseError(response: Response, action: string, translated?: AppError | ErrorDetail) {
  if (translated instanceof AppError) return translated;
  const rawId = response.headers.get("x-request-id");
  const requestId = rawId && /^[a-zA-Z0-9_-]{1,80}$/.test(rawId) ? rawId : undefined;
  const detail = translated ?? statusDetails[response.status] ?? {
    reason: response.status >= 500
      ? "el servidor no pudo completar la operación"
      : "se recibió una respuesta inesperada y no conocemos el motivo",
    recovery: "Verifica el estado del registro antes de reintentar. Si continúa, solicita ayuda.",
  };
  return new AppError(`HTTP_${response.status}`, action, detail, response.status, requestId);
}

export function isTimeoutError(error: unknown) {
  return (error as { name?: unknown } | null)?.name === "TimeoutError";
}
