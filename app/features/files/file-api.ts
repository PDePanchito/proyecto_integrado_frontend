import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import { decodeFile, fileSlots, isFileId, maxFileBytes, type FileUploadInput } from "./file";
import { captureFields } from "../../lib/http/response-data";
import { translateFileError } from "./file-errors";

type Options = { fetcher?: typeof fetch; timeoutMs?: number };
const invalidInput = () => new AppError("INVALID_FILE_INPUT", "preparar el archivo",
  "Revisa el archivo, su etapa y la obra. El archivo debe contener datos y no superar 8 MiB.");

export function createFilesApi(options: Options = {}) {
  // Resolve the browser origin only when used, so importing the adapter remains SSR-safe.
  const request = () => createHttpClient({ ...options, baseUrl: new URL("/api/", window.location.origin).href,
    translateError: translateFileError });
  async function execute<T>(signal: AbortSignal, run: () => Promise<T>) {
    signal.throwIfAborted();
    try {
      const result = await run();
      signal.throwIfAborted();
      return result;
    } catch (error) {
      // An explicit cancellation wins over a late response, including a stale 401.
      if (signal.aborted && !isTimeoutError(signal.reason)) throw signal.reason;
      if (error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
      throw error;
    }
  }
  const transport = { credentials: "same-origin", cache: "no-store" } as const;
  return {
    listFiles: (jobId: number, offset: number, signal: AbortSignal) => execute(signal, () => {
      if (!isFileId(jobId) || !Number.isInteger(offset) || offset < 0 || offset > 2147483647) throw invalidInput();
      return request()(`files?jobId=${jobId}&limit=20&offset=${offset}`, { ...transport, signal,
        action: "consultar los archivos", decode: (body, status) => {
          const page = captureFields(body, ["items", "total", "limit", "offset"]);
          if (status !== 200 || page.limit !== 20 || page.offset !== offset || !Array.isArray(page.items) ||
            typeof page.total !== "number" || !Number.isSafeInteger(page.total) || page.total < 0 ||
            page.items.length !== Math.min(20, Math.max(0, page.total - offset))) throw new Error("Invalid file page");
          const items = page.items.map(decodeFile);
          if (items.some(file => file.jobId !== jobId) || new Set(items.map(file => file.id)).size !== items.length)
            throw new Error("Invalid job files");
          return { items, total: page.total };
        } }, { preserveClientErrors: true });
    }),
    deleteFile: (id: number, signal: AbortSignal) => execute(signal, () => {
      if (!isFileId(id)) throw invalidInput();
      return request()(`files/${id}`, { ...transport, signal, method: "DELETE", body: "{}",
        headers: { "Content-Type": "application/json", "X-Omega-Request": "1" }, action: "eliminar el archivo",
        decode: (_body, status) => { if (status !== 204) throw new Error("Unexpected deletion response"); },
      }, { preserveClientErrors: true });
    }),
    getFile: (id: number, signal: AbortSignal) => execute(signal, () => {
      if (!isFileId(id)) throw invalidInput();
      return request()(`files/${id}`, { ...transport, signal, action: "consultar el archivo", decode: (body, status) => {
        const file = decodeFile(body);
        if (status !== 200 || file.id !== id) throw new Error("Unexpected file response");
        return file;
      } }, { preserveClientErrors: true });
    }),
    prepareUpload: (input: FileUploadInput) => {
      const { file, slot, jobId } = input;
      if (!(file instanceof Blob) || file.size < 1 || file.size > maxFileBytes ||
        !fileSlots.includes(slot) || (jobId !== undefined && !isFileId(jobId))) throw invalidInput();
      // Capture immutable bytes and context once. Retrying send never creates another UUID.
      const bytes = file.slice(0, file.size, file.type);
      const uploadId = crypto.randomUUID();
      return Object.freeze({ uploadId, send: (signal: AbortSignal) => execute(signal, () => {
        const form = new FormData();
        form.set("file", bytes, "archivo");
        form.set("uploadId", uploadId);
        form.set("slot", slot);
        if (jobId !== undefined) form.set("jobId", String(jobId));
        return request()("files", { ...transport, method: "POST", signal, body: form,
          headers: { "X-Omega-Request": "1" }, action: "subir el archivo", decode: (body, status) => {
            const result = decodeFile(body);
            if (status !== 201 || result.slot !== slot || result.jobId !== (jobId ?? null) ||
              result.sheetId !== null || result.immutableAt !== null) throw new Error("Unexpected upload receipt");
            return result;
          } }, { preserveClientErrors: true, validateResponse: (file, response) => {
          if (response.headers.get("Location") !== `/api/files/${file.id}`) throw new Error("Unexpected upload location");
        } });
      }) });
    },
  };
}
