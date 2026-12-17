import { file, spawn } from "bun";
import { afterAll, beforeAll, expect, it } from "bun:test";
import { exists, writeFile } from "fs/promises";
import { autoInstallTempDir, bunExe, bunEnv as env, readdirSorted } from "harness";
import { join } from "path";
import { TestRegistry } from "registry";

const registry = new TestRegistry({ recordRequests: true });
beforeAll(() => registry.start());
afterAll(() => registry.stop());
const cached = (run_dir: string, name: string) => readdirSorted(join(run_dir, ".cache", name));
const folderOf = (version: string) =>
  expect.stringMatching(`^${RegExp.escape(version)}@@localhost__[0-9a-f]{16}@@@1_[0-9a-f]{32}$`);
const requestsFor = (name: string) => registry.requests.filter(({ path }) => path.includes(name)).length;

it.concurrent("should download dependency to run local file", async () => {
  using dir = autoInstallTempDir("bun-run-dir", {});
  const run_dir = String(dir);
  await writeFile(
    join(run_dir, "test.js"),
    `
const { name, version } = require("no-deps@1.0.1");

console.log(name, version);
  `,
  );
  const {
    stdout: stdout1,
    stderr: stderr1,
    exited: exited1,
  } = spawn({
    cmd: [bunExe(), "run", "test.js"],
    cwd: run_dir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env: {
      ...env,
      BUN_CONFIG_REGISTRY: registry.url,
      BUN_INSTALL_CACHE_DIR: join(run_dir, ".cache"),
    },
  });
  const err1 = await new Response(stderr1).text();
  expect(err1).toBe("");
  expect(await readdirSorted(run_dir)).toEqual([".cache", "test.js"]);
  expect(await readdirSorted(join(run_dir, ".cache"))).toContain("no-deps");
  const folders = await cached(run_dir, "no-deps");
  expect(folders).toEqual([folderOf("1.0.1")]);
  expect(await exists(join(run_dir, ".cache", "no-deps", folders[0], "package.json"))).toBeTrue();
  const out1 = await new Response(stdout1).text();
  expect(out1.split(/\r?\n/)).toEqual(["no-deps 1.0.1", ""]);
  expect(await exited1).toBe(0);
  const requests = requestsFor("no-deps");
  expect(requests).toBeGreaterThan(0);
  // Perform `bun test.js` with cached dependencies
  const {
    stdout: stdout2,
    stderr: stderr2,
    exited: exited2,
  } = spawn({
    cmd: [bunExe(), "test.js"],
    cwd: run_dir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env: {
      ...env,
      BUN_CONFIG_REGISTRY: registry.url,
      BUN_INSTALL_CACHE_DIR: join(run_dir, ".cache"),
    },
  });
  const err2 = await new Response(stderr2).text();
  expect(err2).toBe("");
  expect(await readdirSorted(run_dir)).toEqual([".cache", "test.js"]);
  expect(await readdirSorted(join(run_dir, ".cache"))).toContain("no-deps");
  expect(await cached(run_dir, "no-deps")).toEqual(folders);
  const out2 = await new Response(stdout2).text();
  expect(out2.split(/\r?\n/)).toEqual(["no-deps 1.0.1", ""]);
  expect(requestsFor("no-deps")).toBe(requests);
  expect(await exited2).toBe(0);
});

it.concurrent("should download dependencies to run local file", async () => {
  using dir = autoInstallTempDir("bun-run-dir", {});
  const run_dir = String(dir);
  const tree = [
    "dragon-test-1-e 1.0.0",
    " dragon-test-1-b 2.0.0",
    " dragon-test-1-c 1.0.0",
    "  dragon-test-1-b 1.0.0",
    "   dragon-test-1-a 1.0.0",
    "",
  ];
  await writeFile(
    join(run_dir, "test.js"),
    `
import e from "dragon-test-1-e@1.0.0";

// Two versions of one package, and three levels.
(function print({ name, version, dependencies = {} }, indent) {
  console.log(indent + name, version);
  for (const dependency of Object.values(dependencies)) print(dependency, indent + " ");
})(e, "");
  `,
  );
  const {
    stdout: stdout1,
    stderr: stderr1,
    exited: exited1,
  } = spawn({
    cmd: [bunExe(), "test.js"],
    cwd: run_dir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env: {
      ...env,
      BUN_CONFIG_REGISTRY: registry.url,
      BUN_INSTALL_CACHE_DIR: join(run_dir, ".cache"),
    },
  });
  const err1 = await new Response(stderr1).text();
  expect(err1).toBe("");
  expect(await readdirSorted(run_dir)).toEqual([".cache", "test.js"]);
  expect(await readdirSorted(join(run_dir, ".cache"))).toContain("dragon-test-1-e");
  const folders = await cached(run_dir, "dragon-test-1-e");
  expect(folders).toEqual([folderOf("1.0.0")]);
  expect(await exists(join(run_dir, ".cache", "dragon-test-1-e", folders[0], "package.json"))).toBeTrue();
  expect(await file(join(run_dir, ".cache", "dragon-test-1-e", folders[0], "index.js")).text()).toContain(
    "module.exports = ",
  );
  const out1 = await new Response(stdout1).text();
  expect(out1.split(/\r?\n/)).toEqual(tree);
  expect(await exited1).toBe(0);
  const requests = requestsFor("dragon-test-1-");
  expect(requests).toBeGreaterThan(0);
  // Perform `bun run test.js` with cached dependencies
  const {
    stdout: stdout2,
    stderr: stderr2,
    exited: exited2,
  } = spawn({
    cmd: [bunExe(), "run", "test.js"],
    cwd: run_dir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env: {
      ...env,
      BUN_CONFIG_REGISTRY: registry.url,
      BUN_INSTALL_CACHE_DIR: join(run_dir, ".cache"),
    },
  });
  const err2 = await new Response(stderr2).text();
  expect(err2).toBe("");
  expect(await readdirSorted(run_dir)).toEqual([".cache", "test.js"]);
  expect(await readdirSorted(join(run_dir, ".cache"))).toContain("dragon-test-1-e");
  expect(await cached(run_dir, "dragon-test-1-e")).toEqual(folders);
  expect(await exists(join(run_dir, ".cache", "dragon-test-1-e", folders[0], "package.json"))).toBeTrue();
  expect(await file(join(run_dir, ".cache", "dragon-test-1-e", folders[0], "index.js")).text()).toContain(
    "module.exports = ",
  );
  const out2 = await new Response(stdout2).text();
  expect(out2.split(/\r?\n/)).toEqual(tree);
  expect(requestsFor("dragon-test-1-")).toBe(requests);
  expect(await exited2).toBe(0);
});

it.concurrent("should not crash when downloading a non-existent module, issue#4240", async () => {
  using registry = Bun.serve({ port: 0, fetch: () => new Response("{}", { status: 404 }) });
  using dir = autoInstallTempDir("bun-run-dir", {});
  const run_dir = String(dir);
  await writeFile(
    join(run_dir, "test.js"),
    `
import { prueba } from "pruebadfasdfasdkafasdyuif.js";
  `,
  );
  const { exited: exited } = spawn({
    cmd: [bunExe(), "test.js"],
    cwd: run_dir,
    stdin: null,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...env,
      BUN_CONFIG_REGISTRY: registry.url.href,
      BUN_INSTALL_CACHE_DIR: join(run_dir, ".cache"),
    },
  });
  // The exit code will not be 1 if it panics.
  expect(await exited).toBe(1);
});
