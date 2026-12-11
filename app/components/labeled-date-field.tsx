import { Calendar, DateField, DatePicker, Description, FieldError, Label } from "@heroui/react";
import { parseDate, type CalendarDate } from "@internationalized/date";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { DateFieldStateContext, I18nProvider } from "react-aria-components";

type Props = {
  label: string; name?: string; hint?: string; error?: string;
  value?: string; defaultValue?: string; onChange?: (value: string) => void;
  isRequired?: boolean; isDisabled?: boolean; isReadOnly?: boolean;
};
const firstDate = parseDate("0001-01-01");
const lastDate = parseDate("9999-12-31");

function date(value?: string): CalendarDate | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try { return parseDate(value); } catch { return null; }
}

// Serialize the visible civil-date segments. React Aria retains state.value from
// the last valid edit while displaying impossible dates such as February 31st.
function SerializedDate({ name, onChange, isDisabled }: Pick<Props, "name" | "onChange" | "isDisabled">) {
  const state = useContext(DateFieldStateContext)!;
  const fields = state.segments.filter(segment => ["day", "month", "year"].includes(segment.type));
  const visible = ["year", "month", "day"].map(type => {
    const segment = fields.find(field => field.type === type);
    return String(segment?.value ?? "").padStart(type === "year" ? 4 : 2, "0");
  }).join("-");
  const value = fields.every(segment => segment.isPlaceholder) ? "" :
    fields.some(segment => segment.isPlaceholder) ? "incomplete" : date(visible)?.toString() ?? "incomplete";
  const previous = useRef(value);
  useLayoutEffect(() => {
    if (previous.current !== value) { previous.current = value; onChange?.(value); }
  }, [value, onChange]);
  return <input type="hidden" name={name} value={value} disabled={isDisabled} />;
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
    granularity="day" shouldForceLeadingZeros minValue={firstDate} maxValue={lastDate}
    className="min-w-0 w-full" data-date-name={name}>
    <Label>{label}</Label>
    <DateField.Group className="min-h-11 w-full min-w-0 border border-(--field-border)">
      <DateField.Input>{segment => <><DateField.Segment segment={segment} data-date-segment={segment.isEditable ? segment.type : undefined} />
        {segment.type === "year" && <SerializedDate name={name} onChange={change} isDisabled={props.isDisabled} />}</>}</DateField.Input>
      <DateField.Suffix><DatePicker.Trigger aria-label={`Abrir calendario de ${label.toLowerCase()}`} className="min-h-11 min-w-11">
        <DatePicker.TriggerIndicator />
      </DatePicker.Trigger></DateField.Suffix>
    </DateField.Group>
    {hint && <Description>{hint}</Description>}
    {error && <FieldError>{error}</FieldError>}
    <DatePicker.Popover containerPadding={2} className="p-1 motion-reduce:animate-none!">
      <Calendar aria-label={`Calendario de ${label.toLowerCase()}`} minValue={firstDate} maxValue={lastDate}
        className="w-[min(19.25rem,calc(100vw-0.75rem))] max-w-none">
      <Calendar.Header><Calendar.NavButton className="min-h-11 min-w-11" slot="previous" aria-label="Mes anterior" />
        <Calendar.Heading /><Calendar.NavButton className="min-h-11 min-w-11" slot="next" aria-label="Mes siguiente" /></Calendar.Header>
      <Calendar.Grid><Calendar.GridHeader>{day => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader>
        <Calendar.GridBody>{day => <Calendar.Cell date={day} className="min-h-11" />}</Calendar.GridBody></Calendar.Grid>
    </Calendar></DatePicker.Popover>
  </DatePicker></I18nProvider>;
}
