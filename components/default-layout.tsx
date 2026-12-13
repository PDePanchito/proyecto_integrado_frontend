import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ConnectionNotice } from "../app/features/connectivity/connection-notice";
import { WorkspaceMenuSlotContext } from "../app/features/navigation/workspace-menu-slot";
import { ThemeSwitch } from "./theme-switch";

export function DefaultLayout({ children }: { children: ReactNode }) {
  const [menuSlot, setMenuSlot] = useState<HTMLDivElement | null>(null);
  return (
    <div className="min-h-screen">
      <a className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-surface focus:p-3" href="#contenido">
        Saltar al contenido
      </a>
      <header className="border-b border-separator bg-surface">
        <div className="mx-auto flex min-h-16 max-w-5xl items-center justify-between gap-2 px-2 sm:gap-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <div className="shrink-0 empty:hidden md:hidden" ref={setMenuSlot} />
            <Link to="/" aria-label="Omega FYAG, inicio" className="flex min-h-11 min-w-0 items-center gap-1.5 text-sm font-semibold sm:gap-2 sm:text-base">
              <img alt="" src="/icons/omega-192.png" width={36} height={36} className="size-8 shrink-0 rounded-lg sm:size-9" />
              <span>Omega FYAG</span>
            </Link>
          </div>
          <ThemeSwitch />
        </div>
      </header>
      <main id="contenido" tabIndex={-1} className="mx-auto max-w-5xl px-[min(1rem,3vw)] py-8 sm:px-8 md:py-12">
        <ConnectionNotice />
        <WorkspaceMenuSlotContext.Provider value={menuSlot}>{children}</WorkspaceMenuSlotContext.Provider>
      </main>
    </div>
  );
}
