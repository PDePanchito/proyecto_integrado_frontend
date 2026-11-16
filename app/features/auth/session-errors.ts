import { AppError } from "../../lib/http/errors";

export const required = { username: "Ingresa tu usuario.", password: "Ingresa tu contraseña." };
export type FieldErrors = Partial<typeof required>;

export class LoginFailure extends AppError {
  constructor(code: string, status: number, message: string, readonly fields: FieldErrors = {}) {
    super(code, "iniciar sesión", message, status);
  }
}

function requestFailure(body: { code: unknown }, status: number) {
  if (status === 403 && body.code === "FORBIDDEN")
    return new LoginFailure(body.code, status, "Tu perfil no tiene permiso para realizar esta acción. Solicita acceso a la persona administradora.");
  if (status === 403 && body.code === "REQUEST_ORIGIN_REJECTED")
    return new LoginFailure(body.code, status, "No pudimos verificar el origen de la solicitud. Abre Omega desde su dirección habitual y vuelve a intentarlo.");
}

export function translateLoginError(body: unknown, status: number) {
  if (typeof body !== "object" || body === null || !("code" in body)) return;
  if (status === 401 && body.code === "INVALID_CREDENTIALS")
    return new LoginFailure(body.code, status, "No pudimos iniciar sesión. Revisa tu usuario y contraseña. Si el problema continúa, contacta a la persona administradora.");
  if (status === 400 && body.code === "VALIDATION_FAILED") {
    const fields: FieldErrors = {};
    const details: unknown[] = "details" in body && Array.isArray(body.details) ? body.details : [];
    for (const item of details) {
      if (typeof item !== "object" || item === null || !("field" in item) || !("code" in item)) continue;
      if (item.field !== "username" && item.field !== "password") continue;
      if (item.code === "REQUIRED") fields[item.field] = required[item.field];
      if (item.code === "INVALID_TYPE") {
        fields[item.field] = item.field === "username" ? "Revisa el formato de tu usuario." : "Vuelve a escribir tu contraseña.";
      }
    }
    return new LoginFailure(body.code, status, "Revisa los campos e inténtalo de nuevo.", fields);
  }
  return requestFailure(body, status);
}

export function translateSessionError(body: unknown, status: number) {
  if (typeof body !== "object" || body === null || !("code" in body)) return;
  if (status === 401 && body.code === "SESSION_REQUIRED") {
    return new LoginFailure(body.code, status, "Tu sesión terminó. Inicia sesión de nuevo para continuar.");
  }
  return requestFailure(body, status);
}

export function sessionErrorMessage(error: unknown, source: "browser" | "server") {
  if (error instanceof LoginFailure) return error.message;
  if (error instanceof AppError) {
    if (error.code === "NETWORK") {
      if (source === "server") return "Omega no pudo conectarse al servicio de acceso. Vuelve a intentarlo en unos minutos.";
      if (navigator.onLine === false) return "Tu dispositivo está sin conexión. Conéctate a internet y vuelve a intentarlo.";
      return "No se pudo conectar con Omega. Revisa tu conexión y vuelve a intentarlo.";
    }
    if (error.code === "TIMEOUT" || error.status === 408 || error.status === 504)
      return "Se agotó el tiempo de espera. Vuelve a intentarlo en unos momentos.";
    if (error.status !== undefined && error.status >= 500)
      return "El servidor de Omega no pudo completar la solicitud. Vuelve a intentarlo en unos minutos.";
    if (error.status === 404)
      return "El servicio de acceso no está disponible en esta dirección. Abre Omega desde su dirección habitual. Si el problema continúa, contacta a la persona administradora.";
    if (error.status === 429) return "Se recibieron demasiadas solicitudes. Espera un momento antes de volver a intentarlo.";
    if (error.code === "INVALID_RESPONSE") return "Omega recibió una respuesta inesperada del servicio de acceso. Vuelve a intentarlo en unos minutos.";
  }
  return "No pudimos verificar el acceso. Vuelve a intentarlo. Si el problema continúa, contacta a la persona administradora.";
}
