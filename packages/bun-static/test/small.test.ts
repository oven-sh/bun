// What a small program pays for being compiled in parts. See "Small programs" in DESIGN.md.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cmd: string[], env = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, TZ: "UTC", ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** It has to print what it does in Bun. Returns its statistics. */
async function compareOutput(source: string, ...flags: string[]) {
  using directory = tempDir("bun-static-small", { "main.mjs": source });
  const [main, exe] = [join(`${directory}`, "main.mjs"), join(`${directory}`, "main")];
  const cli = join(import.meta.dir, "../cli.ts");
  expect(await run([process.execPath, cli, main, "-o", exe, "--check", ...flags])).toMatchObject({ exitCode: 0 });
  const [expected, actual] = await Promise.all([run([process.execPath, main]), run([exe], { BUN_STATIC_STATS: "1" })]);
  expect(actual).toMatchObject({ stdout: expected.stdout, exitCode: 0 });
  return actual.stderr;
}
/** The same, without the engine. */
async function compare(source: string, ...flags: string[]) {
  expect(await compareOutput(source, ...flags)).not.toContain("starting the engine");
}

describe.skipIf(!hasTier)("small programs", () => {
  test("which of them need the system library", async () => {
    const [{ needsSystemLibrary }, { systemLibrary }] = [await import("../src/needs"), await import("../src/system")];
    const library = systemLibrary();
    const needy = [
      'const spawn = __module("child_process").spawn;',
      'await import("node:http");',
      "await fetch(url);",
      "const get = options.fetch ?? globalThis.fetch;",
      "class Lines extends TransformStream {}",
      "for await (const chunk of process.stdin);",
      "Bun.hash(text);",
      'var fs2 = __require("fs");\nfs2.open(path, done);',
      'var { open, read } = __require("node:fs");',
      'const open = __module("fs/promises").open;',
      'var fs = __require("fs");\nawait fs.promises.open(path);',
      'var r = __require("fs");\nr.createReadStream(path);',
      "function* get() {\n  const response = yield fetch(url);\n}",
      "if (url) fetch(url).then(function() {});",
      'const file=__module("bun").file;',
      "const bun = globalThis.Bun;\nbun.hash(text);",
      'const e=__module("node:process");e.on("SIGINT", f);',
      'const Emitter=__module("node:events");Emitter.on(e, "a");',
      'process.stdout.on("error", f);',
      'const Storage=__module("node:async_hooks").AsyncLocalStorage;',
      "say(`a ${1} b\x60, /\"/); /* ' */fetch(url);",
      "lines.pipe(process.stdout);",
      'send(__module("node:http"));',
      'const h=__module("node:http");h.get(url, r => h.STATUS_CODES[r.statusCode]);',
      "function get(url, fetch = globalThis.fetch) {}",
      "fs.readdirSync(join(a, b), {\n  recursive: true\n});",
      "Bun.file(path).writer();",
      "Bun.stdout.writer();",
      'console.log("found %j", x);',
    ];
    const modest = [
      'const sleep=__module("node:timers/promises").setTimeout;',
      'const isIP=__module("node:net").isIP;',
      'var { STATUS_CODES } = __require("http");',
      'const tty=__module("node:tty");tty?.WriteStream?.prototype?.hasColors?.();',
      'var c = __require("crypto");\nclass Sign {}\nnew Sign(c.randomBytes(1));',
      `x = [${'"fetch", "Bad Request", { Response: 1 }, '.repeat(3e4)}];`,
      "pipeline(a);".repeat(3e4),
      "// fetch(url)\nsay(`a ${1} fetch it`, /Request/);",
      "class Request {}\nnew Request(1);",
      "function cached(key, fetch) {\n  return fetch(key);\n}",
      'console.log("Usage: fetch <url>", "Error: Request failed");',
      "",
      "process.stdout.write(process.env.HOME + process.argv[2]);\nprocess.exit(0);",
      'var fs = __require("fs");\nfs.readFileSync(path);\nparser.open(tag);',
      'var { Readable } = __require("stream"), { parse } = __require("url");',
      'var events = __require("events");\nthis.events.on("a", f);\nemitter.on("b", g);',
      'throw new Error("Bad Request");',
      "class Cache {\n  async fetch(key) {}\n}\ncache.fetch(1), { fetch: 1 };",
      'typeof Blob === "function" && x instanceof Blob;',
      'url.startsWith("http");',
      "fs.readdirSync(a);\nfs.mkdirSync(b, { recursive: true });",
      "this.options.writer();",
      'console.log("%s is %d", a, b % o);',
    ];
    expect([...needy, ...modest].filter(source => needsSystemLibrary(source, library))).toEqual(needy);
  });

  test.concurrent("a computed require does not need the system library", async () => {
    using directory = tempDir("bun-static-small", {
      "main.cjs": `for (const name of ["./a.cjs", "./b.cjs"]) console.log(require(name));`,
      "a.cjs": "module.exports = 1;",
      "b.cjs": "module.exports = 2;",
    });
    const [main, exe] = [join(`${directory}`, "main.cjs"), join(`${directory}`, "main")];
    const built = await run([process.execPath, join(import.meta.dir, "../cli.ts"), main, "-o", exe]);
    expect(built.stdout).not.toContain("compiled in parts");
    expect(await run([exe])).toMatchObject({ stdout: "1\n2\n", exitCode: 0 });
  });

  test.concurrent.skipIf(isASAN || !!process.env.BUN_STATIC_STRESS)("buffers that are hardly written to", async () => {
    await compare(
      String.raw`import { readFileSync } from "node:fs";
      const size = () => /RssAnon:\s+(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
      const before = size();
      const connections = Array.from({ length: 2000 }, (_, id) => ({ id, room: Buffer.allocUnsafe(1e5).fill(1, 0, 9) }));
      console.log(size() - before < 100, connections.length);`,
      "--without=inference,system",
    );
  });

  test.concurrent("a copy of node:buffer", async () => {
    await compare(
      `import buffer from "node:buffer";
      const copy = {};
      for (const key in buffer) copy[key] = buffer[key];
      console.log(Object.values(copy).filter(value => typeof value === "number").join());`,
      "--without=inference",
    );
  });

  test.concurrent.each(["parts", "closed", "inference,system"])("keys of an HMAC, without %s", async without => {
    await compare(
      `import { createHmac } from "node:crypto";
      for (const name of ["md5", "sha1", "sha224", "sha256", "sha384", "sha512"])
        for (const length of [0, 1, 31, 63, 64, 65, 127, 128, 129, 300]) {
          const bytes = new Uint8Array(length + 3).map((_, n) => 7 * n + process.argv.length);
          console.log(createHmac(name, bytes.subarray(3)).update("text").digest("hex"));
          console.log(createHmac(name, new Uint16Array(length).fill(0x1ff)).digest("hex"));
          console.log(createHmac(name, "é".repeat(length)).update(bytes).digest("hex"));
        }`,
      `--without=${without}`,
    );
  });

  test.concurrent.each(["closed", "inference"])("what a secret key lists, without %s", async without => {
    await compareOutput(
      `import { createSecretKey } from "node:crypto";
      const [short, long] = [1, 2].map(n => createSecretKey("k".repeat(n * process.argv.length)));
      for (const name in short) console.log(name, short[name]);
      console.log(Object.keys(short), Bun.deepMatch({ key: short }, { key: long }));`,
      `--without=${without}`,
    );
  });

  test.concurrent.each(["parts", "closed", "inference,system"])("the setters of a date, without %s", async without => {
    await compare(
      `const show = (date, result) => console.log(result, date.getTime(), date.getHours(), date.getUTCDay(), date.toJSON());
      const lists = [[], [3], [NaN], [1, 2], [1, undefined], [40, -3, 7.5], [1, 2, 3, 4], [1, 2, 3, 4, NaN], [1e15]];
      for (const time of [NaN, 0, -1e13, 1711846800000, 8.64e15].map(time => time * Math.sign(process.argv.length))) {
        ${Object.getOwnPropertyNames(Date.prototype)
          .filter(name => /^set(?!Year)/.test(name))
          .map(
            name => `for (const list of lists) {
              const date = new Date(time);
              show(date, date.${name}(...list));
            }
            {
              const date = new Date(time);
              const loud = n => ({ valueOf: () => (console.log("converts", n), date.setTime(1e9 * n), n) });
              show(date, date.${name}(loud(1), loud(2), "3", loud(4), loud(5)));
              show(date, date.${name}(5));
            }`,
          )
          .join("\n")}
      }`,
      `--without=${without}`,
    );
  });

  test.concurrent.each(["inference,system", "inference"])(
    "literals that only Yarr takes, without %s",
    async without => {
      await compare(
        String.raw`const make = () => [/^\p{RGI_Emoji}$/v, /\p{RGI_Emoji}/gv, /(?<first>(?i:a))(?-i:b)/di, /(?i:a)\/?/y];
      for (const text of ["\u{1f44d}\u{1f3fd}", "a\u{1f1ef}\u{1f1f5}Ab", "A/", ""])
        for (const pattern of make()) {
          const found = pattern.exec(text);
          console.log(JSON.stringify([found, found?.index, found?.groups, found?.indices, pattern.lastIndex]));
          console.log(String(pattern), pattern instanceof RegExp, text.replace(pattern, "<$&>"), text.split(pattern).length);
        }
      console.log(make()[0] === make()[0]);`,
        `--without=${without}`,
      );
    },
  );

  test.concurrent("a member of the system library that the prelude reads", async () => {
    await compareOutput(
      `import { EventEmitter } from "node:events";
      for (const context of [{ a: 1 }, [process.argv.length]])
        try {
          new EventEmitter().emit("error", context);
        } catch (error) {
          console.log(error.code, error.message, error.context === context);
        }`,
      "--without=inference",
    );
  });

  test.concurrent("members that the system library supplies when they are first used", async () => {
    await compare(
      `import fs from "node:fs";
      import os from "node:os";
      import zlib from "node:zlib";
      for (const [name, module] of Object.entries({ fs, os, zlib, "fs/promises": fs.promises }))
        console.log(process.getBuiltinModule(name) === module, process.getBuiltinModule("node:" + name) === module);
      const heir = Object.create(os);
      heir.loadavg = 1;
      os.uptime = 2;
      globalThis.Headers = 3;
      console.log(heir.loadavg, os.loadavg().length, os.uptime, heir.freemem === os.freemem, Headers, Response.name);`,
      "--without=inference",
    );
  });

  test.concurrent.each(["closed", "inference,system", "inference"])("registered symbols, without %s", async without => {
    await compare(
      `import { inspect, promisify } from "node:util";
      const early = Symbol.for("early");
      const find = key => Symbol.for(key.repeat(Math.sign(process.argv.length)));
      console.log(find("early") === early, find("late") === early, Symbol.keyFor(find("late")));
      console.log(find("nodejs.util.inspect.custom") === inspect.custom, find("Symbol.iterator") === Symbol.iterator);
      console.log(find("nodejs.util.promisify.custom") === promisify.custom);`,
      `--without=${without}`,
    );
  });
});
