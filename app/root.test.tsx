import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterContextProvider, RouterProvider, type ShouldRevalidateFunctionArgs } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { runtimeSettingsContext } from "./features/auth/session.server";
import App, { ErrorBoundary, Layout, loader, shouldRevalidate } from "./root";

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
  "/items", "/items/new", "/items/2", "/items/2/edit", "/search",
  "/jobs", "/jobs/2", "/jobs/2/edit", "/agenda", "/agenda/"];

it.each(protectedPaths)("returns an uncached 404 for %s with login disabled", path => {
  expect(() => load(path)).toThrow(expect.objectContaining({ status: 404, headers: new Headers({
    "Cache-Control": "private, no-store",
  }) }));
});

it.each(["/", "/panelx", "/clientsx", "/itemsx", "/searchx", "/jobsx", "/agendas"])("lets %s past the disabled guard", path => {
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

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("shows just one offline notice in the signed-in layout", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const session = {
    user: { id: 1, displayName: "Técnica de prueba", role: "technician" },
    idleExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(session)));
  open(enabled);
  const heading = await screen.findByRole("heading", { name: "Inicio de prueba" });
  online.mockReturnValue(false);
  act(() => window.dispatchEvent(new Event("offline")));
  expect(heading).not.toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Sin conexión a internet");
  expect(screen.queryByText("Sin conexión")).toBeNull();
});

it("shows a single recovery step when opening Omega offline", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  open(enabled);
  expect(await screen.findByText("Conéctate a internet para continuar.")).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Sin conexión a internet");
  expect(screen.queryByRole("status")).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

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

it.each([
  ["/jobs", "/jobs?q=Demo", undefined, true, false],
  ["/jobs/?status=en_proceso", "/jobs?status=finalizada", undefined, true, false],
  ["/jobs?status=finalizada", "/jobs/?status=en_proceso", undefined, true, false],
  ["/jobs/?status=en_proceso", "/jobs/?status=en_proceso", undefined, true, true],
  ["/jobs/", "/jobs/2/?q=Demo", undefined, true, true],
  ["/jobs?q=Demo", "/jobs?q=Demo", undefined, true, true],
  ["/items", "/items?q=ART", undefined, true, false],
  ["/items/?page=1", "/items?page=2", undefined, true, false],
  ["/items", "/items/101", undefined, true, true],
  ["/suppliers", "/suppliers?page=2", undefined, true, false],
  ["/suppliers/?page=2", "/suppliers", undefined, true, false],
  ["/suppliers", "/suppliers/21", undefined, true, true],
  ["/suppliers", "/suppliers?page=2", "POST", true, true],
  ["/jobs", "/jobs?q=Demo", "POST", true, true],
  ["/jobs", "/jobs/2", undefined, true, true],
  ["/", "/jobs?q=Demo", undefined, true, true],
  ["/agenda", "/agenda?status=finalizada", undefined, true, false],
  ["/agenda?status=finalizada#contenido", "/agenda", undefined, true, false],
  ["/agenda#contenido", "/agenda", undefined, true, false],
  ["/agenda?status=finalizada", "/agenda?status=finalizada", undefined, true, true],
  ["/agenda", "/agenda?status=finalizada", "POST", true, true],
  ["/agenda", "/jobs", undefined, true, true],
  ["/", "/agenda", undefined, true, true],
  ["/agenda", "/agenda?status=finalizada", undefined, false, false],
] as const)("preserves the root revalidation default outside client-side collection navigation (%s to %s, %s)",
  (current, next, formMethod, defaultShouldRevalidate, expected) => {
    const args: ShouldRevalidateFunctionArgs = {
      currentUrl: new URL(current, "https://omega.example"), nextUrl: new URL(next, "https://omega.example"),
      currentParams: {}, nextParams: {}, formMethod, defaultShouldRevalidate,
    };
    expect(shouldRevalidate(args)).toBe(expected);
  },
);
