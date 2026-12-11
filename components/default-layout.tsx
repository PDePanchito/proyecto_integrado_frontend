import type { ReactNode } from "react";
import { Link } from "react-router";
import { ConnectionNotice } from "../app/features/connectivity/connection-notice";
import { ThemeSwitch } from "./theme-switch";

export function DefaultLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <a className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-surface focus:p-3" href="#contenido">
        Saltar al contenido
      </a>
      <header className="border-b border-separator bg-surface">
        <div className="mx-auto flex min-h-16 max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 sm:px-8">
          <Link to="/" aria-label="Omega FYAG, inicio" className="flex min-h-11 items-center gap-2 font-semibold">
            <img alt="" src="/icons/omega-192.png" width={36} height={36} className="rounded-lg" />
            Omega FYAG
          </Link>
          <ThemeSwitch />
        </div>
      </header>
      <main id="contenido" tabIndex={-1} className="mx-auto max-w-5xl px-[min(1rem,3vw)] py-8 sm:px-8 md:py-12">
        <ConnectionNotice />
        {children}
      </main>
    </div>
  );
}
