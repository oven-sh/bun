// What the build decides from the spelling of a program has to hold for other spellings, and for text that it never sees.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

type Program = { source: string; input?: string; without?: string; entry?: string; warning?: string };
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
  "a tracing channel of given channels": {
    source: `const { channel, tracingChannel: trace } = require("diagnostics_channel"), c = channel("a");
      console.log(trace({ start: c, end: c, asyncStart: c, asyncEnd: c, error: c }).start.name);`,
  },
  "arguments that were changed through a variable": {
    source: `const list = process.argv; list.push("--unknown");
      try { require("util").parseArgs({}); } catch (error) { console.log(error.code); }`,
  },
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
      `var trim = String.prototype.trim; String.prototype.trim = function () { return trim.call(this) }; return " a".trim()`,
      `console.group("a"); console.log("b"); console.groupEnd()`,
    ]),
    warning: "warn: statically compiled code does not see what code from a string has done to String.prototype.trim\n",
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
  async function check(name, { source, input = "[]", without, entry = "main.js", warning = "" }): Promise<void> {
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
    expect(await run("./main")).toEqual({ ...expected, stderr: expected.stderr + warning });
    if (built.stdout.includes("would start the engine"))
      await check(name, { source, input, without: "parts", entry, warning });
  },
);
