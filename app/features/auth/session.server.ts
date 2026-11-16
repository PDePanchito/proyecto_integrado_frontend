import { AppError } from "../../lib/http/errors";
import { readSession } from "./session";
import { sessionErrorMessage } from "./session-errors";

export async function loadSession(request: Request) {
  if (process.env.OMEGA_LOGIN_ENABLED !== "true") return { state: "disabled" } as const;
  const origin = process.env.OMEGA_API_ORIGIN ?? (process.env.NODE_ENV === "development" ? "http://127.0.0.1:3000" : undefined);
  if (!origin) return { state: "unavailable", message: "El acceso a Omega no está disponible. Contacta a la persona administradora." } as const;
  const headers = new Headers();
  const cookie = request.headers.get("Cookie")?.split(";").map(value => value.trim())
    .find(value => value.startsWith("__Host-omega_session="));
  if (cookie) headers.set("Cookie", cookie);
  try {
    const session = await readSession(origin, headers, request.signal);
    return { state: "authenticated", session } as const;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    if (error.code === "SESSION_REQUIRED") return { state: "anonymous" } as const;
    return { state: "unavailable", message: sessionErrorMessage(error, "server") } as const;
  }
}
