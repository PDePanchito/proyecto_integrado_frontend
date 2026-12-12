import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setupD6 } from "../../../tests/helpers/d6-flow";
import { drawSignature, stubSignatureCanvas } from "../../../tests/helpers/signature-canvas";

beforeEach(() => {
  stubSignatureCanvas();
  URL.createObjectURL = vi.fn(() => "blob:d6-photo"); URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
const button = (name: string) => userEvent.click(screen.getByRole("button", { name }));
async function upload(document = false) {
  await screen.findByRole("button", { name: document ? "Seleccionar PDF" : "Seleccionar foto" });
  fireEvent.change(window.document.querySelector('input[type="file"]')!, { target: { files: [new File(["synthetic evidence"], document ? "demo.pdf" : "demo.png", { type: document ? "application/pdf" : "image/png" })] } });
  await button("Subir archivo"); await screen.findByText("Archivo almacenado correctamente en la obra.");
}
async function files() { await userEvent.click(await screen.findByRole("button", { name: "Ver fotos y archivos" })); await screen.findByRole("heading", { name: "Fotos y archivos" }); }
async function sheet(photoCount = /fotos seleccionadas/) {
  await userEvent.click(within(screen.getByRole("region", { name: "Detalle de la obra" })).getByRole("link", { name: "Hojas de servicio" }));
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await screen.findByText(photoCount);
}
async function pick(id: number) { await userEvent.click(await screen.findByRole("checkbox", { name: `Foto ${id} · Antes` })); }
async function signAndSave() {
  drawSignature(); await button("Almacenar firma"); await screen.findByText(/Firma almacenada, pendiente/);
  await button("Guardar selección de evidencias"); await screen.findByText("Firma guardada en la hoja.");
}
async function review() { await button("Volver al borrador"); await userEvent.click(await screen.findByRole("button", { name: "Revisar y enviar" })); }

it("uploads job photos, binds a drawn signature, replays approval and starts a correction without reusing evidence", async () => {
  const flow = setupD6(); await files(); for (let i = 0; i < 3; i++) await upload();
  expect(flow.files).toHaveLength(3); expect(flow.files.every(file => file.sheetId === null)).toBe(true);
  await sheet(); for (const id of [801, 802, 803]) await pick(id); await signAndSave();
  expect(flow.context.value.currentVersion.photoFileIds).toEqual([801, 802, 803]); expect(flow.context.value.currentVersion.signatureFileId).toBe(804);
  expect(flow.files.every(file => file.sheetId === 501)).toBe(true);
  flow.loseNextApproval(); await review(); await button("Enviar hoja"); await button("Enviar y aprobar automáticamente");
  await userEvent.click(await screen.findByRole("button", { name: "Reintentar mismo envío" }));
  await screen.findByText(/El servidor confirmó la aprobación automática/);
  const posts = flow.fetcher.mock.calls.filter(([input]) => String(input).endsWith("/submit"));
  expect(posts).toHaveLength(2); expect(new Headers(posts[1][1]?.headers).get("Idempotency-Key")).toBe(new Headers(posts[0][1]?.headers).get("Idempotency-Key"));
  expect(flow.context.submit).toHaveBeenCalledOnce(); expect(flow.context.value.version).toBe(3);
  await button("Ver hoja aprobada"); await userEvent.click(screen.getByRole("link", { name: "Volver a la obra" })); await files();
  await screen.findByText("Antes · Archivo 801"); expect(screen.queryByRole("button", { name: /Eliminar archivo/ })).not.toBeInTheDocument();
  await sheet(/3 fotos disponibles · 3 registradas en la hoja/); expect(await screen.findByText("Firma guardada en la hoja.")).toBeVisible(); expect(screen.queryByRole("button", { name: "Guardar selección de evidencias" })).not.toBeInTheDocument();
  await button("Volver a la hoja"); await button("Historial y correcciones"); await button("Crear corrección"); await button("Crear borrador de corrección");
  await userEvent.click(await screen.findByRole("button", { name: "Consultar borrador actual" }));
  await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" })); await screen.findByText(/0 fotos seleccionadas · 0 guardadas/);
  expect(screen.queryByRole("checkbox", { name: /Foto/ })).not.toBeInTheDocument(); expect(flow.context.value.currentVersion.signatureFileId).toBeNull();
  expect(flow.files.every(file => file.sheetId === 501 && file.immutableAt !== null)).toBe(true);
  expect(flow.fetcher.mock.calls.some(([input]) => /inventory|movements|closure/.test(String(input)))).toBe(false);
});
it("does not count a stored PDF as a third photo or allow approval with two bound photos", async () => {
  const flow = setupD6(); await files();
  for (let i = 0; i < 2; i++) await upload();
  await userEvent.click(screen.getByRole("radio", { name: "Documento" })); await upload(true);
  await sheet(); await pick(801); await pick(802); expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  await signAndSave(); await review(); expect(screen.getByRole("button", { name: "Enviar hoja" })).toBeDisabled();
  expect(flow.context.submit).not.toHaveBeenCalled(); expect(flow.context.value.currentVersion.photoFileIds).toEqual([801, 802]);
});
it("guards departure from an unuploaded selection and preserves it when navigation is cancelled", async () => {
  const flow = setupD6(); await files(); await screen.findByRole("button", { name: "Seleccionar foto" });
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(["photo"], "pending.png", { type: "image/png" })] } });
  await userEvent.click(within(screen.getByRole("region", { name: "Detalle de la obra" })).getByRole("link", { name: "Hojas de servicio" }));
  await screen.findByRole("alertdialog"); await button("Seguir aquí"); expect(screen.getByText(/pending.png/)).toBeVisible();
  await userEvent.click(within(screen.getByRole("region", { name: "Detalle de la obra" })).getByRole("link", { name: "Hojas de servicio" })); await button("Salir");
  await screen.findByRole("button", { name: "Abrir hoja 71" }); expect(flow.files).toHaveLength(0); expect(flow.context.write).not.toHaveBeenCalled();
});
it("detects a selected photo deleted from the job and requires an explicit save to remove the missing reference", async () => {
  const flow = setupD6(); await files(); await upload(); await sheet(); await pick(801);
  await button("Guardar selección de evidencias"); await screen.findByText(/Selección de evidencias guardada/);
  await userEvent.click(screen.getByRole("link", { name: "Volver a la obra" })); await files();
  await userEvent.click(await screen.findByRole("button", { name: "Eliminar archivo 801" })); await button("Eliminar archivo"); await screen.findByText("Archivo eliminado de la obra.");
  await sheet(); await screen.findByText(/Fotos faltantes: 801/); expect(flow.context.value.currentVersion.photoFileIds).toEqual([801]);
  await button("Guardar selección de evidencias"); await waitFor(() => expect(flow.context.value.currentVersion.photoFileIds).toEqual([]));
  expect(flow.context.submit).not.toHaveBeenCalled(); expect(flow.files).toHaveLength(0);
});
