import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { Plugin } from "vite";
import { createJobsMockHandler, isJobsMockPath } from "../../app/features/jobs/testing/job-mock";
import { createV1Seed } from "../../app/features/jobs/testing/job.fixtures";
import { createJobMockStore } from "../../app/features/jobs/testing/job-store";
import { previewClients } from "./clients";
import { selectedAccount } from "./accounts";

const loopbackHosts = ["127.0.0.1", "localhost", "::1"];

export function browserOrigin(host: string | undefined, port: number | undefined) {
  if (port === undefined) return undefined;
  const suffix = port === 80 ? "" : `:${port}`;
  const authority = loopbackHosts.map(name => `${name === "::1" ? "[::1]" : name}${suffix}`)
    .find(name => name === host?.toLowerCase());
  if (authority) return `http://${authority}`;
}

export function toRequest(req: IncomingMessage, url: URL, signal: AbortSignal) {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
  }
  const init: RequestInit & { duplex?: "half" } = { method: req.method, headers, signal };
  if (req.method !== "GET" && req.method !== "HEAD") {
    // A rejected upload can cancel this adapter without destroying the HTTP socket.
    const stream = Readable.from(req.iterator({ destroyOnReturn: false }), { objectMode: false });
    init.body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;
    init.duplex = "half";
  }
  return new Request(url, init);
}

export async function writeResponse(res: ServerResponse, response: Response) {
  res.statusCode = response.status;
  for (const [name, value] of response.headers) {
    res.setHeader(name, name === "set-cookie" ? response.headers.getSetCookie() : value);
  }
  if (response.body) await pipeline(response.body as NodeReadableStream<Uint8Array>, res);
  else res.end();
}

export function jobsMockApi() {
  return {
    name: "omega-jobs-mock",
    apply: (_config, { command, isPreview }) => command === "serve" && !isPreview,
    configResolved(this: void, config) {
      if (process.env.OMEGA_JOBS_MOCK !== "1") throw new Error("Jobs preview requires OMEGA_JOBS_MOCK=1.");
      const { host } = config.server;
      if (typeof host !== "string" || !loopbackHosts.includes(host)) {
        throw new Error("Jobs preview requires a loopback host (127.0.0.1, localhost, or ::1).");
      }
    },
    configureServer(this: void, server) {
      const store = createJobMockStore(createV1Seed());
      server.middlewares.use(async (req, res, next) => {
        const origin = browserOrigin(req.headers.host, req.socket.localPort);
        if (!origin || !req.url?.startsWith("/")) return next();
        const url = new URL(origin + req.url);
        if (!isJobsMockPath(url.pathname) && url.pathname !== "/api/clients") return next();

        const controller = new AbortController();
        const abort = () => controller.abort();
        res.once("close", abort);
        try {
          const handler = createJobsMockHandler({
            store,
            allowedOrigin: origin,
            resolveActor(request) {
              const account = selectedAccount(request.headers.get("Cookie") ?? "");
              return account && { accountId: account.id, role: account.role };
            },
          });
          const request = toRequest(req, url, controller.signal);
          const account = selectedAccount(request.headers.get("Cookie") ?? "");
          const response = url.pathname === "/api/clients" ? previewClients(request, account?.isActive ? account.role : undefined)
            : await handler(request, { wireFraming: true });
          if (!res.destroyed) await writeResponse(res, response);
        } catch (error) {
          if (!res.destroyed) next(error);
        } finally {
          res.off("close", abort);
          req.resume();
        }
      });
    },
  } satisfies Plugin;
}
