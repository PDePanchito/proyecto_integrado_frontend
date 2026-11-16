// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const origin = "https://omega.example";

type NavigationRequest = { url: string; method: string; mode: string };
type FetchEvent = { request: NavigationRequest; respondWith: (response: Promise<Response>) => void };

function intercept(request: NavigationRequest, network: typeof fetch) {
  let onFetch: ((event: FetchEvent) => void) | undefined;
  runInNewContext(source, {
    URL, Response, fetch: network,
    self: {
      location: { origin },
      addEventListener(name: string, handler: (event: FetchEvent) => void) {
        if (name === "fetch") onFetch = handler;
      },
    },
  });
  let result: Promise<Response> | undefined;
  if (!onFetch) throw new Error("Worker did not register its fetch handler");
  onFetch({ request, respondWith: response => { result = response; } });
  return result;
}

const navigation = { url: origin + "/", method: "GET", mode: "navigate" };

it.each([200, 401, 404, 503])("preserves real HTTP responses (%i)", async status => {
  const response = new Response("Server response", { status });
  const network = vi.fn().mockResolvedValue(response);
  expect(await intercept(navigation, network)).toBe(response);
  expect(network).toHaveBeenCalledWith(navigation, { cache: "no-store" });
});

it("returns a Spanish recovery page when a document cannot reach the server", async () => {
  const network = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
  const response = await intercept(navigation, network);
  expect(response?.status).toBe(503);
  expect(response?.headers.get("Cache-Control")).toBe("no-store");
  expect(await response?.text()).toContain("Volver a intentar");
});

it.each([
  { ...navigation, method: "POST" },
  { ...navigation, mode: "cors" },
  { ...navigation, url: origin + "/api" },
  { ...navigation, url: origin + "/api/warehouses" },
  { ...navigation, url: "https://elsewhere.example/" },
])("leaves $method $url ($mode) to the browser", request => {
  const network = vi.fn();
  expect(intercept(request, network)).toBeUndefined();
  expect(network).not.toHaveBeenCalled();
});
