import { fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";

export function stubSignatureCanvas() {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 300, height: 100 } as DOMRect);
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn(); HTMLCanvasElement.prototype.hasPointerCapture = vi.fn(() => true); HTMLCanvasElement.prototype.releasePointerCapture = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["synthetic signature"], { type: "image/png" })));
}
export function drawSignature() {
  const area = screen.getByLabelText("Área para dibujar la firma");
  for (const [type, x] of [["pointerdown", 30], ["pointermove", 60], ["pointerup", 90]] as const) {
    const event = new Event(type, { bubbles: true }); Object.assign(event, { pointerId: 1, clientX: x, clientY: 40, button: 0, isPrimary: true }); fireEvent(area, event);
  }
}
