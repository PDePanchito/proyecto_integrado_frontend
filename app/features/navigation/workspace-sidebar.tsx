import { Button, Drawer, useOverlayState } from "@heroui/react";
import { useContext, useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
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
  const state = useOverlayState();
  const { close } = state;
  const { key } = useLocation();
  useEffect(close, [close, key]);

  return (
    <Drawer state={state}>
      <Button variant="secondary" className="min-h-11 gap-1 px-2 sm:px-3">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
        Menú
      </Button>
      <Drawer.Backdrop>
        <Drawer.Content placement="left">
          <Drawer.Dialog className="pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <Drawer.CloseTrigger aria-label="Cerrar menú" className="top-[max(1rem,env(safe-area-inset-top))] min-h-11 min-w-11" />
            <Drawer.Header className="min-h-9 pr-10">
              <Drawer.Heading className="text-lg font-semibold">Menú</Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body>
              <div className="mb-3 space-y-1 border-b border-separator pb-3">
                <p className="break-words font-semibold text-foreground">{user.displayName}</p>
                <p>{profiles[user.role].label}</p>
              </div>
              <WorkspaceNavigation role={user.role} basePath="/panel" stacked onNavigate={close} />
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}

export function WorkspaceSidebar({ user, showDesktopProfile = false }: {
  user: User | undefined; showDesktopProfile?: boolean;
}) {
  const slot = useContext(WorkspaceMenuSlotContext);
  const suspended = useContext(SessionReadContext)?.suspended;
  const desktop = useSyncExternalStore(subscribeToDesktop, isDesktop, () => true);
  // Unmount the drawer and its portal immediately when the protected outlet is hidden.
  if (suspended) return null;

  const menu = user && !desktop && <MobileWorkspaceMenu user={user} />;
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
