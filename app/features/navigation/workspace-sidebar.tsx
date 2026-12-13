import { Drawer, useOverlayState } from "@heroui/react";
import { useContext, useEffect, useSyncExternalStore } from "react";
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
  const state = useOverlayState();
  const { close } = state;
  const { key } = useLocation();
  useEffect(close, [close, key]);

  return (
    <Drawer state={state}>
      <MobileMenuToggle />
      <Drawer.Backdrop>
        <Drawer.Content placement="right">
          <Drawer.Dialog
            aria-label="Menú"
            className="border-l border-separator bg-surface pt-[max(1rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] shadow-none"
          >
            <Drawer.Header className="flex-row items-start justify-between border-b border-separator pb-3">
              <div className="min-w-0 space-y-1 pl-3">
                <p className="break-words font-semibold">{user.displayName}</p>
                <p className="text-sm text-muted">{profiles[user.role].label}</p>
              </div>
              <Drawer.CloseTrigger
                aria-label="Cerrar menú"
                className="static -mt-1.5 -mr-1 size-11 rounded-md bg-transparent text-foreground hover:bg-transparent [&_svg]:size-6"
              />
            </Drawer.Header>
            <Drawer.Body>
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
