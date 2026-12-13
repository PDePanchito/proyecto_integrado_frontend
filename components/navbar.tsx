import { Drawer } from "@heroui/react";

export function MobileMenuToggle() {
  return (
    <Drawer.Trigger
      aria-label="Menú"
      aria-haspopup="dialog"
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-focus"
    >
      <svg
        aria-hidden="true"
        className="size-6"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path
          d="M4 6h16M4 12h16M4 18h16"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
        />
      </svg>
    </Drawer.Trigger>
  );
}
