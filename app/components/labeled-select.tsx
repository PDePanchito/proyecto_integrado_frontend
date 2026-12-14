import { Description, FieldError, Label, ListBox, Select } from "@heroui/react";

type Props<T extends string | number> = {
  label: string;
  items: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  name?: string;
  hint?: string;
  error?: string;
  isDisabled?: boolean;
  isRequired?: boolean;
};

export function LabeledSelect<T extends string | number>({
  label, items, value, onChange, className, name, hint, error, isDisabled, isRequired,
}: Props<T>) {
  return (
    <Select fullWidth className={className} name={name} value={value} isDisabled={isDisabled}
      isRequired={isRequired} isInvalid={Boolean(error)} validationBehavior="aria"
      onChange={key => {
        const item = items.find(option => option.id === key);
        if (item) onChange(item.id);
      }}>
      <Label>{label}{isRequired && <> <span aria-hidden="true">*</span></>}</Label>
      <Select.Trigger className="min-h-11 border border-(--field-border)">
        <Select.Value className="whitespace-normal wrap-anywhere" />
        <Select.Indicator />
      </Select.Trigger>
      {hint && <Description>{hint}</Description>}
      {error && <FieldError>{error}</FieldError>}
      <Select.Popover>
        <ListBox>
          {items.map(item => (
            <ListBox.Item key={item.id} id={item.id} textValue={item.label}>
              {item.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
