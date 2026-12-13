import { act, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, createStaticHandler, isRouteErrorResponse, Outlet, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";
import { ErrorBoundary } from "../../root";
import type { SessionView } from "../auth/session";
import ProtectedSection from "../navigation/protected-route";
import { destinations, type NavigationRole } from "../navigation/role-navigation";
import AgendaRoute from "./agenda-route";
import { agendaTitle, canReadAgenda, canReadJobs, jobsTitle } from "./job-access";
import JobRoute, { loader, shouldRevalidate } from "./job-route";

vi.mock("../../../components/theme-switch", () => ({ ThemeSwitch: () => null }));

const roles = [
  { role: "management", profile: "Gerencia", register: "Obras", agenda: "Agenda", menu: [
    ["summary", "Resumen", "/panel/summary"], ["clients", "Clientes", "/clients"], ["suppliers", "Proveedores", "/suppliers"],
    ["purchases", "Órdenes de compra", "/panel/purchases"],
    ["inventory", "Inventario", "/items"], ["search", "Búsqueda por QR", "/search"], ["jobs", "Obras", "/jobs?status=en_proceso"], ["agenda", "Agenda", "/agenda"],
    ["corrections", "Correcciones", "/panel/corrections"], ["users", "Usuarios", "/panel/users"],
    ["audit", "Auditoría", "/panel/audit"],
  ] },
  { role: "finance", profile: "Administración y finanzas", register: "Obras", agenda: undefined, menu: [
    ["office", "Oficina", "/panel/office"], ["clients", "Clientes", "/clients"], ["suppliers", "Proveedores", "/suppliers"],
    ["purchases", "Órdenes de compra", "/panel/purchases"],
    ["jobs", "Obras", "/jobs?status=en_proceso"],
    ["collections", "Cobros", "/panel/collections"], ["payables", "Pagos a proveedores", "/panel/payables"], ["users", "Usuarios", "/panel/users"],
  ] },
  { role: "warehouse", profile: "Bodega", register: undefined, agenda: undefined, menu: [
    ["inventory", "Inventario", "/items"], ["movements", "Movimientos", "/panel/movements"],
    ["corrections", "Correcciones", "/panel/corrections"],
    ["search", "Búsqueda por QR", "/search"],
    ["suppliers", "Proveedores", "/suppliers"],
    ["purchases", "Órdenes de compra", "/panel/purchases"],
  ] },
  { role: "supervisor", profile: "Supervisión", register: "Obras", agenda: "Agenda", menu: [
    ["team", "Mi equipo", "/panel/team"], ["jobs", "Obras", "/jobs?status=en_proceso"], ["agenda", "Agenda", "/agenda"], ["sheets", "Hojas de servicio", "/panel/sheets"],
  ] },
  { role: "technician", profile: "Técnico", register: "Mis obras", agenda: "Mi jornada", menu: [
    ["day", "Mi jornada", "/agenda"], ["assigned", "Mis obras", "/jobs?status=en_proceso"],
    ["sheets", "Hojas de servicio", "/panel/sheets"], ["service", "Registrar servicio", "/panel/service"],
  ] },
  { role: "reader", profile: "Solo lectura", register: "Registro de obras", agenda: undefined, menu: [
    ["records", "Registros autorizados", "/panel/records"], ["register", "Registro de obras", "/jobs?status=en_proceso"],
  ] },
] as const;

const registerFor = (role: NavigationRole) => roles.find(item => item.role === role)!.register;

const unavailable = "Tu perfil no tiene permiso para realizar esta acción. Solicita acceso a la persona administradora.";
const registerText = "Consulta las obras correspondientes a tu perfil.";
const detailText = "Consulta la ficha de la obra.";
const agendaText = "Consulta las obras asignadas y sus fechas planificadas.";
const sessionFor = (role: NavigationRole): SessionView => ({
  user: { id: 1, displayName: "Persona de prueba", role },
  idleExpiresAt: "2030-01-01T01:00:00Z", expiresAt: "2030-01-01T08:00:00Z",
});

function open(path: string, session?: SessionView) {
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/api/jobs/")) return new Promise<Response>(() => {});
    const offset = Number(url.searchParams.get("offset"));
    return Response.json({ items: [], total: 0, limit: 20, offset });
  });
  const onError = vi.fn();
  const router = createMemoryRouter([{
    id: "root",
    path: "/",
    element: <Outlet context={session} />,
    ErrorBoundary,
    HydrateFallback: () => null,
    children: [
      { path: "jobs/:jobId?/:action?", Component: JobRoute, loader, shouldRevalidate },
      { path: "agenda", Component: AgendaRoute },
      { path: "panel/:section", Component: ProtectedSection },
    ],
  }], { initialEntries: [path] });
  render(<RouterProvider router={router} onError={onError} />, { onCaughtError: () => {} });
  return { router, onError, fetcher };
}

it.each(roles)("mirrors both backend read permissions and titles for $role", ({ role, register, agenda }) => {
  expect(canReadJobs(role)).toBe(register !== undefined);
  expect(canReadAgenda(role)).toBe(agenda !== undefined);
  expect(jobsTitle(role)).toBe(register);
  expect(agendaTitle(role)).toBe(agenda);
});

it.each(roles.flatMap(({ role, profile, register, agenda, menu }) => [
  { role, profile, menu, path: "/jobs", label: register, body: registerText },
  { role, profile, menu, path: "/jobs/2", label: register ? "Obra" : undefined, body: detailText },
  { role, profile, menu, path: "/agenda", label: agenda, body: agendaText },
]))("$role opens $path with the expected access and menu", async ({ role, profile, menu, path, label, body }) => {
  const session = sessionFor(role);
  const { router, fetcher } = open(path, session);
  const title = label ?? "Acceso restringido";
  const heading = await screen.findByRole("heading", { level: 1, name: title });
  expect(heading).toHaveAttribute("tabindex", "-1");
  expect(heading).toHaveClass("break-normal", "hyphens-manual");
  expect(heading.closest("section")).toHaveClass("@container");
  await waitFor(() => expect(heading).toHaveFocus());
  expect(document.title).toBe(`${title} · Omega FYAG`);
  const description = screen.getByText(label ? body : unavailable);
  expect(description).toBeVisible();
  expect(description).toHaveClass("break-words");
  const back = screen.queryByRole("link", { name: "Volver al inicio" });
  if (label) expect(back).not.toBeInTheDocument();
  else expect(back).toHaveAttribute("href", "/");
  expect(screen.getByText(session.user.displayName)).toBeVisible();
  expect(screen.getByText(profile, { exact: true })).toBeVisible();
  expect(router.state.location.pathname).toBe(path);
  expect(destinations(role).map(({ id, label }) => [id, label])).toEqual(menu.map(([id, text]) => [id, text]));
  const nav = screen.getByRole("navigation", { name: `Navegación de ${profile}` });
  expect(within(nav).getAllByRole("link").map(link => [link.textContent, link.getAttribute("href")]))
    .toEqual(menu.map(([, text, href]) => [text, href]));
  const active = within(nav).queryByRole("link", { current: "page" });
  if (path.startsWith("/jobs") && registerFor(role)) expect(active).toHaveTextContent(registerFor(role)!);
  else if (path === "/agenda" && label) expect(active).toHaveTextContent(label);
  else expect(active).not.toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(Number((path.startsWith("/jobs") || path === "/agenda") && Boolean(label)));
});

const invalidIds = [
  "0", "00", "007", "01", "2147483648", "9999999999", "99999999999999999999",
  "-1", "+1", "+8", "%201", "1%20", "1.0", "1.5", "1e3", "1e1", "00000000001", "0x1", "２", "%0A", "2%0A", "abc",
];

it.each([
  ...invalidIds.map(id => `/jobs/${id}/sheets`), "/jobs/new/sheets",
  ...invalidIds.map(id => `/jobs/${id}/edit`), "/jobs/new/edit",
  ...invalidIds.map(id => `/jobs/${id}/team`), "/jobs/new/team", "/jobs/2/otra",
])(
  "returns a root 404 for %s", async path => {
    const { router } = open(path, sessionFor("management"));
    expect(await screen.findByRole("heading", { name: "Página no encontrada" })).toBeVisible();
    const error = router.state.errors?.root;
    expect(isRouteErrorResponse(error) && error.status).toBe(404);
  },
);

it.each(invalidIds)("keeps the worker's uncached document 404 and session shell for malformed ID %s", async id => {
  const { query } = createStaticHandler([{ id: "jobs", path: "/jobs/:jobId?/:action?", loader }]);
  const response = await query(new Request(`https://omega.example.test/jobs/${id}`));
  expect(response).toMatchObject({
    statusCode: 404, errors: null,
    loaderHeaders: { jobs: new Headers({ "Cache-Control": "private, no-store" }) },
  });
});

it.each(invalidIds)("shows the same page 404 without fetching job ID %s", async id => {
  const { fetcher, router, onError } = open(`/jobs/${id}`, sessionFor("management"));
  expect(await screen.findByRole("heading", { name: "Página no encontrada", level: 1 })).toBeVisible();
  expect(screen.getByText("Revisa la dirección o vuelve al inicio.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Volver al inicio" })).toHaveAttribute("href", "/");
  expect(screen.queryByText("La obra no está disponible.")).not.toBeInTheDocument();
  expect(router.state.errors?.root ?? onError.mock.calls[0][0]).toHaveProperty("status", 404);
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["/jobs", "/jobs/1", "/jobs/2", "/jobs/31", "/jobs/999999999", "/jobs/2147483647"])("accepts %s in the job loader", async path => {
  const { router } = open(path, sessionFor("management"));
  expect(await screen.findByRole("heading", { name: path === "/jobs" ? "Obras" : "Obra" })).toBeVisible();
  expect(router.state.errors).toBeNull();
});

it.each(["/jobs", "/jobs/2", "/agenda", "/panel/jobs"])("throws a 404 without session context at %s", async path => {
  const { onError } = open(path);
  expect(await screen.findByRole("heading", { name: "Página no encontrada" })).toBeVisible();
  expect(onError.mock.calls[0][0]).toBeInstanceOf(Response);
  expect(onError.mock.calls[0][0]).toHaveProperty("status", 404);
});

it("moves focus on route changes and uses the root 404 after client navigation", async () => {
  const { router } = open("/jobs", sessionFor("technician"));
  await screen.findByRole("heading", { name: "Mis obras" });
  await act(() => router.navigate("/jobs/2"));
  const heading = screen.getByRole("heading", { name: "Obra" });
  expect(heading).toHaveFocus();
  screen.getByRole("link", { name: "Mi jornada" }).focus();
  await act(() => router.navigate("/jobs/31"));
  expect(heading).toHaveFocus();
  await act(() => router.navigate("/agenda"));
  expect(screen.getByRole("heading", { name: "Mi jornada" })).toHaveFocus();
  await act(() => router.navigate("/jobs"));
  expect(screen.getByRole("heading", { name: "Mis obras" })).toHaveFocus();
  await act(() => router.navigate("/jobs/007"));
  expect(screen.getByRole("heading", { name: "Página no encontrada" })).toBeVisible();
});

it("preserves the technician landing, section focus and forbidden fallback under /panel", async () => {
  const { router } = open("/panel/day", sessionFor("technician"));
  expect(screen.getByRole("heading", { name: "Mi jornada" })).toHaveFocus();
  expect(screen.getByText("Consulta las obras asignadas y sus fechas planificadas.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Mi jornada" })).toHaveAttribute("aria-current", "page");
  await act(() => router.navigate("/panel/assigned"));
  expect(screen.getByRole("heading", { name: "Mis obras" })).toHaveFocus();
  expect(router.state.location).toMatchObject({ pathname: "/jobs", search: "?status=en_proceso" });
  await act(() => router.navigate("/panel/jobs"));
  expect(screen.getByRole("heading", { name: "Acceso restringido" })).toHaveFocus();
  expect(screen.getByText(unavailable)).toBeVisible();
  expect(screen.getByRole("link", { name: "Volver al inicio" })).toHaveAttribute("href", "/");
});

it.each(roles.flatMap(({ role }) => ["jobs", "assigned"].map(section => ({ role, section }))))(
  "$role can only follow the $section bookmark if it owns that section", async ({ role, section }) => {
    const { router, fetcher } = open(`/panel/${section}`, sessionFor(role));
    const owned = section === "jobs" ? ["management", "finance", "supervisor"].includes(role) : role === "technician";
    expect(await screen.findByRole("heading", { name: owned ? registerFor(role)! : "Acceso restringido" })).toBeVisible();
    expect(router.state.location.pathname).toBe(owned ? "/jobs" : `/panel/${section}`);
    expect(router.state.location.search).toBe(owned ? "?status=en_proceso" : "");
    if (owned) expect(router.state.historyAction).toBe("REPLACE");
    expect(fetcher).toHaveBeenCalledTimes(Number(owned));
  },
);

it("keeps the reader preview section out of the legacy panel", () => {
  const { fetcher } = open("/panel/register", sessionFor("reader"));
  expect(screen.getByRole("heading", { name: "Acceso restringido" })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});
