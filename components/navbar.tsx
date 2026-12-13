import type { Ref } from "react";

export function MobileMenuToggle({
  isMenuOpen,
  onToggle,
  ref,
}: {
  isMenuOpen: boolean;
  onToggle: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      aria-expanded={isMenuOpen}
      aria-label={isMenuOpen ? "Cerrar menú" : "Menú"}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-focus"
      onClick={onToggle}
      ref={ref}
      type="button"
    >
      <svg
        aria-hidden="true"
        className="size-6"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        {isMenuOpen ? (
          <path
            d="M6 18L18 6M6 6l12 12"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
          />
        ) : (
          <path
            d="M4 6h16M4 12h16M4 18h16"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
          />
        )}
      </svg>
    </button>
  );
}
