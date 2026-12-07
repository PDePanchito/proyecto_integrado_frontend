import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createServer } from "vite";

function parsePort(port: string | undefined) {
  if (port === undefined) return undefined;
  if (!/^\d+$/.test(port) || Number(port) > 65535) {
    throw new Error("--port must be an integer from 0 to 65535.");
  }
  return Number(port);
}

try {
  const { values: { host, port, strictPort } } = parseArgs({
    options: {
      host: { type: "string" },
      port: { type: "string" },
      strictPort: { type: "boolean" },
    },
  });
  process.env.OMEGA_JOBS_MOCK = "1";
  const server = await createServer({
    configFile: fileURLToPath(new URL("./vite.config.ts", import.meta.url)),
    // The preview plugin validates the resolved host before Vite starts listening.
    server: { host, port: parsePort(port), strictPort },
  });
  await server.listen();
  server.printUrls();
} catch (error) {
  console.error("Could not start the jobs preview.", error);
  process.exit(1);
}
