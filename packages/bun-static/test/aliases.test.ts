// What the build decides from the spelling of a program has to hold for other spellings, and for text that it never sees.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

type Program = { source: string; input?: string; without?: string; entry?: string; needsNoEngine?: boolean };
const PROGRAMS: Record<string, Program> = {
  "os.cpus under another name": {
    source: `const { cpus: list } = require("os"); console.log(typeof list()[0].model);`,
  },
  "the settings of a renamed inspect": {
    source: `import { inspect as show } from "util";
      show.defaultOptions.depth = 0;
      console.log(show({ a: { b: process.argv.length } }));`,
  },
  "groups of a console that was taken apart": {
    source: `const { group, groupEnd, log } = console; group("a"); log(process.argv.length); groupEnd();`,
  },
  "groups of optional calls": {
    source: `const out = console; out.group?.("a"); out.log(process.argv.length); out.groupEnd?.();`,
  },
  "groups of optional calls in an open program": {
    source: `const out = console; out.groupCollapsed?.("a"); out.warn(process.argv.length); out.groupEnd?.();`,
    without: "closed,parts",
  },
  "an optional end of what is no group of the console": {
    source: `const reporter = {}; console.log(process.argv.length); reporter.groupEnd?.();`,
    needsNoEngine: true,
  },
  ...Object.fromEntries(
    Object.entries({
      "groups under a computed key": `for (const key of ["log", "group", "log", "groupEnd", "log"]) console[key](n);`,
      "groups of a renamed console": `const out = console; out.group(n); out.log(n); out.groupEnd(n); out.log(n);`,
      "the last match of a renamed RegExp": `const R = RegExp; /b./.test("ab" + n); console.log(R.lastMatch);`,
      "the captures of a renamed RegExp": `const R = RegExp; /(b)(.)/.test("ab" + n); console.log(R["$" + n]);`,
      "the last match in an optional chain": `/b./.test("ab" + n); console.log(RegExp?.input);`,
      "a symbol of patterns from a renamed Symbol": `const S = Symbol, key = S.replace;
        console.log("a".replace({ [key]: () => n }, ""));`,
      "a symbol of patterns from the global object": `const { split } = globalThis.Symbol;
        console.log("a".split({ [split]: () => n }));`,
      "a whole match with the flag d": `console.log(JSON.stringify({ ...("ab" + n).match(/b(.)/d) }));`,
      "the flag d in a string": `console.log(Object.keys(new RegExp(n, "gd").exec(n)));`,
      "seal without its holder": `const { seal } = Object, list = seal([0, n]);
        try { list.shift(); } catch {}
        console.log(list.join(), Object.isFrozen(seal({})));`,
      "the line of an error": `console.log(typeof new Error(n).line);`,
      "the place of an error that was taken apart": `const { line, column } = new Error(n); console.log(typeof line, typeof column);`,
      "a place that is copied to an error": `console.log(JSON.stringify(Object.assign(new Error(), { line: n, code: n })));`,
      "those who wait, in the stack of an error that was taken apart": `async function fail() { await 0; throw new Error(n); }
        async function waiter() { await fail(); }
        waiter().catch(({ message, stack: text }) => console.log(message, text.includes("waiter")));`,
      "the limit of listeners by way of a subclass": `Bus.setMaxListeners(n); console.log(new Bus().getMaxListeners());
        // Before: import { EventEmitter } from "node:events"; class Bus extends EventEmitter {}`,
      "arguments that the build has put in a list": `console.log(Object.prototype.toString.call(calls[n - 2]));
        // Before: const calls = []; function note() { calls.push(arguments); } note(1);`,
      "a field named apply that changes a rest parameter": `class Step { apply = (_, list) => list.push(0); }
        function run(...list) { new Step().apply(null, list); return list.length; }
        console.log(run(n));`,
    }).flatMap(([name, text]) => {
      const [body, before = ""] = text.split("// Before:");
      const source = `${before}\n(n => { ${body} })(process.argv.length);`;
      return [undefined, "closed,parts", "inference"].map(without => [
        `${name}, without ${without}`,
        { source, without },
      ]);
    }),
  ),
  "a place that is copied to what only inherits from an error": {
    source: `const error = Object.create(Error.prototype);
      for (const key of ["line", "code"]) if (process.argv.length && !(key in error)) error[key] = 1;
      console.log(JSON.stringify(error));`,
    without: "closed,parts",
  },
  "a place that is copied to an error without frames": {
    source: `Error.stackTraceLimit = process.argv.length - 2;
      console.log(JSON.stringify(Object.assign(new Error(), { line: 1 })));`,
    without: "closed,parts",
  },
  "a renamed console and another kind of group": {
    source: `const out = console, user = { group: process.argv.length }; out[user.group ? "log" : "warn"](user.group);`,
    needsNoEngine: true,
  },
  "a context that an optional call enters": {
    source: `import { AsyncLocalStorage } from "node:async_hooks";
      const storage = new AsyncLocalStorage();
      async function* steps() { await 0; storage.enterWith?.("inner"); yield; console.log(storage.getStore()); }
      storage.run("outer", async () => { for await (const _ of steps()) console.log(storage.getStore()); });`,
    without: "parts",
  },
  "options that an optional call changes": {
    source: `process.execArgv.push?.("-e"); console.log(require("util").parseArgs({ strict: false }).positionals.length);`,
  },
  "a tracing channel of given channels": {
    source: `const { channel, tracingChannel: trace } = require("diagnostics_channel"), c = channel("a");
      console.log(trace({ start: c, end: c, asyncStart: c, asyncEnd: c, error: c }).start.name);`,
  },
  "arguments that were changed through a variable": {
    source: `const list = process.argv; list.push("--unknown");
      try { require("util").parseArgs({}); } catch (error) { console.log(error.code); }`,
  },
  ...Object.fromEntries(
    [
      `for (const name in settings) process.env[name.trim()] = settings[name]`,
      `Object.assign(Bun.env, settings)`,
      `console.log(require("worker_threads").SHARE_ENV), Object.assign(process.env, settings)`,
      `(target => { for (const name in settings) target[name] = settings[name]; })(process.env)`,
    ].flatMap(load =>
      [undefined, "inference"].map(without => [
        `a time zone after ${load}, without ${without}`,
        {
          source: `const settings = JSON.parse(require("fs").readFileSync("input.json", "utf8"));
            ${load};
            console.log(new Date(0).getHours(), new Date(2020, 0).toISOString());`,
          input: `{ "TZ": "Asia/Tokyo" }`,
          without,
        },
      ]),
    ),
  ),
  "a time zone from a file": {
    source: `for (const [name, value] of JSON.parse(require("fs").readFileSync("input.json", "utf8"))) process.env[name] = value;
      console.log(new Date(0).getHours());`,
    input: `[["TZ", "Asia/Tokyo"]]`,
  },
  "data that is required from the working directory": {
    source: `console.log(require(require("path").resolve("./input.json")));`,
    input: `["changed since the build"]`,
  },
  "data that the program keeps beside itself": {
    source: `const file = require("path").join(__dirname, "input.json");
      require("fs").writeFileSync(file, "[1]"); console.log(require(file));`,
  },
  "growing a renamed memory": {
    source: `const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 5, 1, 1, 109, 2, 0]);
      const { m } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
      console.log(m.grow(process.argv.length), m.buffer.byteLength);`,
  },
  "evaluated text from a file": {
    source: `for (const text of JSON.parse(require("fs").readFileSync("input.json", "utf8"))) console.log(new Function(text.trim())());`,
    input: JSON.stringify([
      `return /(b)/.test("abc") && RegExp.$1`,
      `var o = {}; o[Symbol.split] = () => "own"; return "a".split(o)`,
      `var log = console.log; console.log = () => {}; console.log("hidden"); console.log = log`,
      `var trim = String.prototype.trim; String.prototype.trim = function () { console.log("trims"); return trim.call(this) }; return " a".trim()`,
      `console.group("a"); console.log("b"); console.groupEnd()`,
    ]),
  },
  "an argument that is stored before it is counted": {
    source: `function add() { arguments[arguments.length] = "last"; arguments.length++; console.log(...arguments); }
      function fill() { [arguments[1]] = [0]; arguments[2] ??= 0; console.log(...arguments); }
      add(process.argv.length), fill(process.argv.length);`,
  },
  "a script without an extension": {
    source: `#!/usr/bin/env bun\ncount = require("./input.json").length as number; console.log(count, require.main === module);`,
    entry: "tool",
  },
  "evaluated text in a program in parts": {
    source: `console.log((0, eval)(require("fs").readFileSync("input.json", "utf8")));`,
    input: `JSON.stringify([/b/d.exec("ab").indices[0], JSON.rawJSON("1e999")])`,
    without: "inference",
  },
  "a module that is changed under a computed name": {
    source: `import os from "node:os";
      const name = "node:os  ".slice(0, -process.argv.length);
      process.getBuiltinModule(name).extra = 1;
      console.log(os.extra, process.getBuiltinModule(name) === os);`,
  },
  "errors in the message of an assertion": {
    source: `try { require("assert").deepStrictEqual(new Error("a" + process.argv.length), new Error("b")); }
      catch (error) { console.log(error.message); }`,
  },
  "a replaced method above a class of the engine": {
    source: `import { Readable } from "stream"; import http from "http";
      class Message extends http.IncomingMessage { isPaused() { return super.isPaused(); } }
      const message = new Message();
      Readable.prototype.isPaused = () => "replaced";
      console.log(message.isPaused());`,
  },
  "a server that CommonJS exports": {
    source: `console.debug = () => {};
      module.exports = { unix: process.pid + ".sock", fetch: () => new Response("served") };
      setTimeout(async () => (console.error(await (await fetch("http://a/", module.exports)).text()), process.exit()));`,
  },
  "a file that no static buffer can hold": {
    source: `const fs = require("fs"); fs.truncateSync("input.json", 2 ** 29 + 1); console.log(fs.readFileSync("input.json").length);`,
    without: "closed",
  },
};

test.concurrent.skipIf(!hasTier).each(Object.entries(PROGRAMS))(
  "%s",
  async function check(name, { source, input = "[]", without, entry = "main.js", needsNoEngine }): Promise<void> {
    using directory = tempDir("bun-static-aliases", { [entry]: source, "input.json": "[]" });
    async function run(...cmd: string[]) {
      if (isASAN) cmd.unshift("setarch", "-R");
      await using proc = Bun.spawn({ cmd, cwd: `${directory}`, stderr: "pipe", env: bunEnv });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    const flags = ["--check", ...(without ? ["--without", without] : [])];
    const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", ...flags);
    expect(built).toMatchObject({ exitCode: 0 });
    await Bun.write(`${directory}/input.json`, input);
    const expected = await run(bunExe(), "./" + entry);
    expect(expected).toMatchObject({ exitCode: 0 });
    expect(await run("./main")).toEqual(expected);
    if (needsNoEngine)
      expect((await run("env", "BUN_STATIC_STATS=1", "./main")).stderr).not.toContain("starting the engine");
    if (built.stdout.includes("would start the engine")) await check(name, { source, input, without: "parts", entry });
  },
);
