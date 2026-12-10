import { fireEvent, screen } from "@testing-library/react";

export function fieldControl(label: string) {
  const field = screen.queryByRole("group", { name: label }) ?? screen.getByLabelText(label, { exact: true });
  return field.querySelector<HTMLElement>('[role="spinbutton"]') ?? field;
}

export function fillField(label: string, value: string) {
  const field = screen.queryByRole("group", { name: label }) ?? screen.getByLabelText(label, { exact: true });
  const segments = field.querySelectorAll<HTMLElement>('[role="spinbutton"]');
  if (!segments.length) { fireEvent.change(field, { target: { value } }); return; }
  for (const segment of segments) for (let i = 0; i < 4; i++) fireEvent.keyDown(segment, { key: "Backspace" });
  if (!value) return;
  const [year, month, day] = value.split("-");
  for (const [type, text] of [["year", year], ["month", month], ["day", day]]) {
    const segment = field.querySelector<HTMLElement>(`[data-type="${type}"]`)!;
    fireEvent.focus(segment);
    for (const key of text) fireEvent(segment, new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: key }));
  }
}
