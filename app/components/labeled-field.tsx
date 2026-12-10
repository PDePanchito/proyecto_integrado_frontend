import { Description, FieldError, Input, Label, TextField } from "@heroui/react";
import type { ComponentProps } from "react";
import { LabeledDateField } from "./labeled-date-field";

type Props = Omit<ComponentProps<typeof TextField>, "children" | "isInvalid"> & {
  label: string;
  hint?: string;
  error?: string;
};

export function LabeledField({ label, hint, error, ...props }: Props) {
  if (props.type === "date") return <LabeledDateField label={label} hint={hint} error={error}
    name={props.name} value={props.value} defaultValue={props.defaultValue} onChange={props.onChange}
    isRequired={props.isRequired} isDisabled={props.isDisabled} isReadOnly={props.isReadOnly} />;
  return (
    <TextField {...props} isInvalid={Boolean(error)} fullWidth>
      <Label>{label}</Label>
      <Input className="min-h-11 border border-(--field-border)" />
      {hint && <Description>{hint}</Description>}
      {error && <FieldError>{error}</FieldError>}
    </TextField>
  );
}
