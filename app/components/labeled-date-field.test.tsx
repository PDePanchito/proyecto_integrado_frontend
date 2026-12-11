import { fillField } from "../../tests/date-fields";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LabeledDateField } from "./labeled-date-field";

it("renders a Spanish HeroUI calendar and submits an ISO date", async () => {
  const change = vi.fn();
  const { container } = render(<form><LabeledDateField label="Desde" name="from" defaultValue="2026-12-09" onChange={change} /></form>);
  expect(screen.getAllByRole('spinbutton')).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: /Abrir calendario de desde/ }));
  const calendar = await screen.findByRole("grid");
  expect(calendar).toBeVisible();
  fireEvent.click(within(calendar).getByRole("button", { name: /15/ }));
  expect(new FormData(container.querySelector("form")!).get("from")).toBe("2026-12-15");
  expect(change).toHaveBeenLastCalledWith("2026-12-15");
});

it("serializes partial keyboard input without treating it as a cleared bound", () => {
  const changed = vi.fn();
  const { container } = render(<form><LabeledDateField label="Hasta" name="to" defaultValue="2026-12-09" onChange={changed} /></form>);
  const day = container.querySelector('[data-type="day"]')!;
  fireEvent.keyDown(day, { key: "Backspace" });
  expect(new FormData(container.querySelector("form")!).get("to")).toBe("incomplete");
  expect(changed).toHaveBeenLastCalledWith("incomplete");
});

it("accepts segmented keyboard input and clears all segments", () => {
  const { container } = render(<form><LabeledDateField label="Desde" name="from" /></form>);
  fillField("Desde", "2028-02-29");
  expect(new FormData(container.querySelector("form")!).get("from")).toBe("2028-02-29");
  fillField("Desde", "");
  expect(new FormData(container.querySelector("form")!).get("from")).toBe("");
});

it("retains a controlled partial date and responds to an external reset", () => {
  function Controlled() {
    const [value, setValue] = useState("2026-12-09");
    return <form><LabeledDateField label="Fecha" name="date" value={value} onChange={setValue} />
      <button type="button" onClick={() => setValue("")}>Limpiar</button></form>;
  }
  const { container } = render(<Controlled />);
  fireEvent.keyDown(container.querySelector('[data-type="day"]')!, { key: "Backspace" });
  expect(new FormData(container.querySelector("form")!).get("date")).toBe("incomplete");
  fireEvent.click(screen.getByRole("button", { name: "Limpiar" }));
  expect(new FormData(container.querySelector("form")!).get("date")).toBe("");
});

it.each(["isDisabled", "isReadOnly"] as const)("prevents edits when %s", prop => {
  const change = vi.fn();
  const { container } = render(<LabeledDateField label="Fecha" defaultValue="2026-12-09" onChange={change} {...{ [prop]: true }} />);
  fireEvent.keyDown(container.querySelector('[data-type="day"]')!, { key: "ArrowUp" });
  expect(change).not.toHaveBeenCalled();
});

it("opens with the keyboard, closes on Escape and restores trigger focus without submitting", async () => {
  const user = userEvent.setup(); const submit = vi.fn(event => event.preventDefault());
  render(<form onSubmit={submit}><LabeledDateField label="Fecha" defaultValue="2026-12-09" /></form>);
  const trigger = screen.getByRole("button", { name: /Abrir calendario de fecha/ });
  trigger.focus(); await user.keyboard("{Enter}");
  expect(await screen.findByRole("grid")).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(submit).not.toHaveBeenCalled();
});

function replaceSegment(container: HTMLElement, type: string, text: string) {
  const segment = container.querySelector<HTMLElement>(`[data-type="${type}"]`)!;
  fireEvent.focus(segment);
  for (let i = 0; i < 4; i++) fireEvent.keyDown(segment, { key: "Backspace" });
  for (const key of text) fireEvent(segment, new InputEvent("beforeinput", {
    bubbles: true, cancelable: true, inputType: "insertText", data: key,
  }));
}

it.each([
  ["2026-01-31", "month", "02"],
  ["2026-03-31", "month", "04"],
  ["2028-02-29", "year", "2027"],
  ["2000-02-29", "year", "1900"],
])("rejects visible impossible dates instead of submitting the previous value (%s)", (initial, type, text) => {
  const changed = vi.fn(); const submitted = vi.fn();
  const { container } = render(<form onSubmit={event => {
    event.preventDefault(); submitted(new FormData(event.currentTarget).get("date"));
  }}><LabeledDateField label="Fecha" name="date" defaultValue={initial} onChange={changed} /></form>);
  replaceSegment(container, type, text);
  expect(container.querySelector(`[data-type="${type}"]`)).toHaveTextContent(String(Number(text)));
  expect(new FormData(container.querySelector("form")!).get("date")).toBe("incomplete");
  expect(changed).toHaveBeenLastCalledWith("incomplete");
  fireEvent.submit(container.querySelector("form")!);
  expect(submitted).toHaveBeenLastCalledWith("incomplete");
  fillField("Fecha", "2028-02-29");
  expect(new FormData(container.querySelector("form")!).get("date")).toBe("2028-02-29");
  expect(changed).toHaveBeenLastCalledWith("2028-02-29");
});

it("keeps a controlled impossible edit visible and emits the correction", () => {
  const changed = vi.fn();
  function Controlled() {
    const [value, setValue] = useState("2026-01-31");
    return <form><LabeledDateField label="Fecha" name="date" value={value}
      onChange={next => { changed(next); setValue(next); }} /></form>;
  }
  const { container } = render(<Controlled />);
  replaceSegment(container, "month", "02");
  expect(container.querySelector('[data-type="day"]')).toHaveTextContent("31");
  expect(container.querySelector('[data-type="month"]')).toHaveTextContent("02");
  expect(changed).toHaveBeenLastCalledWith("incomplete");
  expect(new FormData(container.querySelector("form")!).get("date")).toBe("incomplete");
});

it.each([true, false])("serializes only enabled fields (disabled=%s)", isDisabled => {
  const { container } = render(<form><LabeledDateField label="Fecha" name="date"
    defaultValue="2026-12-09" isDisabled={isDisabled} isReadOnly={!isDisabled} /></form>);
  expect(new FormData(container.querySelector("form")!).get("date")).toBe(isDisabled ? null : "2026-12-09");
});

it.each(["0001-01-15", "1899-12-15", "2100-01-15", "9999-12-15"])("allows calendar selection across the civil-date range (%s)", async initial => {
  const { container } = render(<form><LabeledDateField label="Fecha" name="date" defaultValue={initial} /></form>);
  fireEvent.click(screen.getByRole("button", { name: /Abrir calendario/ }));
  const grid = await screen.findByRole("grid");
  const day = within(grid).getByRole("button", { name: /16 de/ });
  expect(day).not.toHaveAttribute("aria-disabled", "true");
  fireEvent.click(day);
  expect(new FormData(container.querySelector("form")!).get("date")).toBe(initial.replace(/15$/, "16"));
});
