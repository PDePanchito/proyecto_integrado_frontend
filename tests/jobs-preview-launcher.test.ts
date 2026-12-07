// @vitest-environment node
import { fileURLToPath } from "node:url";
import { createServer, mergeConfig, resolveConfig, type ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import previewConfig from "../examples/jobs/vite.config";

vi.mock("vite", async importOriginal => ({
  ...await importOriginal<typeof import("vite")>(),
  createServer: vi.fn<typeof createServer>(),
}));

const create = vi.mocked(createServer);
const configFile = fileURLToPath(new URL("../examples/jobs/vite.config.ts", import.meta.url));
const listen = vi.fn<ViteDevServer["listen"]>();
const printUrls = vi.fn<ViteDevServer["printUrls"]>();
const exited = new Error("Launcher exited");
const originalArgv = process.argv;

function launch(...args: string[]) {
  process.argv = [process.execPath, "serve.ts", ...args];
  return import("../examples/jobs/serve");
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("OMEGA_JOBS_MOCK", undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation(() => { throw exited; });
  const server = { listen, printUrls } as unknown as ViteDevServer;
  listen.mockResolvedValue(server);
  create.mockImplementation(async () => {
    expect(process.env.OMEGA_JOBS_MOCK).toBe("1");
    return server;
  });
});

afterEach(() => {
  process.argv = originalArgv;
  vi.unstubAllEnvs();
});

describe("jobs preview launcher", () => {
  it("enables the mock before starting Vite with the jobs config and its defaults", async () => {
    await launch();
    expect(create).toHaveBeenCalledExactlyOnceWith({
      configFile, server: { host: undefined, port: undefined, strictPort: undefined },
    });
    expect(listen).toHaveBeenCalledOnce();
    expect(printUrls).toHaveBeenCalledOnce();
    expect(listen).toHaveBeenCalledBefore(printUrls);
    expect(process.exit).not.toHaveBeenCalled();
  });

  it("forwards the host and numeric port to Vite", async () => {
    await launch("--host", "::1", "--port=5174", "--strictPort");
    expect(create).toHaveBeenCalledExactlyOnceWith({
      configFile, server: { host: "::1", port: 5174, strictPort: true },
    });
  });

  it.each(["0.0.0.0", "::", "192.168.1.42"])("rejects %s in the real preview config before listening", async host => {
    create.mockImplementationOnce(async config => {
      const preview = previewConfig({ command: "serve", mode: "development" });
      await resolveConfig(mergeConfig(preview, { configFile: false, server: config?.server }), "serve");
      throw new Error("Expected preview config to reject the host");
    });
    await expect(launch("--host", host)).rejects.toBe(exited);
    expect(console.error).toHaveBeenCalledWith("Could not start the jobs preview.",
      expect.objectContaining({ message: expect.stringContaining("requires a loopback host") }));
    expect(process.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(listen).not.toHaveBeenCalled();
    expect(printUrls).not.toHaveBeenCalled();
  });

  it.each(["abc", "65536"])("rejects invalid port %s before calling Vite", async port => {
    await expect(launch("--port", port)).rejects.toBe(exited);
    expect(console.error).toHaveBeenCalledWith("Could not start the jobs preview.",
      expect.objectContaining({ message: "--port must be an integer from 0 to 65535." }));
    expect(process.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(create).not.toHaveBeenCalled();
  });

  it("reports a listen failure and exits nonzero without printing URLs", async () => {
    const failure = new Error("Address already in use");
    listen.mockRejectedValueOnce(failure);
    await expect(launch("--port", "5174")).rejects.toBe(exited);
    expect(console.error).toHaveBeenCalledWith("Could not start the jobs preview.", failure);
    expect(process.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(printUrls).not.toHaveBeenCalled();
  });
});
