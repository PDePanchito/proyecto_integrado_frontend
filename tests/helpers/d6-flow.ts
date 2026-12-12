import { vi } from "vitest";
import type { StoredFile } from "../../app/features/files/file";
import { setup, jobId, userId } from "./sheet-flow";

// In-memory HTTP fixture for composition tests, not backend acceptance or storage.
export function setupD6() {
  const context = setup({ initialPath: "job", withoutEvidence: true });
  const files: StoredFile[] = [], uploads = new Map<string, StoredFile>();
  const receipts = new Map<string, unknown>();
  const history = new Map<number, unknown>();
  let nextId = 801, loseApproval = false;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input)), path = url.pathname;
    if (path === "/api/files") {
      if (init?.method === "POST") {
        const data = init.body as FormData, key = String(data.get("uploadId")), blob = data.get("file") as Blob;
        if (!uploads.has(key)) {
          const slot = data.get("slot") as StoredFile["slot"];
          const file: StoredFile = { id: nextId++, jobId, sheetId: null, uploadedBy: userId, slot,
            kind: slot === "signature" ? "signature" : slot === "document" ? "document" : "photo",
            contentType: blob.type as StoredFile["contentType"], byteSize: blob.size, checksumSha256: "a".repeat(64),
            createdAt: "2026-12-11T12:01:00Z", immutableAt: null };
          uploads.set(key, file); files.push(file);
        }
        const file = uploads.get(key)!;
        return Response.json(file, { status: 201, headers: { Location: `/api/files/${file.id}` } });
      }
      const offset = Number(url.searchParams.get("offset"));
      return Response.json({ items: files.slice(offset, offset + 20), total: files.length, limit: 20, offset });
    }
    if (/^\/api\/files\/\d+$/.test(path) && init?.method === "DELETE") {
      files.splice(files.findIndex(file => file.id === Number(path.split("/").at(-1))), 1);
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/evidence")) return Response.json({ sheetId: context.value.id, versionId: context.value.currentVersionId, revision: context.value.version,
      photos: files.filter(file => context.value.currentVersion.photoFileIds.includes(file.id)).sort((a, b) => a.id - b.id),
      signature: files.find(file => file.id === context.value.currentVersion.signatureFileId) ?? null });
    if (/^\/api\/service-sheets\/71\/versions\/\d+$/.test(path)) return Response.json(history.get(Number(path.split("/").at(-1))));
    if (path.endsWith("/corrections")) history.set(context.value.currentVersionId, structuredClone(context.value.currentVersion));
    if (path.endsWith("/submit")) {
      const key = new Headers(init?.headers).get("Idempotency-Key")!;
      if (!receipts.has(key)) {
        const response = await context.fetcher(input, init); receipts.set(key, await response.json());
        files.forEach(file => { if (file.sheetId === context.value.currentVersionId) file.immutableAt = context.value.currentVersion.approvedAt; });
        if (loseApproval) { loseApproval = false; throw new TypeError("Synthetic lost approval receipt"); }
      }
      return Response.json(receipts.get(key));
    }
    const response = await context.fetcher(input, init);
    if (path === "/api/service-sheets/71" && init?.method === "PATCH") files.forEach(file => {
      if (context.value.currentVersion.photoFileIds.includes(file.id) || file.id === context.value.currentVersion.signatureFileId) file.sheetId = context.value.currentVersionId;
    });
    return response;
  });
  vi.stubGlobal("fetch", fetcher);
  return { context, files, fetcher, loseNextApproval: () => { loseApproval = true; } };
}
