import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { MobileMenuToggle } from "../../../components/navbar";
import { SessionReadContext } from "../auth/session-boundary";
import type { SessionView } from "../auth/session";
import { profiles } from "./role-navigation";
import { WorkspaceMenuSlotContext } from "./workspace-menu-slot";
import { WorkspaceNavigation } from "./workspace-navigation";

type User = SessionView["user"];
const desktopQuery = "(min-width: 48rem)";

function subscribeToDesktop(onChange: () => void) {
  const media = window.matchMedia?.(desktopQuery);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

function isDesktop() {
  return window.matchMedia?.(desktopQuery).matches ?? true;
}

function MobileWorkspaceMenu({ user }: { user: User }) {
  const [isMenuOpen, setMenuOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  function closeMenu() {
    setMenuOpen(false);
    toggle.current?.focus();
  }

  useEffect(() => {
    if (!isMenuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) closeMenu();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isMenuOpen]);

  return (
    <>
      <MobileMenuToggle ref={toggle} isMenuOpen={isMenuOpen} onToggle={() => setMenuOpen(!isMenuOpen)} />
      {isMenuOpen && (
        <div className="w-full border-t border-separator py-3">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 px-3 text-sm">
            <span className="min-w-0 break-words font-semibold">{user.displayName}</span>
            <span className="text-muted">{profiles[user.role].label}</span>
          </div>
          <WorkspaceNavigation role={user.role} basePath="/panel" stacked onNavigate={closeMenu} />
        </div>
      )}
    </>
  );
}

export function WorkspaceSidebar({ user, showDesktopProfile = false }: {
  user: User | undefined; showDesktopProfile?: boolean;
}) {
  const { key } = useLocation();
  const slot = useContext(WorkspaceMenuSlotContext);
  const suspended = useContext(SessionReadContext)?.suspended;
  const desktop = useSyncExternalStore(subscribeToDesktop, isDesktop, () => true);
  // Unmount the menu and its portal immediately when the protected outlet is hidden.
  if (suspended) return null;

  const menu = user && !desktop && <MobileWorkspaceMenu key={key} user={user} />;
  return <>
    {slot ? createPortal(menu, slot) : slot === undefined && menu}
    {desktop && <aside className="hidden min-w-0 space-y-3 md:block">
      {user && <>
        {showDesktopProfile && <>
          <p className="break-words font-semibold">{user.displayName}</p>
          <p className="text-sm text-muted">{profiles[user.role].label}</p>
        </>}
        <WorkspaceNavigation role={user.role} basePath="/panel" />
      </>}
    </aside>}
  </>;
}
