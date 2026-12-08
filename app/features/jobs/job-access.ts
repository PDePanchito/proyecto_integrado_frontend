import type { NavigationRole } from "../navigation/role-navigation";

// The server authorizes access. These rules only drive the UI.
const jobsTitles: Record<NavigationRole, string | undefined> = {
  management: "Obras", finance: "Obras", warehouse: undefined,
  supervisor: "Obras", technician: "Mis obras", reader: "Registro de obras",
};
const agendaTitles: Record<NavigationRole, string | undefined> = {
  management: "Agenda", finance: undefined, warehouse: undefined,
  supervisor: "Agenda", technician: "Mi jornada", reader: undefined,
};

export const jobsTitle = (role: NavigationRole) => jobsTitles[role];
export const agendaTitle = (role: NavigationRole) => agendaTitles[role];
export const canReadJobs = (role: NavigationRole) => jobsTitle(role) !== undefined;
export const canReadAgenda = (role: NavigationRole) => agendaTitle(role) !== undefined;
