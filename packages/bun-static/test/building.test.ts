// What makes a build faster must not show in its result.

import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  const env = { ...bunEnv, BUN_STATIC_STATS: cmd.includes("-o") ? "1" : undefined };
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, stderr };
}
const build = (cwd: string, ...flags: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags);

const LARGE = `// a comment of the source\nconsole.log("${Buffer.alloc(2.1e6, "x")}".slice(process.argv.length).length);`;
/** It compiles the compiler by itself. */
const ALONE = ["env", "BUN_STATIC_DIST=none", bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs"];
const COMMAND = [...ALONE, "-o", "out/main"];

describe.concurrent.skipIf(!hasTier)("building", () => {
  test("the files of a compiled compiler do not become assets", async () => {
    using cwd = tempDir("bun-static-building", { "main.mjs": LARGE, "out/page.html": "" });
    expect((await run(cwd, ...COMMAND, "--asset", "out", "--no-function-source")).stderr).toContain(
      "compiled the compiler",
    );
    const bytes = readFileSync(`${cwd}/out/main`);
    expect(["a comment of the source", "BUN_STATIC_HOME"].filter(text => bytes.includes(text))).toEqual([]);
    expect(await run(cwd, "out/main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test("there is no compiled compiler if the temporary directory is an asset", async () => {
    using cwd = tempDir("bun-static-building", { "main.mjs": LARGE, "public/temporary/page.html": "" });
    await run(cwd, "env", `TMPDIR=${cwd}/public/temporary`, ...COMMAND, "--asset", "public");
    expect(readFileSync(`${cwd}/out/main`).includes("BUN_STATIC_HOME")).toBe(false);
  });

  test("a killed command leaves no compiled compiler behind", async () => {
    using cwd = tempDir("bun-static-building", { "main.mjs": LARGE });
    const env = { ...bunEnv, BUN_STATIC_STATS: "1", TMPDIR: `${cwd}/temporary` };
    mkdirSync(env.TMPDIR);
    const left = () => readdirSync(env.TMPDIR).filter(name => name.startsWith("bun-static-"));
    await using proc = Bun.spawn(COMMAND, { cwd: String(cwd), env, stderr: "pipe", detached: true });
    for await (const bytes of proc.stderr)
      if (Buffer.from(bytes).includes("top-level")) {
        expect(left()).toHaveLength(1);
        process.kill(-proc.pid, "SIGKILL");
      }
    expect(await proc.exited).not.toBe(0);
    while (left().length) await Bun.sleep(10);
  });

  test("a promise job of an attempt that was given up", async () => {
    using cwd = tempDir("bun-static-building", {
      "main.mjs": `
        const twice = new Function("x", "return 2 * x");
        async function start(count = process.argv.length) { console.log(twice(count)); }
        start.constructor("f", "await 0; f()")(() => [].map(() => 0));
        start().catch(error => [].map(() => error));`,
    });
    await build(cwd);
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test.each([
    "async function main(argv = process.argv.slice(2)) { step(); } main().catch(() => process.exit(1));",
    "const main = async ({ env = process.env } = {}, ...rest) => step(); main();",
    "async function open({ path }) {} open().catch(step);",
    "async function* items() {} items().return().then(step);",
    "async function* items() {} items().throw(1).catch(step);",
    "{ const stack = new AsyncDisposableStack(); stack.defer(step); stack.defer(step); stack.disposeAsync(); }",
    'eval("(async () => { await 0; step(); })()");',
    '(0, eval)("async f => f(await 0)")(step);',
    'Function("return async f => { await 0; f(process.argv); }")()(step);',
    '(async () => {}).constructor("return process.argv")().then(step);',
  ])("a promise job is left to run time: %s", async code => {
    using cwd = tempDir("bun-static-building", {
      "main.mjs": `let count = 0; function step() { count++; }\n${code}\nsetImmediate(() => console.log(count));`,
    });
    const { stdout } = await build(cwd, "--without", "parts");
    if (!code.includes('"')) expect(stdout).not.toContain("dynamic");
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test.each([
    'String(eval("async (a, { b }) => a + b"))',
    'String(Function("return async () => anonymous"))',
    "String(AsyncDisposableStack.prototype.disposeAsync)",
    'Function("return typeof anonymous + typeof (async () => {})")()',
    '(() => { try { (0, eval)("async ({ a }) => { let a; }"); } catch (error) { return error.name; } })()',
    '(() => { try { (0, eval)("null").a; } catch ({ message }) { return message; } })()',
  ])("what stops at a promise job does not show: %s", async code => {
    using cwd = tempDir("bun-static-building", { "main.mjs": `const seen = ${code};\nconsole.log(seen);` });
    const { stdout } = await build(cwd);
    if (code.includes("eval")) expect(stdout).not.toContain("dynamic");
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test("async functions that are only looked at, or are postponed, do not stop the snapshot", async () => {
    using cwd = tempDir("bun-static-building", {
      "main.mjs": `import { ready } from "./ready.mjs"; console.log(await ready, facts.join());`,
      "ready.mjs": `
        async function load(env = process.env) { return typeof env; }
        export const ready = load().catch(() => "failed");
        const all = [async (a, { b }, [c] = [], d) => {}, async (...rest) => {}, (0, eval)("async ({ a }, b = 1) => await a")];
        globalThis.facts = all.map(f => f.length);`,
    });
    expect((await build(cwd)).stdout).not.toContain("dynamic");
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test("a setter that makes much data is left to run time", async () => {
    using cwd = tempDir("bun-static-building", {
      "main.mjs": `
        const store = { set room(n) { this.bytes = new Uint8Array(n); } };
        store.room = 1e8;
        console.log(store.bytes.length, store.bytes[process.argv.length]);`,
    });
    expect((await build(cwd)).stderr).toContain("ran 1 statements, 2 are left");
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test.each([[[]], [["--without", "closed"]]])("no promise job runs between inference and emission %j", async flags => {
    using cwd = tempDir("bun-static-building", {
      "main.mjs": `
        import { type } from "node:os";
        const names = ["first", "second"];
        // The snapshot does not see this job coming.
        (async () => {}).constructor("f", "await 0; f()")(() => { names[0] = "late"; names.push("later"); });
        console.log(type(), names[process.argv.length - 2], names.length);`,
    });
    expect((await build(cwd, ...flags)).stderr).toMatch(/starts on the engine[^]*inferred ownership/);
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test("an object of the build with very many keys", async () => {
    using cwd = tempDir("bun-static-building", {
      "main.mjs": `
        const table = {};
        for (let n = 0; n < 100_000; n++) table["key" + n] = n;
        table["key" + process.argv.length] = 7;
        let sum = 0;
        for (const key in table) sum += table[key];
        console.log(sum);`,
      "count.js": `
        const { includes } = Array.prototype;
        let searches = 0;
        Array.prototype.includes = function (...args) {
          if (this.length >= 100_000 && ++searches > 1000) (console.error("a search for each key"), process.exit(1));
          return includes.apply(this, args);
        };`,
    });
    const { stdout, stderr } = await run(cwd, bunExe(), "--preload", "./count.js", ...COMMAND.slice(3, -1), "main");
    expect(stderr).toContain("ran 2 statements");
    expect(stdout).not.toContain("dynamic");
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  test("a string of almost 2^31 characters does not fail the build", async () => {
    using cwd = tempDir("bun-static-building", {
      "main.mjs": `
        let text = "";
        for (let n = 0; n < 30; n++) text += text + "ab";
        console.log(text[process.argv.length]);`,
    });
    expect((await build(cwd)).stdout).toContain("this much data");
  });

  test("a statement that makes much data in no time is left to run time", async () => {
    using cwd = tempDir("bun-static-building", {
      "main.mjs": `
        const maker = { get bytes() { return new Uint8Array(1e8); } };
        var bytes = maker.bytes;
        console.log(bytes.length, bytes[process.argv.length]);`,
    });
    expect((await build(cwd)).stderr).toContain("ran 1 statements, 2 are left");
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  });

  describe.each(["parts", "parts,closed"])("sparse arrays --without %s", without => {
    test("take no step for a hole", async () => {
      using cwd = tempDir("bun-static-building", {
        "main.mjs": `
        const [small, large, fractions, texts, points, empty] = [[7], [], [], [], [], Array(999)];
        ((small[6e6] = 1), (large[900] = 2 ** 40), (fractions[900] = 0.5), (texts[900] = "a"), (points[900] = { x: 1, y: 2.5 }));
        texts[1] = undefined;
        for (const n of [0, 1, 899, 900, 901, 6e6 - 1, 6e6, process.argv.length])
          console.log(small[n], large[n], fractions[n], texts[n], n in texts, points[n]?.y, n in empty, empty.length);`,
      });
      const { stderr } = await build(cwd, "--without", without);
      expect(+/ in (\d+) steps/.exec(stderr)![1]).toBeLessThan(6e6);
      expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
    });

    test("are left to run time if no image has room for them", async () => {
      using cwd = tempDir("bun-static-building", {
        "main.mjs": `
        function Row(n) { (this.cells = [])[5e4 + n] = { n }; }
        Row.prototype.last = function () { return this.cells.at(-1).n; };
        var readers = new Map();
        for (let n = 0; n < 1000; n++) { const row = new Row(n); readers.set(n, () => row); }
        console.log(readers.get(process.argv.length)().last(), process.memoryUsage.rss() < ${isASAN ? 1e12 : 150e6});`,
      });
      const { stdout, stderr } = await build(cwd, "--without", without);
      expect(stderr).toContain("ran 3 statements, 2 are left");
      expect(stdout.includes("dynamic")).toBe(without !== "parts");
      expect((await run(cwd, "./main")).stdout).toBe("2 true\n");
    });
  });

  test.each([[[]], [["--keep", "kept"]]])(
    "an attempt that fails after it has started on the engine %j",
    async flags => {
      using cwd = tempDir("bun-static-building", {
        "main.mjs": `
        import { EOL, type } from "node:os";
        class Wide { constructor(x) { ${Array.from({ length: 1100 }, (_, n) => `this.f${n} = x + ${n};`).join("")} } }
        const all = process.argv.map((_, n) => new Wide(n + 0.5));
        let sum = 0;
        for (const o of all) { ${Array.from({ length: 1100 }, (_, n) => `sum += o.f${n}++;`).join("")} }
        console.log(sum, type(), EOL);`,
      });
      expect((await build(cwd, ...flags)).stderr).toMatch(/starts on the engine[^]*starts on the engine/);
      expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
      expect(readdirSync(String(cwd)).sort()).toEqual([...flags.slice(1), "main", "main.mjs"]);
    },
  );

  test.each([[[]], [["--sealed", "--no-function-source"]]])(
    "a compiled compiler gets all that the bundler has found %j",
    async flags => {
      const files = {
        "main.mjs": `
        import { fork } from "node:child_process";
        import { once } from "node:events";
        import { readFileSync } from "node:fs";
        import { fileURLToPath } from "node:url";
        import { Worker } from "node:worker_threads";
        import data from "reader";
        import asset from "./asset.txt" with { type: "file" };
        import plain from "./plain.cjs";
        import { where as typed } from "./typed.ts";
        function where() { return new Error("é€").stack; }
        for (const stack of [where(), typed(), plain.stack]) console.error(stack.split("\\n", 2).join());
        console.error(String(where));
        console.log(where.name, typed.name, plain.text.length);
        console.log(readFileSync(asset, "utf8"), data);
        console.log((await once(new Worker(new URL("./worker.mjs", import.meta.url)), "message"))[0]);
        await once(fork(fileURLToPath(new URL("./child.mjs", import.meta.url))), "exit");`,
        "typed.ts": `
        import { createRequire } from "node:module";
        type Stack = string;

        const load = createRequire(import.meta.url);
        export function where(): Stack { return new Error(load("node:path").sep).stack!; }`,
        "plain.cjs": `module.exports = { stack: new Error("top").stack, text: "${Buffer.alloc(2.1e6, "x")}" };`,
        "worker.mjs": `import { parentPort } from "node:worker_threads"; parentPort.postMessage("a worker");`,
        "child.mjs": `console.log("a child");`,
        "asset.txt": "an asset",
        "node_modules/reader/package.json": "{}",
        "node_modules/reader/index.js": `module.exports = require("fs").readFileSync(require("path").join(__dirname, "data.txt"), "utf8");`,
        "node_modules/reader/data.txt": "some data",
      };
      using cwd = tempDir("bun-static-building", files);
      const [report, expected] = [
        await run(cwd, ...ALONE, "-o", "main", ...flags, "--without", "bootstrap"),
        await run(cwd, "./main"),
      ];
      const before = readdirSync(String(cwd)).sort();
      expect(report.stderr).not.toContain("compiled the compiler");
      expect(expected.stdout).toBe((await run(cwd, bunExe(), "main.mjs")).stdout);
      expect(await run(cwd, ...ALONE, "-o", "main", ...flags)).toEqual({
        ...report,
        stderr: expect.stringContaining("compiled the compiler"),
      });
      expect(await run(cwd, "./main")).toEqual(expected);
      expect(readdirSync(String(cwd)).sort()).toEqual(before);
    },
  );
});

describe.skipIf(!hasTier || isASAN)("the cost of a build", () => {
  const each = (length: number, text: (n: number) => string, by = "\n") =>
    Array.from({ length }, (_, n) => text(n)).join(by);
  /** Of all its processes, so the load of the machine matters little. */
  const usageOf = (cwd: string, ...flags: string[]) => usageWith([], cwd, ...flags);
  async function usageWith(prefix: string[], cwd: string, ...flags: string[]) {
    const cmd = [...prefix, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags];
    await using proc = Bun.spawn({ cmd, cwd: String(cwd), env: bunEnv, stdout: "ignore", stderr: "ignore" });
    expect(await proc.exited).toBe(0);
    return proc.resourceUsage()!;
  }

  test("does not grow with the lazy variables that depend on the process", async () => {
    const times: number[] = [];
    for (const value of ["[1, 2].length", "process.argv.length"]) {
      using cwd = tempDir("bun-static-building", {
        "main.mjs": `import("./a.mjs").then(({ all }) => console.log(all.reduce((sum, f) => sum + f().count, 0)));`,
        "a.mjs": `const count = ${value}; ${each(8000, n => `const v${n} = { count };`)}
          export const all = [${each(8000, n => `() => v${n}`, ",")}];`,
      });
      const flags = ["--sealed", "--without", "linker"];
      await build(cwd, ...flags, "--record", `${cwd}/profile`);
      await run(cwd, "./main");
      times.push(Number((await usageOf(cwd, ...flags, "--profile", "profile")).cpuTime.total));
      expect((await run(cwd, "./main")).stdout).toBe("16000\n");
    }
    expect(times[1]).toBeLessThan(2 * times[0]);
  });

  test("does not grow with what short functions lead to", async () => {
    const [count, sizes] = [12007, [] as number[]];
    // The ratio grows with the number of processors: 1.4 with four, and 1.9 with sixteen.
    const first = +/Cpus_allowed_list:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))![1];
    const onFour = ["taskset", "-c", `${first}-${first + 3}`];
    for (const reach of [4, count]) {
      const calls = (n: number) => each(8, k => `f${(8 * n + k) % reach}(o, n - 1) * o.x${k}`, " + ");
      using cwd = tempDir("bun-static-building", {
        "main.mjs": `${each(count, n => `function f${n}(o, n) { return n && ${calls(n)}; }`)}
          for (const f of [${each(count, n => "f" + n, ",")}]) f({}, process.argv.length);`,
      });
      sizes.push((await usageWith(onFour, cwd, "--without", "inference")).maxRSS);
    }
    expect(sizes[1]).toBeLessThan(2 * sizes[0]);
  });
});
