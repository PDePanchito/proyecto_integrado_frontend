import { Button, Dropdown, useTheme } from "@heroui/react";
import { MoonFilledIcon, SunFilledIcon } from "./icons";

const choices = { system: "Usar tema del dispositivo", light: "Tema claro", dark: "Tema oscuro" };

export function ThemeSwitch() {
  const { theme, setTheme } = useTheme("system");
  return (
    <Dropdown>
      <Button isIconOnly variant="ghost" className="size-11 text-foreground" aria-label="Elegir tema">
        <SunFilledIcon className="size-5 dark:hidden" />
        <MoonFilledIcon className="hidden size-5 dark:block" />
      </Button>
      <Dropdown.Popover>
        <Dropdown.Menu aria-label="Apariencia" selectionMode="single"
          selectedKeys={[theme]} onAction={key => setTheme(String(key))}>
          {Object.entries(choices).map(([key, label]) => (
            <Dropdown.Item key={key} id={key} textValue={label} className="min-h-11">
              {label}<Dropdown.ItemIndicator />
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
