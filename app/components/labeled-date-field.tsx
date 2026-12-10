import { Calendar, DateField, DatePicker, Description, FieldError, Label } from "@heroui/react";
import { parseDate, type CalendarDate } from "@internationalized/date";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { DateFieldStateContext, I18nProvider } from "react-aria-components";

type Props = {
  label: string; name?: string; hint?: string; error?: string;
  value?: string; defaultValue?: string; onChange?: (value: string) => void;
  isRequired?: boolean; isDisabled?: boolean; isReadOnly?: boolean;
};
function date(value?: string): CalendarDate | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try { return parseDate(value); } catch { return null; }
}

// Keep calendar dates independent of the browser's time zone. Incomplete segmented
// input is deliberately invalid instead of silently removing a previously set bound.
function SerializedDate({ name, onChange }: Pick<Props, "name" | "onChange">) {
  const state = useContext(DateFieldStateContext)!;
  const fields = state.segments.filter(segment => ["day", "month", "year"].includes(segment.type));
  const value = fields.every(segment => segment.isPlaceholder) ? "" :
    fields.some(segment => segment.isPlaceholder) ? "incomplete" : state.value?.toString() ?? "incomplete";
  const previous = useRef(value);
  useLayoutEffect(() => {
    if (previous.current !== value) { previous.current = value; onChange?.(value); }
  }, [value, onChange]);
  return <input type="hidden" name={name} value={value} />;
}

export function LabeledDateField({ label, name, hint, error, value, defaultValue, onChange, ...props }: Props) {
  const initial = value ?? defaultValue ?? "";
  const emitted = useRef(initial);
  const [reset, setReset] = useState({ value: initial, key: 0 });
  useLayoutEffect(() => {
    if (value !== undefined && value !== emitted.current) {
      emitted.current = value;
      setReset(previous => ({ value, key: previous.key + 1 }));
    }
  }, [value]);
  const change = (next: string) => { emitted.current = next; onChange?.(next); };
  return <I18nProvider locale="es-CL"><DatePicker<CalendarDate> key={reset.key} {...props}
    defaultValue={date(reset.value)} validationBehavior="aria" isInvalid={Boolean(error)}
    granularity="day" shouldForceLeadingZeros
    className="min-w-0 w-full" data-date-name={name}>
    <Label>{label}</Label>
    <DateField.Group className="min-h-11 w-full min-w-0 border border-(--field-border)">
      <DateField.Input>{segment => <><DateField.Segment segment={segment} />
        {segment.type === "year" && <SerializedDate name={name} onChange={change} />}</>}</DateField.Input>
      <DateField.Suffix><DatePicker.Trigger aria-label={`Abrir calendario de ${label.toLowerCase()}`} className="min-h-11 min-w-11">
        <DatePicker.TriggerIndicator />
      </DatePicker.Trigger></DateField.Suffix>
    </DateField.Group>
    {hint && <Description>{hint}</Description>}
    {error && <FieldError>{error}</FieldError>}
    <DatePicker.Popover><Calendar aria-label={`Calendario de ${label.toLowerCase()}`}>
      <Calendar.Header><Calendar.NavButton slot="previous" aria-label="Mes anterior" />
        <Calendar.Heading /><Calendar.NavButton slot="next" aria-label="Mes siguiente" /></Calendar.Header>
      <Calendar.Grid><Calendar.GridHeader>{day => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader>
        <Calendar.GridBody>{day => <Calendar.Cell date={day} />}</Calendar.GridBody></Calendar.Grid>
    </Calendar></DatePicker.Popover>
  </DatePicker></I18nProvider>;
}
