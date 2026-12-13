import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ConnectionNotice } from "../app/features/connectivity/connection-notice";
import { WorkspaceMenuSlotContext } from "../app/features/navigation/workspace-menu-slot";
import { ThemeSwitch } from "./theme-switch";

export function DefaultLayout({ children, showConnectionNotice = true }: {
  children: ReactNode;
  showConnectionNotice?: boolean;
}) {
  const [menuSlot, setMenuSlot] = useState<HTMLDivElement | null>(null);
  return (
    <div className="min-h-screen">
      <a className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-surface focus:p-3" href="#contenido">
        Saltar al contenido
      </a>
      <header className="border-b border-separator bg-surface">
        <div className="mx-auto flex max-w-5xl items-center gap-x-1 px-3 sm:px-8">
          <div className="contents md:hidden" ref={setMenuSlot} />
          <Link to="/" aria-label="Omega FYAG, inicio" className="mr-auto flex min-h-16 items-center gap-2 font-semibold">
            <img alt="" src="/icons/omega-192.png" width={36} height={36} className="size-8 rounded-lg sm:size-9" />
            <span>Omega FYAG</span>
          </Link>
          <ThemeSwitch />
        </div>
      </header>
      <main id="contenido" tabIndex={-1} className="mx-auto max-w-5xl px-[min(1rem,3vw)] py-8 sm:px-8 md:py-12">
        {showConnectionNotice && <ConnectionNotice />}
        <WorkspaceMenuSlotContext.Provider value={menuSlot}>{children}</WorkspaceMenuSlotContext.Provider>
      </main>
    </div>
  );
}
