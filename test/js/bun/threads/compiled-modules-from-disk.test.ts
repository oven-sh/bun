import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";
import { commandsIn, envWithoutFalseLeak, helpers } from "./compiled-modules";

const dir = tempDir("threads-compiled-modules-from-disk", {});
const { run, compileWithPackagesOnDisk } = commandsIn(() => dir);

afterAll(() => dir[Symbol.dispose]());

test.concurrent(
  "a thread loads code from disk",
  async () => {
    const inner = `${isWindows ? "B:/~BUN" : "/$bunfs"}/root/inner.mjs`;
    using own = tempDir("threads-compiled-disk", {
      "main.mjs": `
        import "./inner.mjs";
        const value = load => load().then(it => it.value ?? null, error => error.message);
        const onThread = load => new Thread(() => value(load)).asyncJoin();
        const provide = contents => Bun.plugin({ setup: build => void build.module("package/virtual", () => ({ loader: "js", contents })) });
        const evict = async () => {
          for (const path in require.cache) if (path.endsWith("counts.cjs")) delete require.cache[path];
          await new Promise(setImmediate);
          Bun.gc(true);
          return { loader: "js", contents: "export {};" };
        };
        globalThis.order = [];
        console.log(JSON.stringify({
          getter: [await onThread(() => import("./getter.mjs")), globalThis.didRun],
          statement: await onThread(() => import("package/imports.mjs")),
          order: await onThread(() => import("./order.mjs")),
          builtins: await onThread(() => import("./builtins.mjs")),
          preloaded: (await onThread(() => import("package/plain.mjs")), await onThread(() => import("./cycle.mjs")), globalThis.didFinish),
          partOfFailedLoad: [
            await value(() => import("./loaded.mjs")),
            await onThread(async () => require("./whole.mjs")),
            await value(() => import("./whole.mjs")),
            await value(async () => require("./part.mjs")),
          ],
          failed: (provide("import 'package/missing.mjs'; export const value = 1;"), await onThread(() => import("./retried.mjs"))),
          retried: (provide("export const value = 2;"), await value(() => import("./retried.mjs"))),
          evicted: (Bun.plugin({ setup: build => void build.module("package/evicts", evict) }), await onThread(() => import("./evicted.mjs"))),
        }));`,
      "inner.mjs": `export const value = Date.now(); globalThis.inner = import.meta.path;`,
      "getter.mjs": `export { value } from "package/getter.cjs";`,
      "node_modules/package/getter.cjs": `globalThis.didRun = true; Object.defineProperty(exports, "value", { enumerable: true, get: require.bind(null, inner) });`,
      "node_modules/package/imports.mjs": `export { value } from "${inner}";`,
      "order.mjs": `import "./middle.mjs"; import "./near.cjs"; import "package/between.cjs"; import "./last.cjs"; export const value = order;`,
      "middle.mjs": `import "./deep.cjs";`,
      "deep.cjs": `exports.place = order.push("deep");`,
      "near.cjs": `exports.place = order.push("near");`,
      "node_modules/package/between.cjs": `exports.place = order.push("between");`,
      "last.cjs": `exports.place = order.push("last");`,
      "builtins.mjs": `
        import { hostname } from "node:os";
        import "package/patches.cjs";
        import { existsSync } from "node:fs";
        export const value = [hostname.name, existsSync.name];`,
      "node_modules/package/patches.cjs": `require("node:os").hostname = require("node:fs").existsSync = function patched() {};`,
      "cycle.mjs": `import "./back.cjs"; import "package/plain.mjs";`,
      "back.cjs": `require("./cycle.mjs"); globalThis.didFinish = true;`,
      "node_modules/package/plain.mjs": `export const value = 1;`,
      "loaded.mjs": `export { value } from "package/plain.mjs";`,
      "whole.mjs": `import "./part.mjs"; import "./throws.cjs";`,
      "part.mjs": `import "./throws.cjs"; import "./loaded.mjs"; export const value = Date.now();`,
      "throws.cjs": `exports.value = 1; if (!globalThis.never) throw new Error("thrown");`,
      "evicted.mjs": `export { value } from "package/counts.cjs"; import "package/evicts";`,
      "node_modules/package/counts.cjs": `exports.value = globalThis.count = (globalThis.count ?? 0) + 1;`,
      "retried.mjs": `export { value } from "package/virtual";`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.mjs"), outfile))) return;
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      getter: [null, true],
      statement: expect.stringContaining("code that is loaded from disk can't import files that were compiled"),
      order: ["deep", "near", "between", "last"],
      builtins: ["hostname", "patched"],
      preloaded: true,
      partOfFailedLoad: [1, "thrown", "thrown", "thrown"],
      failed: expect.stringContaining("Cannot find package 'package'"),
      retried: 2,
      evicted: 1,
    });
    expect(exitCode).toBe(0);
  },
  120_000,
);

test.concurrent.each([
  ["main.cjs", "file"],
  ["main.cjs", "sibling"],
  ["main.mjs", "file"],
])(
  "%s gets a module after a file that it imports and that a thread waits for, on the main thread: the %s can require it",
  async (entry, requirer) => {
    const untaken = `if (globalThis.never) require("./root.mjs");`;
    const importer = `${requirer === "sibling" ? `import "./sibling.cjs";` : ""} import * as file from "./file.cjs"; export const seen = file.late;`;
    const print = `console.log([seen, Thread.current === main, thread.join()].join());`;
    using own = tempDir("threads-compiled-inside", {
      "helpers.cjs": helpers,
      "main.cjs": `const { main, thread } = require("./start.cjs"); const { seen } = require("./root.mjs"); ${print}`,
      "main.mjs": `import { main, thread } from "./start.cjs"; import { seen } from "./root.mjs"; ${print}`,
      "start.cjs": `
        const { signal, until } = require("./helpers.cjs");
        exports.main = Thread.current;
        exports.thread = new Thread(() => {
          until("runs");
          // There is one carrier, so this runs when require() has blocked.
          new Thread(() => signal("waits"));
          return require("./other.mjs").seen;
        });`,
      "root.mjs": `import "package/lib.mjs"; ${importer}`,
      "other.mjs": importer,
      "sibling.cjs": untaken,
      "file.cjs": `
        const { signal, until } = require("./helpers.cjs");
        signal("runs"); until("waits");
        require("package/lib.mjs");
        ${requirer === "file" ? untaken : ""}
        exports.late = 2;`,
      "node_modules/package/lib.mjs": `export const value = 1;`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), entry), outfile))) return;
    const env = { ...envWithoutFalseLeak, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env, stderr: "pipe" });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["2,true,2\n", "", 0]);
  },
  120_000,
);

test.concurrent(
  "threads import what throws in a cycle, is a polyfill, is missing, or is loaded by a plugin for two at once",
  async () => {
    using own = tempDir("threads-compiled-outcomes", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { outcome, runs, signal, until } from "./helpers.cjs";
        const how = process.argv[2];
        const main = Thread.current;
        const settled = promise => promise.then(module => module.value, error => error.name);
        function onLoad() {
          signal("calls");
          until("calls", 2);
          if (Thread.current === main) until("waits");
          // There is one carrier, so this runs when the load has ended or blocked.
          else new Thread(() => signal("waits"));
          if (how === "syntax") return { contents: "export const value;", loader: "js" };
          return new Promise(setImmediate).then(() => {
            if (how === "reject") throw new RangeError();
            return { contents: "export const value = 1;", loader: "js" };
          });
        }
        setImmediate(async () => {
          if (how === "throw") {
            const load = () => settled(import("./app.mjs"));
            return console.log([await new Thread(load).asyncJoin(), await new Thread(load).asyncJoin(), await load()].join());
          }
          if (how === "missing") return console.log(new Thread(() => outcome(() => require("./above.mjs"))).join(), ...Object.keys(runs));
          if (how === "parent") {
            const first = await new Thread(() => settled(import("./top.mjs"))).asyncJoin();
            const load = () => settled(import("./app.mjs"));
            return console.log([first, await new Thread(load).asyncJoin(), await load()].join());
          }
          if (how === "evicted" || how === "retried") {
            const load = () => new Thread(() => settled(import("./hoists.mjs"))).asyncJoin();
            await load();
            if (how === "retried") await load();
            for (const path in require.cache) if (path.endsWith("index.mjs")) delete require.cache[path];
            Bun.plugin({ setup: build => void build.onLoad({ filter: /index.mjs$/ }, () => ({ contents: "export const value = 2;", loader: "js" })) });
            return console.log(String(await load()));
          }
          if (how === "unlinked") {
            const first = await new Thread(() => settled(import("./hoists.mjs"))).asyncJoin();
            return console.log([first, await settled(import("./cycle.mjs"))].join());
          }
          if (how === "order") return console.log(new Thread(() => require("./polyfilled.mjs").seen).join());
          Bun.plugin({ name: "plugin", setup: build => void build.onLoad({ filter: /hooked.mjs$/ }, onLoad) });
          const thread = new Thread(() => settled(import("./root.mjs")));
          until("calls");
          const loads = [settled(import("package/hooked.mjs")), thread.asyncJoin()];
          if (how === "fulfill") loads.push(settled(import("./plain.mjs")));
          console.log((await Promise.all(loads)).join());
        });`,
      "root.mjs": `import "./back.cjs"; export { value } from "package/hooked.mjs";`,
      "back.cjs": `if (globalThis.never) require("./root.mjs");`,
      "plain.mjs": `export { value } from "package/hooked.mjs";`,
      "app.mjs": `export { value } from "package/index.mjs"; import "./helper.cjs";`,
      "helper.cjs": `require("package/index.mjs");`,
      "above.mjs": `import "./before.cjs"; import "./broken.mjs"; import "./after.cjs";`,
      "broken.mjs": `import "./missing.mjs";`,
      "before.cjs": `require("./helpers.cjs").ran("before");`,
      "after.cjs": `require("./helpers.cjs").ran("after");`,
      "top.mjs": `export { value } from "./app.mjs";`,
      "hoists.mjs": `
        export { value } from "package/index.mjs"; import { EOL } from "node:os"; import * as other from "package/hooked.mjs";
        export function read() { return EOL.length + other.value; }`,
      "cycle.mjs": `import "./calls.mjs"; import { read } from "./hoists.mjs"; export function get() { return read(); }`,
      "calls.mjs": `import { get } from "./cycle.mjs"; console.log(get());`,
      "polyfilled.mjs": `import "package/polyfill.mjs"; export { seen } from "./user.cjs";`,
      "user.cjs": `exports.seen = globalThis.polyfill;`,
      "node_modules/package/polyfill.mjs": `import "./polyfill.cjs";`,
      "node_modules/package/polyfill.cjs": `globalThis.polyfill = exports.name = "polyfill";`,
      "node_modules/package/hooked.mjs": `export const value = 0;`,
      "node_modules/package/index.mjs": `import "./throws.cjs"; export const value = 1;`,
      "node_modules/package/throws.cjs": `require("./index.mjs"); throw new RangeError();`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.mjs"), outfile))) return;
    const env = { ...envWithoutFalseLeak, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    async function output(how: string) {
      await using proc = Bun.spawn({ cmd: [outfile, how], cwd: String(own), env, stderr: "pipe" });
      return [how, await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])];
    }
    const expected = {
      throw: ["RangeError,RangeError,RangeError\n", "", 0],
      parent: ["RangeError,RangeError,RangeError\n", "", 0],
      evicted: ["2\n", "", 0],
      retried: ["RangeError\n", "", 0],
      unlinked: ["RangeError,RangeError\n", "", 0],
      order: ["polyfill\n", "", 0],
      // As on the main thread, the files of a level run before the next level is resolved.
      missing: ["ResolveMessage before after\n", "", 0],
      reject: ["RangeError,RangeError\n", "", 0],
      syntax: ["BuildMessage,BuildMessage\n", "", 0],
      fulfill: ["1,1,1\n", "", 0],
    };
    expect(Object.fromEntries(await Promise.all(Object.keys(expected).map(output)))).toEqual(expected);
  },
  120_000,
);

test.concurrent(
  "a thread requires a module while another resolves its packages",
  async () => {
    using own = tempDir("threads-compiled-resolving", {
      "main.mjs": `
        let calls = 0;
        const load = () => require("./root.mjs").value;
        const onResolve = () => void (calls++ || console.log(new Thread(load).join()));
        Bun.plugin({ setup: build => void build.onResolve({ filter: /^package/ }, onResolve) });
        console.log(await new Thread(async () => (await import("./root.mjs")).value).asyncJoin());`,
      "root.mjs": `import "./back.cjs"; export { value } from "package/value.mjs";`,
      "back.cjs": `if (globalThis.never) require("./root.mjs");`,
      "node_modules/package/value.mjs": `export const value = 1;`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.mjs"), outfile))) return;
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["1\n1\n", "", 0]);
  },
  120_000,
);

// Reading the getter for "./root.mjs" comes between two of the packages that it requests.
test.concurrent.each(["while the list is made", "while the list is walked"])(
  "a thread loads a module whose requests another thread lists: %s",
  async when => {
    const isWalked = when === "while the list is walked";
    const exportsOf = (first: number) =>
      Array.from({ length: 20 }, (_, i) => `export * from "package/${first + i}.mjs";`).join("\n");
    using own = tempDir("threads-compiled-listing", {
      "helpers.cjs": helpers,
      "main.cjs": `
        const { signal, until } = require("./helpers.cjs");
        const load = fn => { const { v0, v39, seen } = fn(); return [v0, v39, typeof seen].join(); };
        let listed = 0, walked = 0;
        Bun.plugin({ setup(build) {
          build.onLoad({ filter: /package.3\\.mjs$/ }, () => {
            if (${isWalked} && !walked++) { signal("walks"); until("listed"); }
            return { contents: "export const v3 = 3;", loader: "js" };
          });
          build.onLoad({ filter: /package.39\\.mjs$/ }, () => (signal("listed"), { contents: "export const v39 = 39;", loader: "js" }));
        } });
        const thread = new Thread(() => {
          until("lists");
          try { return load(() => require("./other.mjs")); } finally { signal("walks"); }
        });
        Object.defineProperty(exports, "late", { enumerable: true, get() {
          if (!listed++) { signal("lists"); until("walks"); }
          return 1;
        } });
        console.log(load(() => require("./root.mjs")));
        console.log(thread.join());`,
      "other.mjs": `export * from "./root.mjs";`,
      "root.mjs": `
        ${exportsOf(0)}
        import * as file from "./main.cjs";
        export const seen = () => file.late;
        ${exportsOf(20)}`,
      ...Object.fromEntries(
        Array.from({ length: 40 }, (_, i) => [`node_modules/package/${i}.mjs`, `export const v${i} = ${i};`]),
      ),
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.cjs"), outfile))) return;
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual([
      "0,39,function\n0,39,function\n",
      "",
      0,
    ]);
  },
  120_000,
);

test.concurrent(
  "threads import a compiled module with many packages from disk at once",
  async () => {
    const indexes = Array.from({ length: 100 }, (_, i) => i);
    using own = tempDir("threads-compiled-requests", {
      ...Object.fromEntries(indexes.map(i => [`node_modules/package/${i}.mjs`, `export const v${i} = ${i};`])),
      "lib.mjs": indexes.map(i => `export * from "package/${i}.mjs";`).join("\n"),
      "main.mjs": `
        const arrived = new Int32Array(1), together = Number(process.argv[2]);
        async function load() {
          Atomics.add(arrived, 0, 1);
          while (Atomics.load(arrived, 0) < together);
          return Object.keys(await import("./lib.mjs")).length;
        }
        console.log((await Promise.all(Array.from({ length: 8 }, () => new Thread(load).asyncJoin()))).join());`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    const flags = ["--external", "package/*", "--outfile", outfile];
    expect(await run(bunExe(), "compile", join(String(own), "main.mjs"), ...flags)).toMatchObject({ exitCode: 0 });
    for (let i = 0; i < 10; i++) {
      await using proc = Bun.spawn({
        cmd: [outfile, i % 2 ? "8" : "0"],
        cwd: String(own),
        env: envWithoutFalseLeak,
        stderr: "pipe",
      });
      const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(result).toEqual([Array(8).fill(100) + "\n", "", 0]);
    }
  },
  120_000,
);

test.concurrent(
  "threads wait for the rest of a cycle of compiled modules and code from disk",
  async () => {
    using own = tempDir("threads-mixed-cycle", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { inParallel, letOthersBlock, signal, until } from "./helpers.cjs";
        globalThis.inRoot = () => (signal("root"), until("all", 4), letOthersBlock());
        new Thread(() => require("package/root.mjs"));
        until("root");
        const loads = [() => require("./member.mjs"), () => import("./member.mjs"), () => require("./other.mjs"), () => import("./other.mjs")];
        console.log((await Promise.all(inParallel(async i => (await loads[i]()).get()))).join());`,
      "member.mjs": `import { value } from "package/root.mjs"; export const get = () => value;`,
      "other.mjs": `import * as member from "./member.mjs"; const copy = member.get(); export const get = () => copy;`,
      "node_modules/package/root.mjs": `import "../../member.mjs"; inRoot(); export var value = 1;`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))
      expect(await run(outfile)).toEqual({ stdout: "1,1,1,1", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "a thread and a compiled CommonJS file share a dependency that makes the loader catch up",
  async () => {
    using own = tempDir("threads-loader-catches-up", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { letOthersBlock, signal, until } from "./helpers.cjs";
        import { AsyncLocalStorage } from "node:async_hooks";
        const storage = (globalThis.storage = new AsyncLocalStorage());
        const ways = { tick: () => process.nextTick, context: () => storage.enterWith("leaked"), import: () => import("./other.mjs") };
        let thread;
        globalThis.start = () => ((thread ??= new Thread(() => require("package/first.cjs"))), until("first"));
        globalThis.inFirst = () => (signal("first"), letOthersBlock());
        globalThis.inShared = () => (letOthersBlock(), letOthersBlock(), ways[process.argv[3]]());
        if (process.argv[2] === "before") start();
        const { first, second, bystander } = await import("./root.mjs");
        console.log(first.value, second.value, bystander.store, first === thread.join());`,
      "root.mjs": `
        export { default as first } from "package/first.cjs";
        export { default as bystander } from "package/bystander.cjs";
        export { default as second } from "./second.cjs";`,
      "other.mjs": `import "package/other.mjs";`,
      "second.cjs": `start(); exports.value = require("package/shared.cjs").value + 1;`,
      "node_modules/package/other.mjs": `export {};`,
      "node_modules/package/bystander.cjs": `exports.store = storage.getStore() ?? "none";`,
      "node_modules/package/first.cjs": `inFirst(); module.exports = { value: require("./shared.cjs").value };`,
      "node_modules/package/shared.cjs": `inShared(); exports.value = 1;`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (!(await compileWithPackagesOnDisk(main, outfile))) return;
    async function output(...args: string[]) {
      await using proc = Bun.spawn({
        cmd: [outfile, ...args],
        cwd: String(own),
        env: envWithoutFalseLeak,
        stderr: "pipe",
      });
      return await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    }
    const outputs = ["before", "inside"].flatMap(start => [output(start, "tick"), output(start, "context")]);
    // "inside" with "import" gives unfinished exports: a limit in docs/runtime/threads.mdx.
    outputs.push(output("before", "import"));
    expect(await Promise.all(outputs)).toEqual(outputs.map(() => ["1 2 none true\n", "", 0]));
  },
  120_000,
);

test.concurrent(
  "code that runs during a link waits for a module whose thread is waiting to link",
  async () => {
    using own = tempDir("threads-code-in-link", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { letOthersBlock, signal, until } from "./helpers.cjs";
        const [how, first] = process.argv.slice(2);
        const loads = [() => require("package/outer.cjs").value];
        if (how.endsWith("chain")) loads.push(() => require("package/outermost.cjs").value);
        // There is one carrier, so the new thread runs when this one has blocked.
        const passTurnOnceBlocked = () => new Thread(() => signal("turn"));
        globalThis.beforeLink = first === "thread" ? passTurnOnceBlocked : () => (signal("turn"), until("asks"), letOthersBlock());
        globalThis.passTurnOnceBlocked = passTurnOnceBlocked;
        globalThis.inLink = () => {
          signal("turn");
          until("turn", loads.length + 1);
          signal("asks");
          console.log(loads.at(-1)());
        };
        globalThis.compilesBetween = () => import("./between.mjs");

        // The file runs in a link if it is imported behind another import, before the first thread starts.
        if (how.startsWith("getter")) require("package/getter.cjs"), import("package/reader.mjs");
        else if (how === "below disk" || how.startsWith("overlap")) import("./requirer.mjs"), import("./file.cjs");
        else import("./earlier.mjs"), import("./file.cjs");
        loads.forEach((load, index) => new Thread(() => (until("turn", index + 1), console.log(load()))));`,
      "earlier.mjs": `export {};`,
      "requirer.mjs": `require("package/importer.mjs"); export {};`,
      "between.mjs": `import "./file.cjs";`,
      "file.cjs": `exports.value = inLink();`,
      "node_modules/package/importer.mjs": `import "../../between.mjs";`,
      "node_modules/package/reader.mjs": `import { ReadStream as value } from "node:fs"; export default value;`,
      // The first import leaves the module's own getters to be called just before a link, by each thread that needs the value.
      "node_modules/package/getter.cjs": `
        require("./lists-exports.mjs");
        Object.defineProperty(require("node:fs"), "ReadStream", { get: () => Thread.current.id || inLink() });`,
      "node_modules/package/lists-exports.mjs": `import "node:fs";`,
      "node_modules/package/outermost.cjs": `passTurnOnceBlocked(); exports.value = require("./outer.cjs").value;`,
      "node_modules/package/outer.cjs": `
        beforeLink();
        const how = process.argv[2];
        exports.value = require(how.startsWith("overlap") ? "./above-importer.mjs" : how.startsWith("getter of both") ? "./above-reader.mjs" : "./lib.mjs").value;`,
      "node_modules/package/above-importer.mjs": `import "./importer.mjs"; export var value = 1;`,
      "node_modules/package/above-reader.mjs": `import "./reader.mjs"; export var value = 1;`,
      "node_modules/package/lib.mjs": `export var value = 1;`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    const oneCarrier = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    const env = { ...envWithoutFalseLeak, ...oneCarrier, BUN_JSC_jsThreadTimeSlice: "1000000000" };
    async function expectOutputs(command: string[], outputs: Record<string, string>, firsts = ["thread", "main"]) {
      for (const [how, stdout] of Object.entries(outputs)) {
        for (const first of firsts) {
          await using proc = Bun.spawn({ cmd: [...command, how, first], cwd: String(own), env, stderr: "pipe" });
          const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          expect([how, first, ...result]).toEqual([how, first, stdout, "", 0]);
        }
      }
    }
    const ofGetters = { "getter": "1\n1\n", "getter of both": "1\n1\n", "getter of both in a chain": "1\n1\n1\n" };
    const ofFiles = { "file": "1\n1\n", "below disk": "1\n1\n", "chain": "1\n1\n1\n" };
    // With an overlap the cycle is real: the thread needs the file that is running. The second to wait gives way.
    const ofOverlaps = { "overlap": "undefined\n1\n", "overlap in a chain": "undefined\n1\n1\n" };
    await expectOutputs([bunExe(), "--useJSThreads", main], ofGetters);
    if (!(await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))) return;
    await expectOutputs([outfile], { ...ofFiles, ...ofGetters });
    await expectOutputs([outfile], ofOverlaps, ["thread"]);
    // Nothing shows that the main thread waits, so it can still be the second.
    const either = (rest: string) => expect.stringMatching(new RegExp(`^(1|undefined)\n${rest}$`));
    await expectOutputs([outfile], { "overlap": either("1\n"), "overlap in a chain": either("1\n1\n") }, ["main"]);
  },
  120_000,
);

test.concurrent(
  "require() of a module that is being loaded, above a compiled one that a thread has loaded",
  async () => {
    const chain = (name: string, length: number, statement: string) =>
      Array.from({ length }, (_, i) => [
        `node_modules/package/${name}${i}.mjs`,
        `${statement} "./${name}${i + 1}.mjs";`,
      ]);
    using own = tempDir("threads-compiled-disk", {
      "main.cjs": `
        globalThis.onThread = fn => new Thread(fn).join();
        if (globalThis.never) import("./member.mjs");
        setImmediate(() => require("package/entry.cjs"));`,
      "member.mjs": `import { value } from "package/deep0.mjs"; export const member = value + 1;`,
      "node_modules/package/entry.cjs": `require("./outer.mjs"); console.log("done");`,
      "node_modules/package/outer.mjs": `import "./starts.cjs"; import "./late0.mjs";`,
      "node_modules/package/starts.cjs": `exports.loading = import("./b.mjs");`,
      ...Object.fromEntries([...chain("late", 4, "import"), ...chain("deep", 12, "export { value } from")]),
      "node_modules/package/late4.mjs": `import "./asks.cjs";`,
      "node_modules/package/deep12.mjs": `export const value = 1;`,
      "node_modules/package/asks.cjs": `onThread(() => require("./defers.mjs")); console.log("b", require("./b.mjs").b);`,
      "node_modules/package/defers.mjs": `import defer * as ns from "../../member.mjs"; export const get = () => ns.member;`,
      "node_modules/package/b.mjs": `import { member } from "../../member.mjs"; export const b = member + 1;`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.cjs"), outfile, "--compile-in-place"))) return;
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "b 3\ndone\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "a link throws if its root or an import is half linked by a thread that waits for it",
  async () => {
    using own = tempDir("threads-half-linked", {
      "main.mjs": `
        const loads = { root: () => require("package/importer.mjs"), import: () => require("package/above.mjs") };
        const load = () => { try { return loads[process.argv[2]]().value; } catch (error) { return error.message; } };
        globalThis.loadOnThread = () => console.log(new Thread(load).join());
        globalThis.compilesBetween = () => import("./between.mjs");
        // As above, this makes the file run in the link of importer.mjs.
        Promise.all([import("./requirer.mjs"), import("./file.cjs")]).then(loadOnThread);`,
      "requirer.mjs": `require("package/top.mjs"); export {};`,
      "between.mjs": `import "./file.cjs";`,
      "file.cjs": `exports.value = loadOnThread();`,
      "node_modules/package/top.mjs": `import "./importer.mjs";`,
      "node_modules/package/importer.mjs": `import "../../between.mjs"; export var value = 1;`,
      "node_modules/package/above.mjs": `export { value } from "./importer.mjs";`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (!(await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))) return;
    for (const which of ["root", "import"]) {
      await using proc = Bun.spawn({
        cmd: [outfile, which],
        cwd: String(own),
        env: envWithoutFalseLeak,
        stderr: "pipe",
      });
      const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect([which, ...result]).toEqual([
        which,
        "Cannot load a module that another thread is still linking\n1\n",
        "",
        0,
      ]);
    }
  },
  120_000,
);

test.concurrent.each(["an import", "its root"])(
  "the main thread's link does not find %s half linked by a thread whose CommonJS file waits for it",
  async which => {
    using own = tempDir("threads-two-half-links", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { signal, until } from "./helpers.cjs";
        const attempt = load => { try { return load().value; } catch (error) { return error.message; } };
        globalThis.compilesBetween = () => [import("./between1.mjs"), import("./between2.mjs")];
        let thread, ofRoot;
        globalThis.inFirstLink = () => {
          thread = new Thread(() => require("package/above.mjs").value);
          until("second file");
          if (${which === "its root"}) ofRoot = attempt(() => require("package/second.mjs"));
        };
        globalThis.inSecondFile = () => (signal("second file"), until("done"));
        globalThis.inRequirer = () => {
          const ofBoth = attempt(() => require("package/both.mjs"));
          signal("done");
          console.log(${which === "its root" ? "ofRoot" : "ofBoth"}, thread.join());
        };
        import("./requirer.mjs"), import("./file1.cjs"), import("./file2.cjs");`,
      "requirer.mjs": `inRequirer(); export {};`,
      "between1.mjs": `import "./file1.cjs";`,
      "between2.mjs": `import "./file2.cjs";`,
      "file1.cjs": `exports.value = inFirstLink();`,
      "file2.cjs": `exports.value = inSecondFile();`,
      "node_modules/package/above.mjs": `export { value } from "./second.mjs";`,
      "node_modules/package/both.mjs": `import "./first.mjs"; export { value } from "./second.mjs";`,
      "node_modules/package/first.mjs": `import "../../between1.mjs";`,
      "node_modules/package/second.mjs": `import "../../between2.mjs"; export var value = 1;`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (!(await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))) return;
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
    const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(result).toEqual(["1 1\n", "", 0]);
  },
  120_000,
);

const overlapsOfGetters: [name: string, code: string, expected: string][] = [
  [
    "two loads end in the order in which they began",
    `let thread;
     getter("ReadStream", () => ((thread = new Thread(() => load("writes"))), until("second"), 1));
     getter("WriteStream", () => (signal("second"), until("first ended"), 2));
     // This looks at every load that is under way.
     getter("FileReadStream", call => (call ? 3 : load("readsFileToo")));
     const first = load("reads");
     signal("first ended");
     return [first, thread.join(), load("readsFile")];`,
    "1 2 3",
  ],
  ...["aboveReads", "readsToo"].map((other): [string, string, string] => [
    `the first value to arrive is kept when a thread loads ${other}`,
    `getter("ReadStream", call => (call ? 2 : (signal("runs"), until("loaded"), 1)));
     const thread = new Thread(() => (until("runs"), [load("${other}"), signal("loaded")][0]));
     return [load("reads"), thread.join(), namespace.ReadStream];`,
    "2 2 2",
  ]),
  ...[`load("reads")`, `outcome(() => namespace.ReadStream)`].map((read): [string, string, string] => [
    `calls on two other threads are no recursion for ${read}`,
    `getter("ReadStream", call => (call < 2 && (signal("runs"), until("read")), 1));
     const threads = [0, 1].map(() => new Thread(() => namespace.ReadStream));
     until("runs", 2);
     const third = new Thread(() => ${read}).join();
     signal("read");
     return [third, ...threads.map(thread => thread.join())];`,
    "1 1 1",
  ]),
  [
    "a getter throws while a later one runs",
    `getter("WriteStream", () => (signal("second"), until("read"), 2));
     getter("ReadStream", call => {
       if (call) return call === 1 ? namespace.ReadStream : 1;
       signal("first"), until("second");
       throw new RangeError();
     });
     const thread = new Thread(() => (until("first"), namespace.WriteStream));
     const reads = [0, 1].map(() => outcome(() => namespace.ReadStream));
     signal("read");
     return [...reads, thread.join()];`,
    "RangeError 1 2",
  ],
  [
    "two threads import a module that was linked inside a getter that threw",
    `let inner;
     getter("ReadStream", call => {
       if (!call) inner = load("aboveLateToo");
       throw new RangeError();
     });
     const first = new Thread(() => load("aboveLate")).join();
     getter("ReadStream", call => (call || (signal("runs"), until("loaded")), 1));
     const thread = new Thread(() => (until("runs"), [load("callsLateToo"), signal("loaded")][0]));
     // A compiled importer is not linked without the value: it calls the getter again.
     const isInnerRight = mode === "compiled" ? inner === "RangeError" : typeof inner === "function";
     return [first, isInnerRight, load("callsLate"), thread.join()];`,
    "RangeError true 1 1",
  ],
  [
    "many calls begin and end at once",
    `const names = ["ReadStream", "WriteStream", "FileReadStream", "FileWriteStream"];
     for (const name of names) getter(name, () => { throw { name }; });
     return inParallel(index => {
       until("all", 4);
       let wrong = 0;
       for (let i = 0; i < ${isDebug || isASAN ? 500 : 20_000}; i++) wrong += outcome(() => namespace[names[index]]) !== names[index];
       return wrong;
     });`,
    "0 0 0 0",
  ],
];

for (const mode of ["from source", "compiled", "from disk"]) {
  describe.skipIf(mode === "from disk" && isHardened)(
    `threads call a built-in module's getters at once, ${mode}:`,
    () => {
      const imports = (name: string, value = name) =>
        `import { ${name} } from "node:fs"; export const value = ${value};`;
      const modules = Object.entries({
        namespace: `import * as fs from "node:fs"; export const value = fs;`,
        reads: imports("ReadStream"),
        readsToo: imports("ReadStream"),
        aboveReads: `export { value } from "./reads.mjs";`,
        writes: imports("WriteStream"),
        readsFile: imports("FileReadStream"),
        readsFileToo: imports("FileReadStream"),
        late: imports("ReadStream", "() => ReadStream"),
        aboveLate: `export { value } from "./late.mjs";`,
        aboveLateToo: `export { value } from "./late.mjs";`,
        callsLate: `import { value as read } from "./late.mjs"; export const value = read();`,
        callsLateToo: `import { value as read } from "./late.mjs"; export const value = read();`,
      });
      const [folder, prefix] = mode === "from disk" ? ["node_modules/package/", "package/"] : ["", "./"];
      let own: ReturnType<typeof tempDir>, command: string[];

      beforeAll(async () => {
        own = tempDir("threads-getters-of-exports", {
          ...Object.fromEntries(modules.map(([name, text]) => [`${folder}${name}.mjs`, text])),
          "helpers.cjs": helpers,
          "main.cjs": `
            const { inParallel, outcome, signal, until } = require("./helpers.cjs");
            const mode = "${mode}";
            const loads = { ${modules.map(([name]) => `${name}: () => require("${prefix}${name}.mjs")`)} };
            const load = name => outcome(() => loads[name]().value);
            // The first import calls the getters that the program has defined by then.
            const namespace = load("namespace");
            function getter(name, get) {
              const calls = [0];
              Object.defineProperty(require("node:fs"), name, { get: () => get(Atomics.add(calls, 0, 1)) });
            }
            console.log([${overlapsOfGetters.map(([, code]) => `() => { ${code} }`)}][process.argv[2]]().join(" "));`,
        });
        const [main, outfile] = ["main.cjs", isWindows ? "program.exe" : "program"].map(name =>
          join(String(own), name),
        );
        command = mode === "from source" ? [bunExe(), "--useJSThreads", main] : [outfile];
        if (mode === "from disk") await compileWithPackagesOnDisk(main, outfile);
        if (mode === "compiled")
          expect(await run(bunExe(), "compile", main, "--outfile", outfile)).toMatchObject({ exitCode: 0 });
      }, 120_000);
      afterAll(() => own[Symbol.dispose]());

      overlapsOfGetters.forEach(([name, , stdout], index) => {
        test.concurrent.each(["1", "4"])(`${name} (carriers: %s)`, async carriers => {
          const env = {
            ...envWithoutFalseLeak,
            BUN_JSC_jsThreadCarriers: carriers,
            BUN_JSC_jsThreadSpareCarriers: "0",
          };
          await using proc = Bun.spawn({ cmd: [...command, String(index)], cwd: String(own), env, stderr: "pipe" });
          expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual([
            stdout + "\n",
            "",
            0,
          ]);
        });
      });
    },
  );
}

test.concurrent(
  "a cycle of compiled modules and code from disk loads when a thread has asked for one of its CommonJS files",
  async () => {
    using own = tempDir("threads-compiled-unlinked", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { signal, until } from "./helpers.cjs";
        const outcome = promise => promise.then(it => it.value, error => error.message);
        globalThis.key = "value";
        globalThis.runs = 0;
        let ofThread, missing;
        if (process.argv[2] === "waits") {
          globalThis.inFile = () => (signal("file runs"), until("thread waits"));
          ofThread = new Thread(() => {
            until("file runs");
            // There is one carrier, so this one runs once its starter waits for the file.
            new Thread(() => signal("thread waits"));
            return outcome(import("package/importer.mjs"));
          }).asyncJoin();
        } else {
          globalThis.inFile = () => {
            // This load makes the file count as loaded, and fails before it links anything.
            if (runs === 2) try { require("package/fails.mjs"); } catch ({ specifier }) { missing = specifier; }
            if (runs <= 2) throw new Error("thrown");
          };
          ofThread = new Thread(() => outcome(Promise.try(() => require("./file.cjs")))).join();
        }
        const first = [await outcome(import("./root.mjs")), await ofThread];
        const later = [];
        for (const load of [() => import("./root.mjs"), () => import("./requirer.cjs"), () => import("./file.cjs"), () => import("package/importer.mjs")])
          later.push(await outcome(load()));
        console.log(JSON.stringify({ first, later, runs, missing }));`,
      "root.mjs": `import "package/importer.mjs"; import "./requirer.cjs"; export const value = "root";`,
      "requirer.cjs": `exports.value = "requirer"; require("package/importer.mjs");`,
      "file.cjs": `exports[key] = "file"; runs++; inFile(); require("./root.mjs");`,
      "node_modules/package/importer.mjs": `
        import "./earlier.cjs";
        import * as file from "../../file.cjs";
        import { name } from "./later.mjs";
        export const value = name, namespace = file;`,
      "node_modules/package/earlier.cjs": `exports.value = 1;`,
      "node_modules/package/later.mjs": `export const name = "importer";`,
      "node_modules/package/fails.mjs": `import "../../file.cjs"; import "./missing.mjs";`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (!(await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))) return;
    const oneCarrier = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    const env = { ...envWithoutFalseLeak, ...oneCarrier, BUN_JSC_jsThreadTimeSlice: "1000000000" };
    const later = ["root", "requirer", "file", "importer"];
    const outputs = {
      waits: { first: ["root", "importer"], later, runs: 1 },
      throws: { first: ["root", "thrown"], later, runs: 3, missing: "./missing.mjs" },
    };
    for (const [how, output] of Object.entries(outputs)) {
      await using proc = Bun.spawn({ cmd: [outfile, how], cwd: String(own), env, stderr: "pipe", timeout: 30_000 });
      const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect([how, ...result]).toEqual([how, JSON.stringify(output) + "\n", "", 0]);
    }
  },
  120_000,
);

test.concurrent(
  "an import() of a cycle of compiled modules and code from disk settles when a thread has loaded one of its requests",
  async () => {
    using own = tempDir("threads-compiled-pending-fetch", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { signal, until } from "./helpers.cjs";
        globalThis.keep = () => import("./file.cjs");
        globalThis.inFile = () => (signal("file runs"), until("thread waits"));
        const thread = new Thread(() => {
          until("file runs");
          // There is one carrier, so this one runs once its starter waits for the file.
          new Thread(() => signal("thread waits"));
          return import("package/importer.mjs");
        });
        console.log((await import("package/importer.mjs")).value, (await thread.asyncJoin()).value);`,
      "root.mjs": `import "package/importer.mjs";`,
      "file.cjs": `exports.value = 1; inFile(); require("./root.mjs");`,
      "node_modules/package/importer.mjs": `
        import "./earlier.cjs";
        import * as file from "../../file.cjs";
        export const value = require("./leaf.mjs").value + file.value;`,
      "node_modules/package/leaf.mjs": `export { value } from "./earlier.cjs";`,
      "node_modules/package/earlier.cjs": `exports.value = 2;`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (!(await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))) return;
    const oneCarrier = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    const env = { ...envWithoutFalseLeak, ...oneCarrier, BUN_JSC_jsThreadTimeSlice: "1000000000" };
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env, stderr: "pipe", timeout: 30_000 });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["3 3\n", "", 0]);
  },
  120_000,
);

test.concurrent(
  "code from disk can import a compiled module that failed to load on a thread, in a program with a plugin",
  async () => {
    using own = tempDir("threads-compiled-evicted", {
      "main.mjs": `
        const outcome = promise => promise.then(it => it.value, error => error.message);
        const onThread = load => new Thread(() => outcome(load())).asyncJoin();
        const addModule = () => Bun.plugin({ name: "plugin", setup: build => void build.module("virtual", () => ({ exports: {}, loader: "object" })) });
        if (process.argv[2] === "evicted") {
          try { require("./compiled.mjs"); } catch {}
          const ofThread = await onThread(() => import("package/imports-module.mjs"));
          globalThis.isReady = true;
          addModule();
          console.log(ofThread, await outcome(import("package/imports-module.mjs")));
        } else {
          addModule();
          const ofThread = await onThread(() => import("./file.cjs"));
          await outcome(import("package/requirer.cjs"));
          console.log(ofThread, await outcome(import("package/imports-file.mjs")));
        }`,
      "compiled.mjs": `import "package/throws.cjs"; export const value = 1;`,
      "file.cjs": `require("package/imports-cycle.mjs"); module.exports = { value: 1 };`,
      "outer.mjs": `import "package/requires-inner.cjs"; import "./inner.mjs";`,
      "inner.mjs": `import "package/throws-in-cycle.cjs";`,
      "node_modules/package/imports-cycle.mjs": `import "../../outer.mjs";`,
      "node_modules/package/requires-inner.cjs": `require("../../inner.mjs");`,
      "node_modules/package/throws-in-cycle.cjs": `require("../../outer.mjs"); throw new Error("thrown");`,
      "node_modules/package/throws.cjs": `if (!globalThis.isReady) throw new Error("thrown");`,
      "node_modules/package/imports-module.mjs": `export { value } from "../../compiled.mjs";`,
      "node_modules/package/imports-file.mjs": `import * as file from "../../file.cjs"; import "./requirer.cjs"; export const { value } = file;`,
      "node_modules/package/requirer.cjs": `require("./requires-inner.cjs");`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (!(await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))) return;
    for (const how of ["evicted", "runs-again"]) {
      await using proc = Bun.spawn({ cmd: [outfile, how], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
      const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect([how, ...result]).toEqual([how, "thrown 1\n", "", 0]);
    }
  },
  120_000,
);

test.concurrent(
  "a compiled module that a plugin evicts while a thread holds it is imported with its outcome",
  async () => {
    const pause = `for (let i = 0; i < 100; i++) await new Promise(setImmediate);`;
    using own = tempDir("threads-compiled-replaced", {
      "main.mjs": `
        const outcome = load => load().then(it => it.value, error => error.message);
        const onThread = load => new Thread(() => outcome(load)).asyncJoin();
        const empty = () => ({ exports: {}, loader: "object" });
        const addModule = (name = "other", load = empty) => Bun.plugin({ name: "plugin", setup: build => void build.module(name, load) });
        const member = () => import("./member.mjs");
        const root = () => import("package/root.mjs");
        const began = Promise.withResolvers();
        globalThis.didBegin = began.resolve;
        async function retry(load, loadOnThread = load) {
          addModule();
          await outcome(load);
          globalThis.isReady = true;
          return [await onThread(loadOnThread), await outcome(load)];
        }
        async function evictWhileLoading(load) {
          let provide = () => { throw new Error("thrown"); };
          addModule("package/virtual", () => provide());
          await outcome(member);
          await onThread(root);
          const waits = Promise.withResolvers();
          provide = () => ((provide = empty), waits.resolve(), began.promise.then(empty));
          const loaded = onThread(load);
          await waits.promise;
          addModule();
          return [await onThread(root), await loaded];
        }
        const ways = {
          rejects: () => retry(() => import("./rejects.mjs")),
          throws: () => retry(() => import("./throws.mjs")),
          async unlinkable() {
            return (await retry(() => import("./unlinkable.mjs"))).map(message => message.includes("'absent'"));
          },
          member: () => evictWhileLoading(member),
          alias: () => evictWhileLoading(() => import("./imports-alias.mjs")),
          async requires() {
            const required = async () => require("package/linked/rejects.mjs");
            return (await retry(() => import("./rejects.mjs"), required)).map(it => String(it).slice(0, 15));
          },
          async importer() {
            const importer = () => import("package/importer.mjs");
            await outcome(member);
            await onThread(root);
            await onThread(importer);
            addModule("package/virtual");
            return Promise.all([outcome(root), began.promise.then(() => outcome(importer))]);
          },
        };
        console.log(...(await ways[process.argv[2]]()));`,
      "rejects.mjs": `import "package/fails.mjs"; export const value = 1; ${pause} if (!globalThis.never) throw new Error("late");`,
      "throws.mjs": `import "package/fails.mjs"; export const value = 1; if (!globalThis.never) throw new Error("late");`,
      "unlinkable.mjs": `import "package/absent.mjs"; import "package/fails.mjs"; export const value = Number("1");`,
      "member.mjs": `import "package/virtual"; import * as root from "package/root.mjs"; export const value = 1, ofRoot = () => root.value; didBegin(); ${pause}`,
      "imports-alias.mjs": `import { ofRoot } from "package/linked/member.mjs"; export const value = ofRoot();`,
      "node_modules/package/root.mjs": `import "../../member.mjs"; ${pause} export const value = 2;`,
      "node_modules/package/importer.mjs": `import { ofRoot } from "../../member.mjs"; export const value = ofRoot();`,
      "node_modules/package/absent.mjs": `import "../../unlinkable.mjs"; import { absent } from "./fails.mjs"; export const value = absent;`,
      "node_modules/package/fails.mjs": `import "./throws.cjs";`,
      "node_modules/package/throws.cjs": `exports.value = 1; if (!globalThis.isReady) throw new Error("thrown");`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (!(await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))) return;
    symlinkSync(String(own), join(String(own), "node_modules/package/linked"), "junction");
    const printed = {
      rejects: "late late",
      throws: "late late",
      unlinkable: "true true",
      member: "2 1",
      alias: "2 2",
      requires: "require() async late",
      importer: "2 2",
    };
    const results = Object.keys(printed).map(async how => {
      await using proc = Bun.spawn({
        cmd: [outfile, how],
        cwd: String(own),
        env: envWithoutFalseLeak,
        stderr: "pipe",
        timeout: 30_000,
      });
      return await Promise.all([how, proc.stdout.text(), proc.stderr.text(), proc.exited]);
    });
    expect(await Promise.all(results)).toEqual(Object.entries(printed).map(([how, line]) => [how, line + "\n", "", 0]));
  },
  120_000,
);
