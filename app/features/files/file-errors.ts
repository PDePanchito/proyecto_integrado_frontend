import { AppError } from "../../lib/http/errors";
import { translateSessionError } from "../auth/session-errors";

const messages: Record<string, readonly [number, string]> = {
  VALIDATION_FAILED: [400, "El archivo o sus datos no son válidos. Revisa el formato, el tamaño y la obra antes de reintentar."],
  BAD_REQUEST: [400, "No se pudo leer el envío del archivo. Reintenta la misma subida; si continúa, selecciona de nuevo el archivo."],
  NOT_FOUND: [404, "El archivo o la obra no están disponibles para tu cuenta. Vuelve al listado y verifica tu acceso."],
  FILE_IMMUTABLE: [409, "El archivo pertenece a una hoja aprobada y no se puede modificar. Inicia una corrección con una evidencia nueva."],
  FILE_LIMIT_REACHED: [409, "Se alcanzó el límite de archivos disponibles. Revisa los archivos pendientes antes de subir otro."],
  FILE_ALREADY_ATTACHED: [409, "El archivo ya pertenece a otra obra. Selecciona una evidencia nueva para esta obra."],
  FILE_IN_USE: [409, "El archivo tiene registros asociados y no se puede eliminar. Conserva la evidencia y solicita ayuda."],
  JOB_CLOSED: [409, "La obra está finalizada y no admite archivos nuevos. Actualiza la obra y revisa su estado."],
  IDEMPOTENCY_KEY_REUSED: [409, "Esta subida ya se usó con otro archivo. Consulta la evidencia registrada antes de iniciar otra subida."],
  PAYLOAD_TOO_LARGE: [413, "El archivo supera el tamaño permitido. Usa un archivo de hasta 8 MiB; las fotos procesadas deben quedar en hasta 2 MiB."],
  UNSUPPORTED_MEDIA_TYPE: [415, "El formato no está permitido. Usa JPEG, PNG o WebP para fotos, PNG o WebP para firmas y PDF para documentos."],
  STORAGE_NOT_CONFIGURED: [503, "El almacenamiento de archivos no está disponible. Conserva el archivo y contacta a la persona administradora."],
  STORAGE_UNAVAILABLE: [503, "No pudimos confirmar el archivo en el almacenamiento. Reintenta la misma subida o lectura cuando se recupere el servicio."],
  FILE_PROCESSING_BUSY: [503, "El servicio está procesando otros archivos. Espera un momento y reintenta la misma subida."],
};

export function translateFileError(body: unknown, status: number) {
  const session = translateSessionError(body, status);
  if (session) return session;
  if (typeof body !== "object" || body === null || !("code" in body) || typeof body.code !== "string") return;
  const match = Object.hasOwn(messages, body.code) ? messages[body.code] : undefined;
  if (match?.[0] === status) return new AppError(body.code, "gestionar el archivo", match[1], status);
}
