import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterContextProvider, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { runtimeSettingsContext } from "./features/auth/session.server";
import App, { ErrorBoundary, Layout, loader } from "./root";

vi.mock("../components/theme-switch", () => ({ ThemeSwitch: () => null }));

const disabled = { OMEGA_LOGIN_ENABLED: "false" };
const enabled = { OMEGA_LOGIN_ENABLED: "true", OMEGA_API_ORIGIN: "https://backend.example" };
const unavailable = { OMEGA_LOGIN_ENABLED: "true", NODE_ENV: "production" };

function contextFor(settings: typeof disabled) {
  const context = new RouterContextProvider();
  context.set(runtimeSettingsContext, settings);
  return context;
}

function load(path: string, settings = disabled) {
  const request = new Request(new URL(path, "https://omega.example"));
  return loader({ request, url: new URL(request.url), params: {}, context: contextFor(settings), pattern: "/" });
}

const protectedPaths = ["/panel", "/panel/day", "/clients", "/clients/2/edit",
  "/jobs", "/jobs/2", "/jobs/2/edit", "/agenda", "/agenda/"];

it.each(protectedPaths)("returns an uncached 404 for %s with login disabled", path => {
  expect(() => load(path)).toThrow(expect.objectContaining({ status: 404, headers: new Headers({
    "Cache-Control": "private, no-store",
  }) }));
});

it.each(["/", "/panelx", "/clientsx", "/jobsx", "/agendas"])("lets %s past the disabled guard", path => {
  expect(load(path).data).toBe("disabled");
});

it.each(protectedPaths)("lets %s past the guard with login enabled", path => {
  expect(load(path, enabled).data).toBe("enabled");
});

function open(settings: typeof disabled, routeLoader = loader) {
  const router = createMemoryRouter([{
    path: "/", Component: App, loader: routeLoader, ErrorBoundary, HydrateFallback: () => null,
    children: [{ index: true, element: <h1>Inicio de prueba</h1> }],
  }], { getContext: () => contextFor(settings) });
  render(<RouterProvider router={router} />);
}

afterEach(() => vi.unstubAllGlobals());

it("renders the public outlet when login is disabled", async () => {
  open(disabled);
  expect(await screen.findByRole("heading", { name: "Inicio de prueba" })).toBeVisible();
});

it("keeps the protected outlet behind the session check when login is enabled", async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  open(enabled);
  expect(await screen.findByText("Cargando…")).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Inicio de prueba" })).not.toBeInTheDocument();
});

it("renders the unavailable message when login is not configured", async () => {
  open(unavailable);
  expect(await screen.findByRole("heading", { name: /El acceso a Omega no está disponible/ })).toBeVisible();
});

it("does not present a server error as a 404", async () => {
  open(enabled, () => { throw new Response(null, { status: 500 }); });
  expect(await screen.findByRole("heading", { name: "No se pudo cargar la página" })).toBeVisible();
  expect(screen.getByText("Vuelve al inicio e intenta abrir la página otra vez.")).toBeVisible();
});

it("sets the document locale and theme in the SSR layout", () => {
  const document = Layout({ children: <p>Contenido de prueba</p> });
  expect(document.type).toBe("html");
  expect(document.props).toMatchObject({ lang: "es-CL", className: "omega-theme" });
});
