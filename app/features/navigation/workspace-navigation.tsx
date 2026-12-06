import { NavLink } from "react-router";
import { destinations, profiles, type NavigationRole } from "./role-navigation";

// Sections with their own top-level route; the rest are placeholders under /panel.
const routedSections: readonly string[] = ["clients", "suppliers"];

export function WorkspaceNavigation({ role, basePath }: { role: NavigationRole; basePath: string }) {
  return (
    <nav aria-label={`Navegación de ${profiles[role].label}`}>
      <ul className="flex flex-wrap gap-1 md:flex-col">
        {destinations(role).map(({ id, label }) => (
          <li key={id}>
            <NavLink end={!routedSections.includes(id)} to={routedSections.includes(id) && basePath === "/panel" ? `/${id}` : `${basePath}/${id}`}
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
