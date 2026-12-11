import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { setTimeout } from "node:timers/promises";

const origin = "http://127.0.0.1:4174";
let server;
let output = "";
before(async () => {
  server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1",
    "--port", "4174", "--strictPort"], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", chunk => { output = (output + chunk).slice(-10_000); });
  server.stderr.on("data", chunk => { output = (output + chunk).slice(-10_000); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error("Worker preview exited: " + output);
    try {
      const response = await fetch(origin);
      if (response.status === 200) return;
    } catch { /* Preview has not bound its port yet. */ }
    await setTimeout(200);
  }
  throw new Error("Worker preview did not become ready: " + output);
});
after(async () => {
  if (server?.pid && server.exitCode === null) {
    const exited = once(server, "exit");
    process.kill(-server.pid, "SIGTERM");
    await exited;
  }
});

const sessionCheckPaths = ["/jobs", "/jobs?status=en_proceso", "/jobs/2", "/agenda", "/jobs/new", "/jobs/2/edit", "/jobs/2/team", "/jobs/2/sheets"];
for (const path of ["/", "/clients", "/clients/123", "/suppliers", "/suppliers/123", "/panel/inicio", ...sessionCheckPaths]) {
  test("renders direct navigation to " + path + " without exposing server configuration", async () => {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const html = await response.text();
    assert.match(html, /lang="es-CL"/);
    if (sessionCheckPaths.includes(path)) {
      assert.match(html, /Cargando…/);
      assert.doesNotMatch(html, /Filtros de obras|Cargando obras…|OBR-00[123]/);
    }
    assert.doesNotMatch(html, /fyag-omega-backend|OMEGA_API_ORIGIN|SESSION_SIGNING_KEY/);
  });
}
test("returns an uncached HTML 404 for invalid job URLs", async () => {
  for (const path of ["/jobs/0", "/jobs/007", "/jobs/2147483648", "/jobs/99999999999999999999",
    "/jobs/007/edit", "/jobs/new/edit", "/jobs/007/team", "/jobs/new/team", "/jobs/2/otra"]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const html = await response.text();
    if (/^\/jobs\/\d+$/.test(path)) {
      assert.match(html, /Cargando…/);
      assert.doesNotMatch(html, /Cargando la obra|OBR-00[123]/);
    } else {
      assert.match(html, /Página no encontrada/);
    }
    assert.doesNotMatch(html, /fyag-omega-backend|OMEGA_API_ORIGIN|SESSION_SIGNING_KEY/);
  }
});
test("does not publish prototype routes in the production build", async () => {
  assert.equal((await fetch(origin + "/vista-previa/finance")).status, 404);
});
test("serves hashed assets with immutable caching and keeps service-worker updates fresh", async () => {
  const html = await (await fetch(origin)).text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?]+)/g)].map(match => match[1]);
  assert.ok(assets.length > 0);
  for (const path of new Set(assets)) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  }
  for (const path of ["/sw.js", "/manifest.webmanifest"]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-cache");
  }
});
