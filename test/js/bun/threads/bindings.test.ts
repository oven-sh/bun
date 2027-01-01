import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { names } from "./bindings-fixture";

const fixture = join(import.meta.dir, "bindings-fixture.ts");
const addon = await Bun.file(join(import.meta.dir, "bindings-fixture.c")).text();

async function run(cmd: string[]) {
  using dir = tempDir("threads-bindings", { "addon.c": addon });
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    // Each process that calls cc() writes its headers to the temporary directory again.
    env: { ...bunEnv, STEPS: isDebug ? "30" : "300", BUN_TMPDIR: String(dir) },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function testEachCase(names: string[], command: () => string[]) {
  for (const name of names) {
    // Windows has no SIGUSR2 or FIFOs, and cc() cannot use Node-API there or under ASAN.
    const skip = (isWindows && /signal|FIFO/.test(name)) || ((isWindows || isASAN) && name.includes("Node-API"));
    // Only on Linux does the master side have the settings.
    test.concurrent.skipIf(skip || (!isLinux && name.endsWith(" pty")))(name, async () => {
      expect(await run([...command(), name])).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
    });
  }
}

describe("bun --useJSThreads", () => {
  testEachCase(names, () => [bunExe(), "--useJSThreads", fixture]);
});

test.concurrent("precise coverage has what threads ran", async () => {
  const source = `
    const session = new (require("node:inspector").Session)();
    session.connect();
    session.post("Profiler.enable");
    session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
    const threads = [0, 1, 2].map(thread => new Thread(() => {
      const run = i => require("node:vm").runInThisContext("a => a ? 1 : " + i, "covered-" + i);
      return Array.from({ length: 20 }, (_, i) => run(thread * 20 + i)).filter(fn => fn(1));
    }));
    const urls = new Set();
    const take = () => session.post("Profiler.takePreciseCoverage").result.forEach(it => urls.add(it.url));
    take();
    const functions = threads.flatMap(thread => thread.join());
    take();
    console.log([...urls].filter(url => url.includes("covered-")).length, functions.length);`;
  expect(await run([bunExe(), "--useJSThreads", "-e", source])).toEqual({ stdout: "60 60\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!isLinux)("new Blob() copies its parts once", async () => {
  const source = `
    const peak = () => parseInt(require("node:fs").readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) * 1024;
    const bytes = Buffer.alloc(1 << 27, 1), before = peak();
    const blob = new Blob([bytes, "x"]);
    console.log(Math.round((peak() - before) / blob.size));`;
  expect(await run([bunExe(), "--useJSThreads", "-e", source])).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
});

test.concurrent("a plugin of bun lint has no threads", async () => {
  using dir = tempDir("threads-lint", {
    ".oxlintrc.json": JSON.stringify({ jsPlugins: ["./plugin.js"], rules: { "plugin/rule": "error" } }),
    "plugin.js": `
      const create = context => ({ Program: node => context.report({ node, message: "Thread is " + typeof Thread }) });
      export default { meta: { name: "plugin" }, rules: { rule: { create } } };`,
    "a.js": "export const a = 1;",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "lint", "a.js"],
    cwd: String(dir),
    env: { ...bunEnv, BUN_JSC_useJSThreads: "1" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout + stderr).toContain("Thread is undefined");
  expect(exitCode).toBe(1);
});

// The process that reads it does have threads. Without them, this package loads each rule when it is first read.
test.concurrent.each(["0", "1"])("a configuration of bun lint reads the rules of a plugin, JIT %s", async jit => {
  const names = [..."abcdefghijkl"];
  using dir = tempDir("threads-lint-configuration", {
    "node_modules/eslint-plugin-promise": {
      "package.json": JSON.stringify({ name: "eslint-plugin-promise" }),
      "index.js": `exports.rules = { ${names.map(name => `${name}: require("./${name}.js")`)} };
        exports.cycle = require("./cycle.js");`,
      "cycle.js": `(require("./index.js").cycle ?? exports).end = "!";`,
      ...Object.fromEntries(names.map(name => [`${name}.js`, `exports.name = "${name}";`])),
    },
    "eslint.config.cjs": `
      require("node:fs").appendFileSync(__dirname + "/runs", "once");
      const { rules, cycle } = require("eslint-plugin-promise");
      const message = new Thread(() => Object.values(rules).map(rule => rule.name).join("") + cycle.end).join();
      module.exports = [{ rules: { "no-restricted-globals": ["error", { name: "event", message }] } }];`,
    "a.js": "event;",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "lint", "a.js"],
    cwd: String(dir),
    env: { ...bunEnv, BUN_JSC_useJSThreads: "1", BUN_JSC_useJSThreadsJIT: jit },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout + stderr).toContain("Unexpected use of 'event'. " + names.join("") + "!");
  // After some errors it is read again, with nothing deferred.
  expect(await Bun.file(join(String(dir), "runs")).text()).toBe("once");
  expect(exitCode).toBe(1);
});

// Not concurrent: the two threads have to run at the same moment.
describe("the debug IDs of a compiled program", () => {
  const source = `
      const names = ["_debugIds", "_sentryDebugIds"];
      const gate = { arrived: 0 };
      globalThis.warmUp = {};
      const add = key => [...Array(20).fill("warmUp"), ...names].forEach((name, round) => {
        for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < 2 * (round + 1); );
        globalThis[name][key] = "id";
      });
      const other = new Thread(() => add("other"));
      add("main");
      other.join();
      console.log(names.map(name => Object.keys(globalThis[name]).length).join());`;
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-debug-ids", { "main.js": source });
    executable = join(String(dir), isWindows ? "main.exe" : "main");
    const compile = [
      bunExe(),
      "compile",
      join(String(dir), "main.js"),
      "--sourcemap=external",
      "--outfile",
      executable,
    ];
    expect(await run(compile)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test("keep what two threads add at their first use", async () => {
    for (let i = 0; i < 3; i++) expect(await run([executable])).toEqual({ stdout: "3,3\n", stderr: "", exitCode: 0 });
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-bindings-compiled", {});
    executable = join(String(dir), isWindows ? "bindings.exe" : "bindings");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  // A compiled program cannot use cc().
  testEachCase(
    names.filter(name => !name.includes("Node-API")),
    () => [executable],
  );
});
