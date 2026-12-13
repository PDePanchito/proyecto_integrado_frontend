import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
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
function selectFile(file: File) {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
}
async function upload(document = false) {
  await screen.findByRole("button", { name: document ? "Seleccionar PDF" : "Seleccionar foto" });
  selectFile(new File(["synthetic evidence"], document ? "demo.pdf" : "demo.png", { type: document ? "application/pdf" : "image/png" }));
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
  await sheet(/3 fotos disponibles/); expect(screen.getByText("3 fotos guardadas en la hoja")).toBeVisible(); expect(await screen.findByText("Firma guardada en la hoja.")).toBeVisible(); expect(screen.queryByRole("button", { name: "Guardar selección de evidencias" })).not.toBeInTheDocument();
  await button("Volver a la hoja"); await button("Historial y correcciones"); await button("Crear corrección"); await button("Crear borrador de corrección");
  await userEvent.click(await screen.findByRole("button", { name: "Consultar borrador actual" }));
  await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" })); await screen.findByText(/0 fotos seleccionadas/);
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
  expect(within(screen.getByRole("region", { name: "Revisar y enviar hoja" })).getByRole("alert")).toHaveTextContent("Falta 1 foto. Guardaste 2 de 3.");
  await button("Ir a Fotos y firma");
  expect(await screen.findByRole("heading", { name: /Fotos y firma/ })).toHaveFocus();
  expect(await screen.findByRole("checkbox", { name: "Foto 801 · Antes" })).toBeChecked();
  expect(screen.getByText("Firma guardada en la hoja.")).toBeVisible();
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

it("CP-47 rejects a disguised JPEG and an oversized photo without adding draft evidence", async () => {
  const flow = setupD6();
  await files();
  await screen.findByText("Sin archivos en esta página");

  flow.fetcher.mockResolvedValueOnce(Response.json({ code: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415 }));
  selectFile(new File(["plain text"], "texto.jpg", { type: "image/jpeg" }));
  await button("Subir archivo");
  expect(await screen.findByText(/El formato no está permitido/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Reintentar misma subida" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Seleccionar foto" })).toBeEnabled();
  await screen.findByText("Sin archivos en esta página");

  selectFile(new File([new Uint8Array(8 * 1024 * 1024 + 1)], "grande.png", { type: "image/png" }));
  expect(await screen.findByText(/Selecciona un JPEG, PNG o WebP con contenido y de hasta 8 MiB/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Subir archivo" })).not.toBeInTheDocument();
  expect(flow.fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);

  await sheet(/0 fotos seleccionadas/);
  expect(screen.queryByRole("checkbox", { name: /Foto/ })).not.toBeInTheDocument();
  expect(flow.files).toHaveLength(0);
  expect(flow.context.value.currentVersion).toMatchObject({ status: "draft", photoFileIds: [], signatureFileId: null });
  expect(flow.context.write).not.toHaveBeenCalled();
});

it("CP-49 preserves saved draft evidence after a failed upload and approves once after recovery", async () => {
  const flow = setupD6();
  await files();
  await upload();
  await upload();
  await sheet();
  await pick(801);
  await pick(802);
  await signAndSave();
  const draft = structuredClone(flow.context.value.currentVersion);

  await userEvent.click(screen.getByRole("link", { name: "Volver a la obra" }));
  await files();
  await screen.findByText("Antes · Archivo 802");
  const thirdPhoto = new File(["third photo"], "tercera.png", { type: "image/png" });
  let interruptUpload!: (error: Error) => void;
  const interruptedUpload = new Promise<Response>((_, reject) => { interruptUpload = reject; });
  flow.fetcher.mockReturnValueOnce(interruptedUpload);
  selectFile(thirdPhoto);
  await button("Subir archivo");
  expect(await screen.findByRole("button", { name: "Subiendo…" })).toBeDisabled();
  await act(async () => interruptUpload(new TypeError("Connection lost during upload")));
  expect(await within(screen.getByRole("region", { name: "Subir evidencia" })).findByRole("alert")).toHaveTextContent(/no se pudo establecer conexión/i);
  expect(screen.getByRole("button", { name: "Reintentar misma subida" })).toBeEnabled();
  expect(flow.files.map(file => file.id)).toEqual([801, 802, 803]);

  await userEvent.click(within(screen.getByRole("region", { name: "Detalle de la obra" })).getByRole("link", { name: "Hojas de servicio" }));
  await screen.findByRole("alertdialog", { name: "¿Salir de los archivos?" });
  await button("Salir");
  await userEvent.click(await screen.findByRole("button", { name: "Abrir hoja 71" }));
  await userEvent.click(await screen.findByRole("button", { name: "Revisar y enviar" }));
  expect(screen.getByRole("button", { name: "Enviar hoja" })).toBeDisabled();
  expect(flow.context.submit).not.toHaveBeenCalled();
  expect(flow.context.value.currentVersion).toEqual(draft);
  expect(draft).toMatchObject({ status: "draft", photoFileIds: [801, 802], signatureFileId: 803 });

  await button("Volver al borrador");
  await userEvent.click(screen.getByRole("link", { name: "Volver a la obra" }));
  await files();
  selectFile(thirdPhoto);
  await button("Subir archivo");
  await screen.findByText("Archivo almacenado correctamente en la obra.");
  await sheet(/2 fotos seleccionadas/);
  expect(screen.getByText("2 fotos guardadas en la hoja")).toBeVisible();
  expect(await screen.findByText("Firma guardada en la hoja.")).toBeVisible();
  await pick(804);
  await button("Guardar selección de evidencias");
  await screen.findByText(/Selección de evidencias guardada/);
  await review();
  await button("Enviar hoja");
  await button("Enviar y aprobar automáticamente");
  await screen.findByText(/El servidor confirmó la aprobación automática/);
  expect(flow.context.submit).toHaveBeenCalledOnce();
  expect(flow.fetcher.mock.calls.filter(([input]) => String(input).endsWith("/submit"))).toHaveLength(1);
  expect(flow.context.value.currentVersion).toMatchObject({ status: "approved", photoFileIds: [801, 802, 804], signatureFileId: 803 });

  await button("Ver hoja aprobada");
  await userEvent.click(await screen.findByRole("button", { name: "Fotos y firma" }));
  await screen.findByText("3 fotos disponibles");
  expect(screen.getByText("3 fotos guardadas en la hoja")).toBeVisible();
  const photos = within(screen.getByRole("list", { name: "Fotos disponibles" })).getAllByRole("link");
  expect(photos.map(photo => photo.getAttribute("href"))).toEqual([801, 802, 804].map(id => `/api/files/${id}/content`));
});
