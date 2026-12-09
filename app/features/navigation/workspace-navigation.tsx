import { NavLink } from "react-router";
import { destinations, profiles, type NavigationRole } from "./role-navigation";

export function WorkspaceNavigation({ role, basePath }: { role: NavigationRole; basePath: string }) {
  return (
    <nav aria-label={`Navegación de ${profiles[role].label}`}>
      <ul className="flex flex-wrap gap-1 md:flex-col">
        {destinations(role).map(({ id, label, target }) => (
          <li key={id}>
            <NavLink end={basePath === "/panel" ? !target : id !== "clients"}
              to={(basePath === "/panel" && target) || `${basePath}/${id}`}
              className={({ isActive }) =>
                `flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-focus ${isActive ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-surface"}`
              }>
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
