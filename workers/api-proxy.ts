export type WorkerSettings = {
  OMEGA_API_ORIGIN?: string;
  OMEGA_LOGIN_ENABLED?: string;
};

const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const forwardedHeaders = ["accept", "content-type", "cookie", "origin", "x-omega-request", "idempotency-key"];

function failure(code: string, status: number) {
  return Response.json({ code }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function proxyApi(request: Request, env: WorkerSettings, fetcher: typeof fetch = fetch) {
  if (env.OMEGA_LOGIN_ENABLED !== "true") return failure("NOT_FOUND", 404);
  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL(env.OMEGA_API_ORIGIN ?? "");
    if (upstreamUrl.protocol !== "https:" || upstreamUrl.username || upstreamUrl.password ||
        upstreamUrl.pathname !== "/" || upstreamUrl.search || upstreamUrl.hash) throw new Error("Invalid origin");
  } catch {
    return failure("SERVICE_UNAVAILABLE", 503);
  }
  const incoming = new URL(request.url);
  if (!incoming.pathname.startsWith("/api/")) return failure("NOT_FOUND", 404);
  if (!methods.has(request.method)) return failure("METHOD_NOT_ALLOWED", 405);
  upstreamUrl.pathname = incoming.pathname;
  upstreamUrl.search = incoming.search;
  const headers = new Headers();
  for (const name of forwardedHeaders) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const timeout = AbortSignal.timeout(60_000);
  const signal = AbortSignal.any([request.signal, timeout]);
  try {
    const upstream = await fetcher(upstreamUrl, {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
      redirect: "manual",
      signal,
    });
    // Never follow a redirect with session credentials or return a redirect to the browser.
    if (upstream.status >= 300 && upstream.status < 400) {
      await upstream.body?.cancel();
      return failure("UPSTREAM_UNAVAILABLE", 502);
    }
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set("Cache-Control", "no-store");
    responseHeaders.delete("CDN-Cache-Control");
    responseHeaders.delete("Cloudflare-CDN-Cache-Control");
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch {
    return failure(timeout.aborted ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE", timeout.aborted ? 504 : 502);
  }
}
