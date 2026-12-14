import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());

it.each([
  { mode: "production", enabled: "false", preview: false },
  { mode: "development", enabled: "true", preview: false },
  { mode: "development", enabled: "false", preview: true },
])("registers jobs and agenda without altering preview availability in $mode (login=$enabled)", async ({ mode, enabled, preview }) => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", mode);
  vi.stubEnv("OMEGA_LOGIN_ENABLED", enabled);
  const { default: routes } = await import("./routes");
  expect(routes.filter(route => !route.index).map(route => route.path)).toEqual([
    "recuperar-contrasena", "clients/:clientId?/:action?", "suppliers/:supplierId?/:action?", "items/:itemId?/:action?", "search", "jobs/:jobId?/:action?", "agenda",
    "panel/:section",
    ...(preview ? ["vista-previa/:role/:section?"] : []),
  ]);
  expect(routes.filter(route => route.index)).toEqual([expect.objectContaining({ file: "routes/_index.tsx" })]);
});
