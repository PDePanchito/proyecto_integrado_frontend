import { useContext } from "react";
import { createPath, NavLink, UNSAFE_DataRouterContext } from "react-router";
import { destinations, profiles, type NavigationRole } from "./role-navigation";

export function WorkspaceNavigation({ role, basePath, stacked = false, onNavigate }: {
  role: NavigationRole; basePath: string; stacked?: boolean; onNavigate?: () => void;
}) {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  return (
    <nav aria-label={`Navegación de ${profiles[role].label}`}>
      <ul className={stacked ? "flex flex-col gap-1" : "flex flex-wrap gap-1 md:flex-col"}>
        {destinations(role).map(({ id, label, target }) => {
          const to = (basePath === "/panel" && target) || `${basePath}/${id}`;
          const preventRedundantNavigation = dataRouter &&
            (to.startsWith("/jobs?") || ["/items", "/suppliers", "/search", "/agenda", "/panel/summary"].includes(to));
          return <li key={id}>
            <NavLink end={basePath === "/panel" ? !target : id !== "clients"}
              to={to}
              onClick={onNavigate || preventRedundantNavigation ? event => {
                if (event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
                if (preventRedundantNavigation) {
                  // The router may have changed locations before React commits the next render.
                  const { location, navigation } = dataRouter.router.state;
                  const current = to === "/agenda" || to.startsWith("/jobs?")
                    ? createPath({ ...location, pathname: location.pathname.replace(/\/$/, ""), hash: "" })
                    : createPath(location);
                  if (navigation.state === "idle" && current === to) event.preventDefault();
                }
                onNavigate?.();
              } : undefined}
              className={({ isActive }) => stacked
                ? `flex min-h-11 items-center rounded-lg px-3 focus-visible:outline-2 focus-visible:outline-focus ${isActive ? "bg-accent/10 font-semibold text-accent" : "text-foreground"}`
                : `flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-focus ${isActive ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-surface"}`
              }>
              {label}
            </NavLink>
          </li>;
        })}
      </ul>
    </nav>
  );
}
