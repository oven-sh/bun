import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

async function run(cwd: string, args: string[], argv0?: string, env?: Record<string, string>) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    argv0,
    cwd,
    env: { ...bunEnv, ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode, signal: proc.signalCode };
}

const buildWithBun = (cwd: string) => run(cwd, ["--snapshot-blob", "a.blob", "--build-snapshot", "builder.js"]);

const withMain = (builder: string, main: string) =>
  `${builder}\nrequire("v8").startupSnapshot.setDeserializeMainFunction(async () => { console.log(JSON.stringify(await (async () => { ${main} })())); });`;

const settings: [name: string, builder: string, main: string, expected: unknown][] = [
  [
    "process.setUncaughtExceptionCaptureCallback()",
    `let capture; process.setUncaughtExceptionCaptureCallback(error => capture(error.message));`,
    `setImmediate(() => { throw new Error("a"); }); return new Promise(resolve => (capture = resolve))`,
    "a",
  ],
  [
    "buffer.INSPECT_MAX_BYTES",
    `require("buffer").INSPECT_MAX_BYTES = 1;`,
    `return Buffer.alloc(3).inspect()`,
    "<Buffer 00 ... 2 more bytes>",
  ],
  ["dns.setServers()", `require("dns").setServers(["10.1.2.3"]);`, `return require("dns").getServers()`, ["10.1.2.3"]],
  [
    "events.defaultMaxListeners",
    `const events = require("events"); events.defaultMaxListeners = 3; const target = new EventTarget(); events.setMaxListeners(4, target);`,
    `return [events.getMaxListeners(new EventTarget()), events.getMaxListeners(target)]`,
    [3, 4],
  ],
  [
    "AsyncLocalStorage",
    `const storage = new (require("async_hooks").AsyncLocalStorage)(); storage.run(1, () => {});`,
    `return storage.run(2, async () => { await new Promise(setImmediate); return storage.getStore(); })`,
    2,
  ],
  [
    "async_hooks.createHook()",
    `let count = 0; require("async_hooks").createHook({ init: (_, type) => void (type === "Immediate" && count++) }).enable();`,
    `count = 0; setImmediate(() => {}); return count`,
    1,
  ],
  [
    "the timeline of performance",
    `const mark = performance.mark("a", { detail: { b: 1 } }); performance.mark("c"); performance.clearMarks("c");
    const measure = (start, detail) => performance.measure("d", { start, duration: 2, detail });
    const cleared = measure(0, { e: 1 }); performance.clearMeasures("d"); measure(1);`,
    `return [...performance.getEntries(), cleared].map(entry => [entry.name, entry.detail, entry.duration, entry === mark])`,
    [
      ["d", null, 2, false],
      ["a", { b: 1 }, 0, true],
      ["d", { e: 1 }, 2, false],
    ],
  ],
  [
    "a PerformanceObserver that nothing refers to",
    `let observe; new PerformanceObserver(list => observe(list.getEntries()[0].name)).observe({ type: "mark" });`,
    `performance.mark("a"); return new Promise(resolve => (observe = resolve))`,
    "a",
  ],
  [
    "Error.prepareStackTrace",
    `Error.prepareStackTrace = error => "custom " + error.message;`,
    `return new Error("a").stack`,
    "custom a",
  ],
  [
    "Module._resolveFilename",
    `const Module = require("module"); Module._resolveFilename = name => { throw new Error("no " + name); };`,
    `try { Module.createRequire(__filename).resolve("./a"); } catch (error) { return error.message; }`,
    "no ./a",
  ],
  [
    "a timer that has fired",
    `let fire = () => {}; const timer = setTimeout((...args) => fire(args), 1, 2, 3);`,
    `timer.refresh(); return new Promise(resolve => (fire = resolve))`,
    [2, 3],
  ],
  [
    "the number of a timer",
    `const timers = [0, 1].map(() => setInterval(() => {}, 1e6).unref()).reverse(), numbers = timers.map(Number);
    const last = +setTimeout(() => {}, 1);`,
    `clearTimeout(numbers[0]); return [...timers.map(timer => timer._destroyed), +setImmediate(() => {}) > last]`,
    [true, false, true],
  ],
  [
    "an interval that is pending",
    `let fire = () => {}; const timer = setInterval(() => fire(), 1).unref();`,
    `let count = 0; timer.ref(); await new Promise(resolve => (fire = () => ++count === 2 && resolve(timer.close()))); return count`,
    2,
  ],
  [
    "AbortSignal.any()",
    `const controller = new AbortController(); const signal = AbortSignal.any([controller.signal]);`,
    `controller.abort(1); return signal.reason`,
    1,
  ],
  [
    "the prototype of a native class",
    `Object.getPrototypeOf(setImmediate(() => {})).added = 1;`,
    `return setImmediate(() => {}).added`,
    1,
  ],
  [
    "mock.timers of node:test",
    `require("node:test").mock.timers.enable({ apis: ["Date"], now: 5 });`,
    `return Date.now()`,
    5,
  ],
  [
    "vm.compileFunction() with contextExtensions",
    `const call = require("vm").compileFunction("return a()", [], { contextExtensions: [{ a() { return this.b; }, b: 4 }] });`,
    `return call()`,
    4,
  ],
  [
    "a FileHandle that is closed",
    `let file; require("fs").promises.open(__filename).then(opened => (file = opened).close());`,
    `return file.fd`,
    -1,
  ],
  [
    "Temporal.Duration",
    `const duration = new Temporal.Duration(1, 2, 3, 4, 5, 6, 7, 1500, 2500, 3500);`,
    `return [duration, duration.seconds, duration.milliseconds, duration.microseconds, duration.nanoseconds]`,
    ["P1Y2M3W4DT5H6M8.5025035S", 7, 1500, 2500, 3500],
  ],
  [
    "other Temporal values",
    `const make = () => [
      new Temporal.PlainYearMonth(-20000, 1, "iso8601", 15),
      new Temporal.PlainMonthDay(2, 3, "iso8601", 2001),
      Temporal.ZonedDateTime.from("1952-10-15T23:59:59-11:20:00[Pacific/Niue]"),
      new Temporal.PlainDateTime(1, 2, 3, 4, 5, 6, 7, 8, 9),
    ];
    const values = make();`,
    `return make().map((value, i) => value.equals(values[i]))`,
    [true, true, true, true],
  ],
  [
    "hourCycle of Intl.DateTimeFormat",
    `const formats = ["h11", "h12", "h23", "h24"].map(hourCycle => new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle }));`,
    `return formats.map(format => format.resolvedOptions().hourCycle)`,
    ["h11", "h12", "h23", "h24"],
  ],
  [
    "a FinalizationRegistry that looks like that of FileHandle",
    `const registry = new FinalizationRegistry(function onFileHandleCollected() {}), target = {}; registry.register(target, { fd: 3 }, target);`,
    `return registry.unregister(target)`,
    true,
  ],
  [
    "frozen arrays",
    `const arrays = [[], [1], [1.5], [{}], [1, , 3], Array(1000).fill("a")].map(Object.freeze);`,
    `return arrays.map(a => Object.isFrozen(a) && !Reflect.set(a, 0, 0) && !Reflect.set(a, "length", 0) && [a.length, { ...a }])`,
    [[], [1], [1.5], [{}], [1, , 3], Array(1000).fill("a")].map(a => [a.length, { ...a }]),
  ],
  [
    "process.prependListener()",
    `process.on("warning", function c() {}).prependListener("warning", function b() {}).prependListener("warning", function a() {});`,
    `return process.listeners("warning").map(({ name }) => (name.length === 1 ? name : "runtime"))`,
    ["a", "b", "runtime", "c"],
  ],
  [
    "the process that built it",
    `process.env.FROM_BUILDER = "1"; const { pid, env, stdout } = process;`,
    `return [process.env.FROM_BUILDER, pid === process.pid, env === process.env, stdout === process.stdout]`,
    [null, false, true, true],
  ],
];

describe.each([undefined, "node"])("startup snapshot (argv0: %p)", argv0 => {
  const build = (cwd: string, file = "builder.js") =>
    run(cwd, ["--snapshot-blob", "a.blob", "--build-snapshot", file], argv0);
  const start = (cwd: string, ...args: string[]) => run(cwd, ["--snapshot-blob", "a.blob", ...args], argv0);

  test.concurrent.each([
    ["language", "ok 25"],
    ["builtins", "ok true"],
  ])("restores the %s fixture", async (name, stdout) => {
    using dir = tempDir("snapshot", {});
    const builder = join(import.meta.dir, `startup-snapshot-${name}.fixture.js`);
    expect(await build(String(dir), builder)).toMatchObject({ stdout: "", exitCode: 0 });
    expect(await start(String(dir))).toEqual({ stdout, stderr: "", exitCode: 0, signal: null });

    writeFileSync(join(String(dir), "config.json"), JSON.stringify({ builder, withoutCodeCache: true }));
    expect(await start(String(dir), "--build-snapshot-config", "config.json")).toMatchObject({
      stdout: "",
      exitCode: 0,
    });
    expect(await start(String(dir))).toEqual({ stdout, stderr: "", exitCode: 0, signal: null });
  });

  test.concurrent("does not run the builder or the files that it required again", async () => {
    using dir = tempDir("snapshot", {
      "dependency.js": `console.log("dependency"); let count = 0; exports.next = () => ++count;`,
      "builder.js": withMain(
        `console.log("builder");
        const load = require("module").createRequire(__filename);
        const dependency = load("./dependency.js");
        dependency.next();`,
        `return [dependency.next(), load("./dependency.js") === dependency]`,
      ),
    });
    expect((await build(String(dir))).stdout.split(/\r?\n/)).toEqual(["builder", "dependency"]);
    expect(await start(String(dir))).toEqual({ stdout: "[2,true]", stderr: "", exitCode: 0, signal: null });
  });

  test.concurrent("contextExtensions are only in scope of the function that the builder compiles", async () => {
    using dir = tempDir("snapshot", {
      "builder.js": withMain(
        `const { compileFunction, runInThisContext } = require("vm");
        const contextExtensions = [{ fromExtension: 1 }];
        const read = compileFunction("return () => fromExtension", [], { contextExtensions });
        const seen = [runInThisContext("typeof fromExtension")];
        try { compileFunction("(", [], { contextExtensions }); } catch (error) { seen.push(error.name); }
        seen.push(runInThisContext("typeof fromExtension"));`,
        `return [read()(), ...seen]`,
      ),
    });
    expect(await build(String(dir))).toMatchObject({ stdout: "", exitCode: 0 });
    const stdout = JSON.stringify([1, "undefined", "SyntaxError", "undefined"]);
    expect(await start(String(dir))).toEqual({ stdout, stderr: "", exitCode: 0, signal: null });
  });

  test.concurrent("keeps what native code was told", async () => {
    const parts = settings.map(([, builder, main]) => `{ ${builder} probes.push(async () => { ${main} }); }`);
    using dir = tempDir("snapshot", {
      "builder.js": withMain(
        `const probes = [];\n${parts.join("\n")}`,
        `const results = []; for (const probe of probes) results.push(await probe()); return results`,
      ),
    });
    expect(await build(String(dir))).toMatchObject({ stdout: "", exitCode: 0 });
    const { stdout, stderr, exitCode } = await start(String(dir));
    expect(stderr).toBe("");
    expect(Object.fromEntries(JSON.parse(stdout).map((value, i) => [settings[i][0], value]))).toEqual(
      Object.fromEntries(settings.map(([name, , , expected]) => [name, expected])),
    );
    expect(exitCode).toBe(0);
  });

  test.concurrent("the heap is there before --require and the entry point", async () => {
    using dir = tempDir("snapshot", {
      "builder.js": `globalThis.value = 1; require("v8").startupSnapshot.addDeserializeCallback(() => value++);`,
      "preload.js": `value *= 10;`,
      "main.js": `console.log(value, process.argv.slice(2));`,
    });
    expect((await build(String(dir))).exitCode).toBe(0);
    expect(await start(String(dir), "--require", "./preload.js", "main.js")).toMatchObject({
      stdout: "20 []",
      exitCode: 0,
    });
  });

  test.concurrent.each([
    ["starts with #!", `#!/usr/bin/env node\nconst value = 1;`, `return value`, 1],
    [
      "handles the error of a serialize callback",
      `const { startupSnapshot } = require("v8"), log = [];
      process.on("uncaughtException", error => log.push(error.message));
      startupSnapshot.addSerializeCallback(() => log.push("a"));
      startupSnapshot.addSerializeCallback(() => { throw new Error("b"); });
      startupSnapshot.addSerializeCallback(() => log.push("c"));`,
      `return log`,
      ["a", "b", "c"],
    ],
    [
      "adds one capture callback twice",
      `let count = 0;
      const capture = () => ++count === 2;
      process.addUncaughtExceptionCaptureCallback(capture);
      process.addUncaughtExceptionCaptureCallback(capture);`,
      `setImmediate(() => { throw new Error("a"); }); await new Promise(setImmediate); return count`,
      2,
    ],
    [
      "stops its timers",
      `let count = 0;
      const cleared = setTimeout(() => count++, 1).close();
      const closed = setTimeout(() => { count++; setImmediate(() => closed.close()); }, 1);
      const stopped = setInterval(() => { count++; stopped._idleTimeout = -1; }, 1);`,
      `let warning;
      process.removeAllListeners("warning").on("warning", ({ name }) => (warning = name));
      const delays = [cleared, closed, stopped].map(timer => timer.refresh()._idleTimeout);
      await new Promise(resolve => setTimeout(() => setTimeout(resolve, 1), -1));
      return [count, delays, warning]`,
      [2, [-1, 1, -1], "TimeoutNegativeWarning"],
    ],
    [
      "overwrites the fields of its timers",
      `let count = 0;
      const [a, b, c] = [setTimeout, setInterval, setTimeout].map(set => set(() => count++, 1e6).unref());
      a._idleTimeout = -1;
      b._repeat = b;
      c._onTimeout = null;`,
      `await new Promise(resolve => setTimeout(() => setTimeout(resolve, 1), 1));
      return [count, a._idleTimeout, b._repeat === b, c._onTimeout === null, c._destroyed]`,
      [0, -1, true, true, false],
    ],
    [
      "leaves timers without a function under an AsyncLocalStorage store",
      `process.removeAllListeners("warning");
      const storage = new (require("async_hooks").AsyncLocalStorage)(), timer = setTimeout(() => {}, 1);
      const thrown = new Promise(resolve => process.once("uncaughtException", ({ name }) => resolve([name, storage.getStore()])));
      let sleeping;
      process.once("exit", () => storage.run("a", () => {
        sleeping = Bun.sleep(1);
        timer._onTimeout = 1;
        timer.refresh();
      }));`,
      `return [await sleeping.then(() => "awake"), timer._onTimeout, await thrown]`,
      ["awake", 1, ["TypeError", "a"]],
    ],
    [
      "takes timer ids on the main thread only",
      `const timers = [1, 2, 3].map(() => setTimeout(() => {}, 1));`,
      `const worker = new (require("worker_threads").Worker)(\`require("worker_threads").parentPort.postMessage(+setTimeout(() => {}))\`, { eval: true });
      const id = await new Promise(resolve => worker.once("message", resolve));
      return [+setTimeout(() => {}) > +timers[2], id < +timers[2]]`,
      [true, true],
    ],
    [
      "keeps a fired timer of a Bun.ModuleGraph",
      `const timer = new Bun.ModuleGraph().run(() => setTimeout(() => {}, 1));`,
      `return timer._destroyed`,
      true,
    ],
    [
      "leaves a timer under a disabled store that cannot be saved",
      `process.removeAllListeners("warning");
      let fire = () => {};
      const storages = [0, 1, 2].map(() => new (require("async_hooks").AsyncLocalStorage)()), [a, b, c] = storages;
      const timer = a.run("a", () => b.run([require("crypto").createHash("sha1"), () => {}], () => c.run("c", () => {
        b.disable();
        return setInterval(() => fire(storages.map(storage => storage.getStore())), 1).unref();
      })));`,
      `timer.ref(); return new Promise(resolve => (fire = resolve)).finally(() => timer.close())`,
      ["a", null, "c"],
    ],
    [
      "calls a native setter on a string, a symbol and a BigInt",
      `let count = 0;
      for (const make of [String, Symbol, BigInt])
        process.addUncaughtExceptionCaptureCallback.call(make(2 ** 70), () => ++count === 3);`,
      `setImmediate(() => { throw new Error("a"); }); await new Promise(setImmediate); return count`,
      3,
    ],
    [
      "keeps an object only through a part of it",
      `const signal = (() => {
        const controller = new AbortController();
        controller.signal.addEventListener("stop", () => controller.abort(1));
        return controller.signal;
      })();
      const query = (url => Object.assign(url.searchParams, { url }))(new URL("http://a/?b=1"));
      const params = (type => Object.assign(type.params, [type]))(new (require("util").MIMEType)("a/b;c=1"));`,
      `signal.dispatchEvent(new Event("stop")); query.set("b", 2); params.set("c", 2);
      return [signal.reason, query.url.href, String(params[0])]`,
      [1, "http://a/?b=2", "a/b;c=2"],
    ],
    [
      "adds listeners with options",
      `const log = [], controller = new AbortController(), targets = [new EventTarget(), globalThis];
      for (const target of targets) {
        target.addEventListener("a", () => log.push("once"), { once: true });
        target.addEventListener("a", () => log.push("signal"), { signal: controller.signal });
        target.addEventListener("a", event => (event.preventDefault(), log.push(event.defaultPrevented)), { passive: true });
        target.addEventListener("a", { handleEvent: () => log.push("capture") }, true);
      }
      const handler = (controller.signal.onabort = event => event.stopImmediatePropagation());
      require("events").addAbortListener(controller.signal, () => log.push("abort"));`,
      `const fire = target => target.dispatchEvent(new Event("a", { cancelable: true }));
      targets.forEach(fire); controller.abort(); targets.forEach(fire);
      return [log.join(), controller.signal.onabort === handler]`,
      ["capture,once,signal,false,capture,once,signal,false,abort,capture,false,capture,false", true],
    ],
    [
      "keeps a dependent signal only through a listener",
      `const log = [], controller = new AbortController(), target = new EventTarget();
      target.addEventListener("a", () => log.push("a"), { signal: AbortSignal.any([controller.signal]) });`,
      `target.dispatchEvent(new Event("a")); controller.abort(); target.dispatchEvent(new Event("a")); return log`,
      ["a"],
    ],
    [
      "keeps signals that timed out under an AsyncLocalStorage store",
      `const { AsyncLocalStorage } = process.getBuiltinModule("async_hooks");
      const timeout = () => new AsyncLocalStorage().run({ log() {} }, () => AbortSignal.timeout(1));
      const signals = [timeout(), AbortSignal.any([timeout()])];
      for (const signal of signals) {
        const keepAlive = setInterval(() => {}, 1e6);
        signal.addEventListener("abort", () => clearInterval(keepAlive), { once: true });
      }`,
      `return signals.map(signal => signal.reason.name)`,
      ["TimeoutError", "TimeoutError"],
    ],
    [
      "keeps a signal that depends on a timeout of a disposed module graph",
      `const { AsyncLocalStorage } = process.getBuiltinModule("async_hooks");
      const timeout = () => new AsyncLocalStorage().run({ log() {} }, () => AbortSignal.timeout(1e6));
      const controller = new AbortController();
      const signal = (graph => {
        const signal = AbortSignal.any([controller.signal, graph.run(timeout)]);
        graph.dispose();
        return signal;
      })(new Bun.ModuleGraph());`,
      `controller.abort(1); return signal.reason`,
      1,
    ],
    [
      "keeps three bytes of a surrogate pair in a StringDecoder",
      `const decoder = new (require("string_decoder").StringDecoder)("utf16le");
      decoder.write(Buffer.from([0x3d, 0xd8]));
      decoder.write(Buffer.from([0x4d]));`,
      `return escape(decoder.write(Buffer.from([0xdc])))`,
      "%uD83D%uDC4D",
    ],
    [
      "keeps three bytes of a UTF-8 character in a StringDecoder",
      `const decoder = new (require("string_decoder").StringDecoder)("utf8");
      decoder.write(Buffer.from([0xf0, 0x9f, 0x91]));`,
      `return escape(decoder.write(Buffer.from([0x8d])))`,
      "%uD83D%uDC4D",
    ],
    [
      "keeps an event and not its target",
      `let kept;
      (() => {
        const controller = new AbortController();
        controller.signal.onabort = event => (kept = event);
        controller.abort();
      })();`,
      `return kept.type`,
      "abort",
    ],
    [
      "observes each type of entry",
      `const log = [];
      let done;
      const observe = options => new PerformanceObserver(list => {
        if (log.push(list.getEntries().map(entry => entry.entryType).join()) === 3) done(log);
      }).observe(options);
      [{ type: "mark" }, { entryTypes: ["measure"] }, { type: "resource" }].forEach(observe);`,
      `performance.mark("a"); performance.measure("b");
      performance.markResourceTiming({ startTime: 1, endTime: 2 }, "http://a/", "fetch", {}, "", {}, 200);
      return new Promise(resolve => (done = resolve))`,
      ["mark", "measure", "resource"],
    ],
  ])("a builder that %s", async (_, builder, main, expected) => {
    using dir = tempDir("snapshot", { "builder.js": withMain(builder, main) });
    expect(await build(String(dir))).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await start(String(dir))).toMatchObject({ stdout: JSON.stringify(expected), stderr: "", exitCode: 0 });
  });

  test.concurrent("reports a syntax error of the builder", async () => {
    using dir = tempDir("snapshot", { "builder.js": `\nlet a = ;` });
    const { stderr, exitCode } = await build(String(dir));
    expect(stderr).toContain("SyntaxError: Unexpected token ';'");
    expect(stderr).toContain("builder.js:2");
    expect(exitCode).toBe(1);
  });

  test.concurrent("keeps measures with a negative start or duration", async () => {
    using dir = tempDir("snapshot", {
      "builder.js": withMain(
        `performance.measure("a", { start: 10, end: 5 }); performance.measure("b", { end: 5, duration: 10 });`,
        `return performance.getEntries().map(entry => [entry.name, entry.startTime, entry.duration])`,
      ),
    });
    expect((await build(String(dir))).exitCode).toBe(0);
    expect(await start(String(dir))).toMatchObject({ stdout: '[["b",-5,10],["a",10,-5]]', exitCode: 0 });
  });

  test.concurrent("leaves out the entry that a fetch() has added to the timeline", async () => {
    using server = Bun.serve({ port: 0, fetch: () => new Response("a") });
    using dir = tempDir("snapshot", {
      "builder.js": withMain(
        `require("perf_hooks");
        const types = () => performance.getEntries().map(entry => entry.entryType);
        let before;
        fetch("${server.url}").then(response => response.text()).then(() => performance.mark("a"));
        require("v8").startupSnapshot.addSerializeCallback(() => (before = types()));`,
        `return [before, types()]`,
      ),
    });
    expect(await build(String(dir))).toMatchObject({
      stderr: expect.not.stringContaining("Cannot create the startup snapshot"),
      exitCode: 0,
    });
    expect(await start(String(dir))).toMatchObject({ stdout: '[["resource","mark"],["mark"]]', exitCode: 0 });
  });

  test.concurrent("a deserialize callback that throws ends the process", async () => {
    using dir = tempDir("snapshot", {
      "builder.js": withMain(
        `require("v8").startupSnapshot.addDeserializeCallback(() => { throw new Error("a" + "b"); });`,
        `return 1`,
      ),
    });
    expect((await build(String(dir))).exitCode).toBe(0);
    expect(await start(String(dir))).toEqual({
      stdout: "",
      stderr: expect.stringMatching(/^error: ab$/im),
      exitCode: 1,
      signal: null,
    });
  });

  test.concurrent.each(["--require", "--import"])("the builder runs without %s", async flag => {
    using dir = tempDir("snapshot", {
      "builder.js": `console.log("builder");`,
      "preload.js": `console.log("preload");`,
    });
    const args = [flag, "./preload.js", "--snapshot-blob", "a.blob", "--build-snapshot", "builder.js"];
    expect(await run(String(dir), args, argv0)).toMatchObject({ stdout: "builder", stderr: "", exitCode: 0 });
  });

  test.concurrent("only node writes a blob that NODE_OPTIONS names", async () => {
    using dir = tempDir("snapshot", { "builder.js": `` });
    const env = { NODE_OPTIONS: "--snapshot-blob a.blob" };
    const { exitCode } = await run(String(dir), ["--build-snapshot", "builder.js"], argv0, env);
    const written = ["a.blob", "snapshot.blob"].filter(name => existsSync(join(String(dir), name)));
    expect(written).toEqual([argv0 ? "a.blob" : "snapshot.blob"]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("only node loads a blob that NODE_OPTIONS names", async () => {
    using dir = tempDir("snapshot", { "builder.js": `globalThis.value = 1;`, "main.js": `console.log(typeof value);` });
    expect((await build(String(dir))).exitCode).toBe(0);
    expect(await run(String(dir), ["main.js"], argv0, { NODE_OPTIONS: "--snapshot-blob a.blob" })).toMatchObject({
      stdout: argv0 ? "number" : "undefined",
      exitCode: 0,
    });
    const args = ["--snapshot-blob", "a.blob", "main.js"];
    expect(await run(String(dir), args, argv0, { NODE_OPTIONS: "--snapshot-blob other.blob" })).toMatchObject({
      stdout: "number",
      exitCode: 0,
    });
  });
});

test.concurrent("bun run builds and loads a snapshot", async () => {
  using dir = tempDir("snapshot", {
    "builder.js": `globalThis.value = 1;`,
    "main.js": `console.log(typeof value);`,
    "with-main.js": withMain(``, `return process.argv.slice(1)`),
  });
  const bunRun = (...args: string[]) => run(String(dir), ["run", "--snapshot-blob", "a.blob", ...args]);
  expect(await bunRun("--build-snapshot", "builder.js")).toMatchObject({ stdout: "", exitCode: 0 });
  expect(await bunRun("main.js")).toMatchObject({ stdout: "number", exitCode: 0 });
  expect(await bunRun("--build-snapshot", "with-main.js")).toMatchObject({ stdout: "", exitCode: 0 });
  const firstArgs = ["a", "test", "run", "lint"];
  expect(await Promise.all(firstArgs.map(arg => bunRun(arg, "b")))).toMatchObject(
    firstArgs.map(arg => ({ stdout: `["${arg}","b"]`, exitCode: 0 })),
  );
});

test.concurrent("a preload of bunfig.toml runs when the blob loads, and not in the builder", async () => {
  using dir = tempDir("snapshot", {
    "bunfig.toml": `preload = ["./preload.js"]`,
    "preload.js": `globalThis.count = (globalThis.count ?? 0) + 1; Bun.plugin({ name: "a", setup() {} });`,
    "builder.js": `console.log(globalThis.count);`,
    "main.js": `console.log(count);`,
  });
  expect(await buildWithBun(String(dir))).toMatchObject({ stdout: "undefined", stderr: "", exitCode: 0 });
  expect(await run(String(dir), ["--snapshot-blob", "a.blob", "main.js"])).toMatchObject({ stdout: "1", exitCode: 0 });
});

test.concurrent("a built-in that makes a native binding for each call", async () => {
  using dir = tempDir("snapshot", {
    "builder.js": withMain(
      `const { heapStats } = require("bun:jsc");
      const { internalBinding } = require("internal/test/binding");
      const { unwatchFile } = require("fs");
      const count = calls => {
        while (calls--) unwatchFile("a");
        return heapStats().protectedObjectTypeCounts.Function;
      };
      count(1);
      const before = count(0);
      const kept = count(100) - before;
      const isShared = internalBinding("icu").toASCII === internalBinding("icu").toASCII;`,
      `return [kept, isShared, internalBinding("icu").toASCII("\u00fc.test")]`,
    ),
  });
  const runWithInternals = (...args: string[]) => run(String(dir), ["--expose-internals", ...args]);
  expect(await runWithInternals("--build-snapshot", "builder.js")).toMatchObject({ exitCode: 0 });
  expect(await runWithInternals("--snapshot-blob", "snapshot.blob")).toMatchObject({
    stdout: '[0,false,"xn--tda.test"]',
    exitCode: 0,
  });
});

test.concurrent("a built-in whose load throws", async () => {
  using dir = tempDir("snapshot", {
    "builder.js": withMain(`try { require("bun:ffi"); } catch ({ code }) { globalThis.code = code; }`, `return code`),
  });
  const runWithPermission = (...args: string[]) =>
    run(String(dir), ["--permission", "--allow-fs-read=*", "--allow-fs-write=*", "--snapshot-blob", "a.blob", ...args]);
  expect(await runWithPermission("--build-snapshot", "builder.js")).toMatchObject({ exitCode: 0 });
  expect(await runWithPermission()).toMatchObject({ stdout: '"ERR_ACCESS_DENIED"', stderr: "", exitCode: 0 });
});

test.concurrent("keeps an open FileHandle of a file in memory", async () => {
  using dir = tempDir("snapshot", {
    "builder.js": withMain(
      `const vfs = require("node:vfs").create();
      vfs.writeFileSync("/a", "in memory");
      let file;
      require("fs").promises.open(require("path").join(vfs.mount(), "a")).then(opened => (file = opened));`,
      `return file.readFile("utf8")`,
    ),
  });
  const args = ["--experimental-vfs", "--snapshot-blob", "a.blob"];
  expect(await run(String(dir), [...args, "--build-snapshot", "builder.js"])).toMatchObject({ exitCode: 0 });
  expect(await run(String(dir), args)).toMatchObject({ stdout: '"in memory"', exitCode: 0 });
});

test.concurrent("one call ends the counter or timer of a console label", async () => {
  using dir = tempDir("snapshot", {
    "builder.js": withMain(
      `let conversions = 0;
      const object = { toString: () => (conversions++, "b") };
      for (const [start, end] of [[console.count, console.countReset], [console.time, console.timeEnd]]) {
        for (const label of ["a", "a", undefined, 1, object]) start(label);
        for (const label of ["a", "default", "1", "b"]) end(label);
      }`,
      `console.count("a"); return conversions`,
    ),
  });
  expect(await buildWithBun(String(dir))).toMatchObject({ exitCode: 0 });
  expect(await run(String(dir), ["--snapshot-blob", "a.blob"])).toMatchObject({
    stdout: "a: 1\n2",
    exitCode: 0,
  });
});

test.concurrent.each([
  [`console.count("a"); console.countReset("b");`, "A call of count() whose effect lasts is not supported"],
  [`console.time("a"); console.timeEnd("b");`, "A call of time() whose effect lasts is not supported"],
  [
    `globalThis.kept = require("crypto").createHash("sha1");`,
    "An instance of Hash is not supported. It is reached through globalThis > kept",
  ],
  [
    `require("fs").promises.open(__filename).then(file => (globalThis.kept = file));`,
    "An open FileHandle is not supported. It is reached through globalThis > kept",
  ],
  [`globalThis.kept = (function* () {})();`, "A generator object that has not finished is not supported"],
  [`globalThis.kept = require("vm").createContext({});`, "An instance of NodeVMGlobalObject is not supported"],
  [`URL.createObjectURL(new Blob([]));`, "A call of createObjectURL() whose effect lasts is not supported"],
  [
    `require("net").createServer(function accept() {}).listen(0).unref();`,
    `The function "accept" that an open handle or other native code keeps is not supported`,
  ],
  [
    `globalThis.kept = performance.markResourceTiming({ startTime: 1, endTime: 2 }, "http://a/", "fetch", {}, "", {}, 200);`,
    "An instance of PerformanceResourceTiming is not supported. It is reached through globalThis > kept",
  ],
  [
    `AbortSignal.timeout(1e6).onabort = function late() {};`,
    `The function "late" that an open handle or other native code keeps is not supported`,
  ],
  [`globalThis.kept = AbortSignal.timeout(1e6);`, "An instance of AbortSignal is not supported"],
  [`globalThis.kept = AbortSignal.any([AbortSignal.timeout(1e6)]);`, "An instance of AbortSignal is not supported"],
  [
    `const graph = new Bun.ModuleGraph(); globalThis.kept = graph.run(() => AbortSignal.any([AbortSignal.timeout(1e6)])); graph.dispose();`,
    "An instance of AbortSignal is not supported",
  ],
  [
    `(globalThis.kept = new TextDecoder()).decode(new Uint8Array([0xe2]), { stream: true });`,
    "An instance of TextDecoder is not supported",
  ],
  [
    `new (require("async_hooks").AsyncLocalStorage)().run(require("crypto").createHash("sha1"), () => setInterval(() => {}, 1e6).unref());`,
    "An instance of Hash is not supported. It is reached through the event loop",
  ],
])("refuses to build from %s", async (builder, message) => {
  using dir = tempDir("snapshot", { "builder.js": builder });
  const { stderr, exitCode } = await buildWithBun(String(dir));
  expect(stderr).toContain("Cannot create the startup snapshot: " + message);
  expect(existsSync(join(String(dir), "a.blob"))).toBe(false);
  expect(exitCode).toBe(14);
});

describe("a file that is not what the builder wrote", () => {
  function readBlob(dir: string) {
    const blob = readFileSync(join(dir, "a.blob"));
    let header = 8;
    for (let i = 0; i < 5; i++) header += 1 + blob[header];
    return { blob, header, body: header + 16 };
  }
  async function buildLanguageFixtureBlob(dir: string) {
    const builder = join(import.meta.dir, "startup-snapshot-language.fixture.js");
    writeFileSync(join(dir, "config.json"), JSON.stringify({ builder, withoutCodeCache: true }));
    await run(dir, ["--snapshot-blob", "a.blob", "--build-snapshot-config", "config.json"]);
    return readBlob(dir);
  }
  function load(dir: string, name: string, blob: Buffer, argv0?: string, env?: Record<string, string>) {
    writeFileSync(join(dir, name), blob);
    return run(dir, ["--snapshot-blob", name], argv0, env);
  }

  test.concurrent("is refused by its header", async () => {
    using dir = tempDir("snapshot", {});
    const { blob, header, body } = await buildLanguageFixtureBlob(String(dir));
    const changed = (index: number) => Buffer.from(blob).fill(blob[index] ^ 1, index, index + 1);
    const results = await Promise.all([
      load(String(dir), "0", Buffer.alloc(0)),
      load(String(dir), "1", changed(9)),
      load(String(dir), "2", blob, "node"),
      load(String(dir), "3", blob.subarray(0, header + 3)),
      load(String(dir), "4", blob.subarray(0, -1)),
      load(String(dir), "5", Buffer.concat([blob, Buffer.alloc(1)])),
      load(String(dir), "6", changed(body + 100)),
    ]);
    expect(results.map(({ stderr, exitCode }) => [stderr.replace(/(version) [^ ]+/, "$1 _"), exitCode])).toEqual([
      ["The startup snapshot is not a Node.js snapshot blob.", 14],
      [
        `Failed to load the startup snapshot because it was built with Node.js version _ and the current Node.js version is ${process.versions.node}.`,
        14,
      ],
      [
        "Failed to load the startup snapshot because it was built with command bun and the current command is node.",
        14,
      ],
      ["The startup snapshot is truncated.", 14],
      ["The startup snapshot is truncated.", 14],
      ["The startup snapshot is corrupted.", 14],
      ["The startup snapshot is corrupted.", 14],
    ]);
  });

  test.concurrent("runs or is refused when its checksum is right", async () => {
    using dir = tempDir("snapshot", {});
    const { blob, header, body } = await buildLanguageFixtureBlob(String(dir));
    const count = isASAN || isDebug ? 4 : 16;
    const records = blob.length - 8000;
    const results = await Promise.all(
      Array.from({ length: count }, (_, i) => {
        const changed = Buffer.from(blob);
        changed[records + i * 499] ^= 4 << (i % 4);
        changed.writeBigUInt64LE(Bun.hash.xxHash3(changed.subarray(body)), header + 8);
        return load(String(dir), String(i), changed, undefined, { BUN_JSC_jitPolicyScale: "0.01" });
      }),
    );
    expect(results.filter(it => it.signal !== null || ![0, 1, 14].includes(it.exitCode))).toEqual([]);
    expect(results.some(it => it.stderr.includes("its contents are not valid"))).toBe(true);
  });

  test.concurrent("is refused when a later timer would get the number of one of its own", async () => {
    const builder = withMain(`const timer = setInterval(() => {}, 1e6).unref();`, `return +timer`);
    using dir = tempDir("snapshot", { "builder.js": builder });
    await buildWithBun(String(dir));
    const { blob, header, body } = readBlob(String(dir));
    // The number of the next timer follows the flags.
    blob.writeBigUInt64LE(1n, body + 1);
    blob.writeBigUInt64LE(Bun.hash.xxHash3(blob.subarray(body)), header + 8);
    expect(await load(String(dir), "b.blob", blob)).toMatchObject({
      stderr: expect.stringContaining("its contents are not valid"),
      exitCode: 14,
    });
  });

  test.concurrent.each([
    ["shadows", "context", "a function of node:async_hooks lacks the async context of its module"],
    ["sets", "hasConstructorRun", `it cannot change the variable "asyncContext" of a built-in module`],
  ])("is refused when it %s the async context of node:async_hooks", async (_, variable, reason) => {
    const builder = `const { AsyncLocalStorage } = require("async_hooks"); new AsyncLocalStorage(); const call = AsyncLocalStorage.snapshot();`;
    using dir = tempDir("snapshot", { "builder.js": withMain(builder, `return call(() => 1)`) });
    expect(await buildWithBun(String(dir))).toMatchObject({ exitCode: 0 });
    const { blob, header, body } = readBlob(String(dir));
    expect(await load(String(dir), "b.blob", blob)).toMatchObject({ stdout: "1", exitCode: 0 });

    const stringRecord = (text: string) => Buffer.from([1, text.length << 1, ...Buffer.from(text)]);
    const start = blob.indexOf(stringRecord(variable));
    expect(start).toBeGreaterThan(body);
    const end = start + stringRecord(variable).length;
    const changed = Buffer.concat([blob.subarray(0, start), stringRecord("asyncContext"), blob.subarray(end)]);
    changed.writeBigUInt64LE(BigInt(changed.length - body), header);
    changed.writeBigUInt64LE(Bun.hash.xxHash3(changed.subarray(body)), header + 8);
    expect(await load(String(dir), "c.blob", changed)).toMatchObject({
      stderr: `Failed to load the startup snapshot: ${reason}.`,
      exitCode: 14,
    });
  });

  // `edit` gets the body as Latin-1. The numbers in it are those of StartupSnapshotFormat.h.
  async function loadEdited(builder: string, edit: (body: string) => string) {
    using dir = tempDir("snapshot", {
      "builder.js": builder,
      "main.js": `const storage = new (require("async_hooks").AsyncLocalStorage)(); console.log(storage.run("1", () => storage.getStore()));`,
      // Bytecode could contain what an edit searches for.
      "config.json": JSON.stringify({ builder: "builder.js", withoutCodeCache: true }),
    });
    const args = ["--snapshot-blob", "a.blob", "--build-snapshot-config", "config.json"];
    expect(await run(String(dir), args)).toMatchObject({ exitCode: 0 });
    const { blob, header, body } = readBlob(String(dir));
    const changed = Buffer.concat([blob.subarray(0, body), Buffer.from(edit(blob.toString("latin1", body)), "latin1")]);
    changed.writeBigUInt64LE(BigInt(changed.length - body), header);
    changed.writeBigUInt64LE(Bun.hash.xxHash3(changed.subarray(body)), header + 8);
    writeFileSync(join(String(dir), "b.blob"), changed);
    return await run(String(dir), ["--snapshot-blob", "b.blob", "main.js"]);
  }
  const textRecord = (kind: number, text: string) => String.fromCharCode(kind, text.length << 1) + text;
  const refused = { stderr: expect.stringContaining("its contents are not valid (check"), exitCode: 14 };

  test.concurrent.each([
    ["DefineValue", "unused", (key: string) => `\x02${key}\0\x09`, { stdout: "1", exitCode: 0 }],
    ["DefineAccessor", "unused", (key: string) => `\x03${key}\0\0\0`, refused],
    ["Put", "asyncContext", (key: string) => `\x04${key}\x09`, refused],
    ["Finish", "Module", (key: string) => `\x23${key}\x01\x09`, refused],
  ])("can only add properties to a scope: %s", async (_, name, operation, expected) => {
    const result = await loadEdited(`new (require("async_hooks").AsyncLocalStorage)();`, body => {
      // `hasConstructorRun = true` in the scope of node:async_hooks becomes a last record of operations.
      const [record, scope, key] = body.match(/\x33([\x80-\xff]*[\0-\x7f])\x0f([\x80-\xff]*[\0-\x7f])\x08\0/)!;
      const rest = body.replace(record, "").replace(textRecord(1, "hasConstructorRun"), textRecord(1, name));
      return `${rest.slice(0, -1)}\x34${scope}${operation(key)}\0\0`;
    });
    expect(result).toMatchObject(expected);
  });

  test.concurrent.each(["asyncContext", "internalModuleRegistry", "requireMap"])(
    "is refused when it replaces the private global @%s",
    async name => {
      const result = await loadEdited(`globalThis.marker = 1;`, body =>
        body.replace(textRecord(1, "marker"), textRecord(3, name)),
      );
      expect(result).toMatchObject(refused);
    },
  );

  const encodeNumber = (n: number): string =>
    n < 128 ? String.fromCharCode(n) : String.fromCharCode((n & 127) | 128) + encodeNumber(n >> 7);
  const encode = (...numbers: number[]) => numbers.map(encodeNumber).join("");
  type Cells = { code: number; scope: number; closure: number; add(record: string): number };
  // This blob has one built-in closure. `forge` adds cells after the last one, and returns the records that fill them.
  function loadForged(forge: (cells: Cells) => { variables: string; operations: string } | void) {
    return loadEdited(`globalThis.marker = require("util").promisify(Math.abs);`, body => {
      // Its executable, the closure, the arrays that end the cells, and the first record of variables.
      const match = body.match(/\x0f([\0-\x7f])\x14([\0-\x7f])([\0-\x7f])(\x19*)(?=\x33)/)!;
      const [code, executable, scope] = match.slice(1, 4).map(it => it.charCodeAt(0));
      const [end, closure] = [match.index! + match[0].length, executable + 1];
      const added: string[] = [];
      const { variables = "", operations = "" } =
        forge({ code, scope, closure, add: record => closure + match[4].length + added.push(record) }) ?? {};
      return `${body.slice(0, end)}${added.join("")}${variables}${body.slice(end, -1)}${operations}\0`;
    });
  }
  // A symbol table with at most one variable, and a scope of it.
  const addScope = ({ add, scope }: Cells, flags: number, key?: number) =>
    add(encode(17, add(encode(16, 0, flags, ...(key === undefined ? [0, 0] : [1, 1, key, 0, 0]), 0)), scope));

  test.concurrent.each<[string, (cells: Cells) => number, object]>([
    ["an ordinary scope", cells => addScope(cells, 0), { stdout: "1", exitCode: 0 }],
    ["a with scope", ({ add, scope, closure }) => add(encode(18, closure * 4 + 3, scope)), refused],
    ["the scope of a strict eval()", ({ add, scope }) => add(encode(19, scope)), refused],
    ["a scope with a sloppy eval()", cells => addScope(cells, 1), refused],
    ["a variable @asyncContext", cells => addScope(cells, 0, cells.add(textRecord(3, "asyncContext"))), refused],
  ])("has a built-in closure under %s", async (_, addForgedScope, expected) => {
    const result = await loadForged(cells => {
      const scope = addForgedScope(cells);
      cells.add(encode(20, cells.add(encode(15, cells.code)), scope));
    });
    expect(result).toMatchObject(expected);
  });

  test.concurrent("is refused when it defines a property over an uninitialized variable", async () => {
    const result = await loadForged(cells => {
      const key = cells.add(textRecord(1, "x"));
      const scope = addScope(cells, 0, key);
      return { variables: encode(51, scope, 14, 16, 0), operations: encode(52, scope, 2, key, 0, 9, 0) };
    });
    expect(result).toMatchObject(refused);
  });

  test.concurrent("runs without a code cache that is not for its text", async () => {
    using dir = tempDir("snapshot", { "builder.js": withMain(`const value = () => "before";`, `return value()`) });
    await buildWithBun(String(dir));
    const { blob, header, body } = readBlob(String(dir));
    blob.write("after!", blob.indexOf('=> "before"') + 4);
    blob.writeBigUInt64LE(Bun.hash.xxHash3(blob.subarray(body)), header + 8);
    expect(await load(String(dir), "b.blob", blob)).toMatchObject({ stdout: '"after!"', exitCode: 0 });
  });
});
