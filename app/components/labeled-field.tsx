import { Description, FieldError, Input, Label, TextField } from "@heroui/react";
import type { ComponentProps } from "react";

type Props = Omit<ComponentProps<typeof TextField>, "children" | "isInvalid"> & {
  label: string;
  hint?: string;
  error?: string;
};

export function LabeledField({ label, hint, error, ...props }: Props) {
  return (
    <TextField {...props} isInvalid={Boolean(error)} fullWidth>
      <Label>{label}</Label>
      <Input className="min-h-11 border border-(--field-border)" />
      {hint && <Description>{hint}</Description>}
      {error && <FieldError>{error}</FieldError>}
    </TextField>
  );
}
