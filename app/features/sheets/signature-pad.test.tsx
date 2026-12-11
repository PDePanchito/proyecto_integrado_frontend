import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { SignaturePad } from "./signature-pad";

const ctx = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() };
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 300, height: 100 } as DOMRect);
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn(); HTMLCanvasElement.prototype.hasPointerCapture = vi.fn(() => true);
  HTMLCanvasElement.prototype.releasePointerCapture = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["synthetic PNG"], { type: "image/png" })));
});
function setup(disabled = false) {
  const onPrepare = vi.fn(), onDirty = vi.fn(); const result = render(<SignaturePad {...{ disabled, onPrepare, onDirty }} />);
  const area = screen.getByLabelText("Área para dibujar la firma");
  function point(type: string, id: number, x = 30, y = 40, button = 0) {
    const event = new Event(type, { bubbles: true }); Object.assign(event, { pointerId: id, clientX: x, clientY: y, button, isPrimary: true });
    fireEvent(area, event);
  }
  function draw() { point("pointerdown", 1); point("pointermove", 1, 60, 60); point("pointerup", 1, 90, 50); }
  return { ...result, area, point, draw, onPrepare, onDirty };
}
it("prevents blank signatures and supports clearing without uploading", async () => {
  const { draw, onPrepare, onDirty } = setup(); expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeDisabled();
  draw(); expect(onDirty).toHaveBeenLastCalledWith(true);
  await userEvent.click(screen.getByRole("button", { name: "Limpiar firma" }));
  expect(onDirty).toHaveBeenLastCalledWith(false); expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeDisabled(); expect(onPrepare).not.toHaveBeenCalled();
});
it("scales pointer coordinates to the fixed bitmap and exports only on explicit action", async () => {
  const { draw, onPrepare } = setup(); draw(); expect(ctx.moveTo).toHaveBeenCalledWith(60, 60); expect(ctx.lineTo).toHaveBeenCalledWith(240, 90);
  expect(onPrepare).not.toHaveBeenCalled(); await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" }));
  expect(onPrepare).toHaveBeenCalledOnce(); expect(onPrepare.mock.calls[0][0]).toMatchObject({ type: "image/png" });
  expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/png");
});
it.each(["pointercancel", "lostpointercapture"])("discards interrupted strokes on %s", event => {
  const { point, onDirty } = setup(); point("pointerdown", 1); point("pointermove", 1, 50, 50); point(event, 1);
  expect(onDirty).toHaveBeenLastCalledWith(false); expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeDisabled();
});
it("ignores taps, secondary pointers, right clicks and completion by another pointer", () => {
  const { point } = setup(); point("pointerdown", 1); point("pointerup", 1);
  expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeDisabled();
  point("pointerdown", 1, 30, 40, 2); point("pointermove", 1, 50, 50); point("pointerup", 1);
  expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeDisabled();
  point("pointerdown", 1); point("pointerdown", 2); point("pointermove", 2, 70, 70); point("pointerup", 2); point("pointercancel", 1);
  expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeDisabled();
});
it("does not export while a stroke is active and retains completed strokes through suspension", async () => {
  const { draw, point, rerender, onPrepare, onDirty } = setup(); draw(); point("pointerdown", 2);
  await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" })); expect(onPrepare).not.toHaveBeenCalled();
  rerender(<SignaturePad disabled onPrepare={onPrepare} onDirty={onDirty} />);
  point("pointermove", 2, 70, 70); point("pointerup", 2); expect(onDirty).toHaveBeenLastCalledWith(true);
  rerender(<SignaturePad disabled={false} onPrepare={onPrepare} onDirty={onDirty} />);
  await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" })); expect(onPrepare).toHaveBeenCalledOnce();
});
it.each(["suspend", "unmount"])("ignores a delayed PNG result after %s", async mode => {
  let complete!: BlobCallback; vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => { complete = callback; });
  const { draw, rerender, unmount, onPrepare, onDirty } = setup(); draw(); await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" }));
  if (mode === "unmount") unmount(); else rerender(<SignaturePad disabled onPrepare={onPrepare} onDirty={onDirty} />);
  await act(async () => complete(new Blob(["PNG"], { type: "image/png" }))); expect(onPrepare).not.toHaveBeenCalled();
});
it.each(["null", "empty", "format", "throw"])("preserves the drawing after encoding failure %s", async failure => {
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => {
    if (failure === "throw") throw new Error("unsupported");
    callback(failure === "null" ? null : new Blob(failure === "empty" ? [] : ["image"], { type: failure === "format" ? "image/jpeg" : "image/png" }));
  });
  const { draw, onPrepare } = setup(); draw(); await userEvent.click(screen.getByRole("button", { name: "Almacenar firma" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Conserva el trazo"); expect(onPrepare).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeEnabled();
});

it("keeps an unsupported drawing context empty and explains recovery", () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const { draw, onPrepare } = setup(); draw();
  expect(screen.getByRole("alert")).toHaveTextContent("Conserva la hoja como borrador");
  expect(screen.getByRole("button", { name: "Almacenar firma" })).toBeDisabled(); expect(onPrepare).not.toHaveBeenCalled();
});
