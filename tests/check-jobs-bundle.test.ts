// @vitest-environment node
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as viteBuild, normalizePath } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let build: string;
const entry = "server/index.js";
const client = "client/assets/index.js";

function put(path: string, contents = "export {};") {
  const file = join(build, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
  return file;
}

function scan(env: NodeJS.ProcessEnv = {}) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn("bash", ["scripts/check-jobs-bundle.sh"], { env: { ...process.env, BUILD_DIR: build, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", status => resolve({ status, stdout, stderr }));
  });
}

async function failsWith(message: string, env?: NodeJS.ProcessEnv) {
  const result = await scan(env);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain(`Jobs bundle check failed: ${message}`);
  return result.stderr;
}

beforeEach(() => {
  build = mkdtempSync(join(tmpdir(), "omega jobs bundle "));
  put(client);
  put(entry);
});
afterEach(() => rmSync(build, { recursive: true, force: true }));

describe("production jobs bundle checker", async () => {
  it("scans a clean build at a path with spaces and counts every file", async () => {
    put("client/assets/lazy/chunk.js", 'const a = ["OBR-004", "tecnico2Xdemo", "jobXfixtures"];');
    put("client/assets/lazy/chunk with spaces.js.map", "{}");
    put("server/.vite/manifest.json", "{}");
    const result = await scan();
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("Jobs bundle check passed (5 files scanned).\n");
    expect(result.stderr).toBe("");
  });

  it("detects the handler in minified client JS without fixtures, a store, or an SSR copy", async () => {
    const handler = normalizePath(fileURLToPath(new URL("../app/features/jobs/testing/job-mock.ts", import.meta.url)));
    const marker = "OMEGA_D3_MOCK_ONLY_V1";
    const replacement = "mutation-control";
    const handlerEntry = `
      import { createJobsMockFetch, createJobsMockHandler } from ${JSON.stringify(handler)};
      globalThis.fetch = createJobsMockFetch(createJobsMockHandler({
        store: {}, resolveActor: () => null, allowedOrigin: location.origin,
      }));
    `;
    put("app/index.html", '<script type="module" src="./entry.js"></script>');
    const bundle = async (source: string, mutateHandler = false) => {
      put("app/entry.js", source);
      await viteBuild({
        configFile: false,
        root: join(build, "app"),
        mode: "production",
        logLevel: "silent",
        publicDir: false,
        plugins: mutateHandler ? [{
          name: "remove-jobs-bundle-marker",
          enforce: "pre",
          transform(code, id) {
            if (id === handler) return code.replaceAll(marker, replacement);
          },
        }] : [],
        build: {
          outDir: join(build, "client"),
          emptyOutDir: true,
          minify: true,
          sourcemap: false,
          rolldownOptions: { output: { entryFileNames: "assets/index.js", comments: false } },
        },
      });
      return readFileSync(join(build, client), "utf8");
    };
    const passed = { status: 0, stdout: "Jobs bundle check passed (3 files scanned).\n", stderr: "" };

    const marked = await bundle(handlerEntry);
    expect(marked).toContain(marker);
    expect(marked).not.toMatch(/OBR-00[123]|tecnico2\.demo|job-mock|job-store|job\.fixtures|features\/jobs\/testing/);
    expect(await failsWith("Mock-only content found")).toBe(
      `${client}\nJobs bundle check failed: Mock-only content found in the bundle files listed above.\n`,
    );

    // Keep the same handler and its imports, changing only the sentinel in memory.
    const mutated = await bundle(handlerEntry, true);
    expect(mutated).toContain(replacement);
    expect(mutated).not.toContain(marker);
    expect(await scan()).toEqual(passed);

    await bundle('document.body.textContent = "clean client";');
    expect(await scan()).toEqual(passed);
  }, 15_000);

  describe.each([client, "client/assets/lazy/chunk.js", entry, "server/chunks/index.js.map", "client/.vite/manifest.json"])("%s", path => {
    it.each([
      "OMEGA_D3_MOCK_ONLY_V1", "OMEGA_D6_FILES_PREVIEW_ONLY_V1", "OMEGA_D6_EVIDENCE_PREVIEW_ONLY_V1",
      "OMEGA_D6_HISTORY_PREVIEW_ONLY_V1", "OMEGA_D6_SUBMIT_PREVIEW_ONLY_V1", "OBR-001", "OBR-002", "OBR-003", "tecnico2.demo",
      "job-mock", "job-store", "job.fixtures", "features/jobs/testing",
    ])("rejects content containing %s", async marker => {
      put(path, JSON.stringify({ marker }));
      expect(await failsWith("Mock-only content found")).toContain(path);
    });
  });

  it.each([
    "client/assets/lazy/job-mock-91.js", "server/chunks/job-store.js",
    "client/assets/job.fixtures.js.map", "server/features/jobs/testing/manifest.json",
  ])("rejects harmless content at forbidden path %s", async path => {
    put(path);
    expect(await failsWith("Mock module filename found")).toContain(path);
  });

  it("turns a passing build red when a sentinel is planted in a binary asset", async () => {
    const asset = "client/assets/lazy/asset.bin";
    put(asset, "\u0000clean");
    expect((await scan()).status).toBe(0);
    writeFileSync(join(build, asset), "\u0000OMEGA_D3_MOCK_ONLY_V1");
    expect(await failsWith("Mock-only content found")).toContain(asset);
  });

  it("rejects a symlinked source map whose target contains only the sentinel", async () => {
    const target = put("external/source.map", "OMEGA_D3_MOCK_ONLY_V1");
    expect((await scan()).status).toBe(0);
    const link = "client/assets/linked source.js.map";
    symlinkSync(target, join(build, link));
    await failsWith(`Symbolic link found: ${link}`);
  });

  it("rejects a broken symlink even when both bundles have valid entries", async () => {
    const link = "server/missing.js.map";
    symlinkSync("no-such-file", join(build, link));
    await failsWith(`Symbolic link found: ${link}`);
  });

  it("rejects a symlink in place of the server entry", async () => {
    const target = put("server/real.js");
    rmSync(join(build, entry));
    symlinkSync(target, join(build, entry));
    await failsWith(`Symbolic link found: ${entry}`);
  });

  it("fails closed when it cannot create the bundle inventory", async () => {
    await failsWith("Could not create bundle inventory.", { TMPDIR: join(build, "missing") });
  });

  it("ignores an inventoried asset that disappears before scanning", async () => {
    const find = put("bin/find", `#!/usr/bin/env bash
printf '%s\\0' client server client/disappeared.js ${client} ${entry}
`);
    chmodSync(find, 0o755);
    expect(await scan({ PATH: [dirname(find), process.env.PATH].join(delimiter) })).toEqual({
      status: 0, stdout: "Jobs bundle check passed (2 files scanned).\n", stderr: "",
    });
  });

  it("rejects a missing build directory", async () => {
    rmSync(build, { recursive: true });
    await failsWith("Cannot open build directory");
  });

  it("rejects a missing client directory", async () => {
    rmSync(join(build, "client"), { recursive: true });
    await failsWith("Missing client build directory");
  });

  it("rejects a client with no JavaScript", async () => {
    rmSync(join(build, client));
    put("client/assets/index.js.map", "{}");
    await failsWith("Client build has no non-empty .js files");
  });

  it("rejects a client with only empty JavaScript", async () => {
    put(client, "");
    await failsWith("Client build has no non-empty .js files");
  });

  it.each(["missing", "empty"])("rejects a %s server entry", async state => {
    if (state === "missing") rmSync(join(build, entry));
    else put(entry, "");
    await failsWith("Missing or empty server entry");
  });

  it.skipIf(process.getuid?.() === 0)("fails closed when grep cannot read a file", async () => {
    const file = put("server/unreadable.json", "{}");
    chmodSync(file, 0o000);
    try {
      expect(await failsWith("Could not scan bundle contents (grep error)")).toContain("Permission denied");
    } finally {
      chmodSync(file, 0o600);
    }
  });

  it.skipIf(process.getuid?.() === 0)("fails closed when find cannot traverse a directory", async () => {
    const directory = dirname(put("client/unreadable/index.js"));
    chmodSync(directory, 0o000);
    try {
      await failsWith("Could not traverse bundle directories");
    } finally {
      chmodSync(directory, 0o700);
    }
  });
});
