import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decodeFile } from "../app/features/files/file";

vi.mock("react-dom/client", () => ({ createRoot: () => ({ render: vi.fn() }) }));
vi.mock("react-router", async importOriginal => ({
  ...await importOriginal<typeof import("react-router")>(), createMemoryRouter: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("fetch", vi.fn());
  window.history.replaceState(null, "", "/?workflow");
});
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

it.each(["2020-01-01T00:00:00Z", "2026-12-11T12:10:01Z", "2030-06-15T23:59:59Z"])(
  "keeps approved preview evidence valid across corrections when the system clock is %s", async now => {
    vi.setSystemTime(new Date(now));
    await import("../examples/sheets/preview");
    const request = async (path: string, body?: object, key = "preview-operation") => {
      const response = await fetch(`http://localhost/api${path}`, body ? {
        method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body),
      } : undefined);
      expect(response.ok).toBe(true); return response.json();
    };
    let sheet = await request("/service-sheets/71");
    for (let round = 0; round < 2; round++) {
      const files = [];
      for (const slot of ["before", "during", "after", "signature"]) {
        const data = new FormData(); data.set("uploadId", `${round}-${slot}`); data.set("slot", slot);
        data.set("file", new Blob(["synthetic photo"], { type: "image/png" }), "demo.png");
        const response = await fetch("http://localhost/api/files", { method: "POST", body: data });
        expect(response.status).toBe(201); files.push(decodeFile(await response.json()));
      }
      expect(files.every(file => Date.parse(file.createdAt) >= Date.parse(sheet.currentVersion.createdAt))).toBe(true);
      const selected = { expectedVersion: sheet.version, photoFileIds: files.slice(0, 3).map(file => file.id), signatureFileId: files[3].id };
      sheet = await (await fetch("http://localhost/api/service-sheets/71", { method: "PATCH", body: JSON.stringify(selected) })).json();
      sheet = await request("/service-sheets/71/submit", { expectedVersion: sheet.version }, `submit-${round}`);
      const metadata = await request(`/service-sheets/71/versions/${sheet.currentVersionId}/evidence`);
      expect(metadata.photos).toHaveLength(3);
      for (const file of [...metadata.photos, metadata.signature]) {
        expect(decodeFile(file).immutableAt).toBe(sheet.currentVersion.approvedAt);
      }
      const listing = await request("/files?offset=0");
      expect(listing.items.every((file: unknown) => decodeFile(file))).toBe(true);
      if (round === 0) sheet = await request("/service-sheets/71/corrections", { expectedVersion: sheet.version }, "correction");
    }
  },
);
