import { Checkbox, Label } from "@heroui/react";

export function SheetCheckboxRow({ label, selected, disabled, onChange }: {
  label: string; selected: boolean; disabled: boolean; onChange: (checked: boolean) => void;
}) {
  return <Checkbox isSelected={selected} isDisabled={disabled} onChange={onChange} className="w-full min-w-0">
    <Checkbox.Content className={`flex min-h-12 w-full justify-between rounded-lg border px-3 py-2
      data-[focus-visible=true]:outline-2 data-[focus-visible=true]:outline-offset-2 data-[focus-visible=true]:outline-focus
      ${selected ? "border-accent bg-accent/10" : "border-separator bg-surface"}`}>
      <Label className="min-w-0 wrap-break-word">{label}</Label>
      <Checkbox.Control className={`size-6 shrink-0 rounded-md border-2 shadow-none
        ${selected ? "border-accent" : "border-foreground/70"}`}>
        <Checkbox.Indicator className="size-4 [&_svg]:size-4" />
      </Checkbox.Control>
    </Checkbox.Content>
  </Checkbox>;
}
