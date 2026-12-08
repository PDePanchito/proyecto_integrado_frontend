// @vitest-environment node
import type { ConfigEnv, ResolvedConfig } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jobsMockApi } from "../examples/jobs/mock-api-plugin";
import previewConfig from "../examples/jobs/vite.config";

afterEach(() => vi.unstubAllEnvs());

describe("jobs Vite preview configuration", () => {
  const serve = { command: "serve", mode: "development", isPreview: false } satisfies ConfigEnv;

  it("fixes the default bind address and only enables the mock in dev serving", () => {
    const config = previewConfig(serve);
    expect(config.server?.host).toBe("127.0.0.1");
    expect(config.plugins).toContainEqual(expect.objectContaining({ name: "omega-jobs-mock" }));
    const api = jobsMockApi();
    expect(api.apply(config, serve)).toBe(true);
    expect(api.apply(config, { ...serve, command: "build" })).toBe(false);
    expect(api.apply(config, { ...serve, isPreview: true })).toBe(false);
    expect(() => previewConfig({ ...serve, command: "build" })).toThrow("only supports Vite development serving");
    expect(() => previewConfig({ ...serve, isPreview: true })).toThrow("only supports Vite development serving");
  });

  function resolveHost(host: string | boolean | undefined) {
    jobsMockApi().configResolved({ server: { host } } as ResolvedConfig);
  }

  it.each([undefined, "0", "true"])("requires the flag to be exactly 1, not %s", value => {
    vi.stubEnv("OMEGA_JOBS_MOCK", value);
    expect(() => resolveHost("127.0.0.1")).toThrow("requires OMEGA_JOBS_MOCK=1");
  });

  it.each(["0.0.0.0", "192.168.1.42", "::", true, undefined])("rejects resolved host %s", host => {
    vi.stubEnv("OMEGA_JOBS_MOCK", "1");
    expect(() => resolveHost(host)).toThrow("requires a loopback host");
  });

  it.each(["127.0.0.1", "localhost", "::1"])("accepts resolved host %s", host => {
    vi.stubEnv("OMEGA_JOBS_MOCK", "1");
    expect(() => resolveHost(host)).not.toThrow();
  });
});
