// The library has patterns where Bun has native code. Their matches must not show in RegExp.$1.
// It needs no engine.
// Also with inference.
import { Database } from "bun:sqlite";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { inspect, parseArgs } from "node:util";

const state = () => [RegExp.$1, RegExp.$2, RegExp.lastParen, RegExp.leftContext, RegExp.lastMatch, RegExp.rightContext];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async request => new Response(await request.text(), { headers: { "keep-alive": "timeout=5" } }),
});
const uses = {
  request: () => new Request("http://a/", { method: "patch" }).method,
  blob: () => new Blob(["a"], { type: "text/é" }).type,
  encoding: () => fs.readFileSync("/dev/null", "LATIN1"),
  digest: async () => (await crypto.subtle.digest("SHA-256", new Uint8Array(1))).byteLength,
  query: () => new Database(":memory:").query("SELECT $a AS B").get({ $a: 1 }),
  cookie: () => Bun.Cookie.parse("a=b; Max-Age=012; Domain=A.b").toString(),
  yaml: () => Bun.YAML.stringify({ a: 'b\n"c' }),
  path: () => path.win32.isAbsolute("c:\\a"),
  domain: () => url.domainToASCII("A.b"),
  processors: () => typeof os.cpus()[0].times.user,
  locale: () => new Intl.Collator("de-u-kn").compare("2", "10"),
  fetch: async () => (await fetch(server.url, { method: "POST", body: "a" })).text(),
  module: () => http.STATUS_CODES[200],
  async form() {
    const form = new FormData();
    form.append('a\n"', "b\nc");
    return (await new Response(form).text()).split("\r\n").slice(1, 5);
  },
  arguments() {
    process.execArgv.push("-e");
    parseArgs({ strict: false });
    return process.execArgv.pop();
  },
};
for (const padding of ["", "あ", "-".repeat(1000)])
  for (const name in uses) {
    /(q)(x)?(r)/.test(`${padding}<qr>${name}`);
    const before = state().join();
    const result = await uses[name]();
    console.log(name, JSON.stringify(result), state().join() === before);
  }
await server.stop(true);

// The program's own literal counts, also if the library has the same one.
console.log(/^\d+$/.test("12"), RegExp.lastMatch);
console.log("a \t b".split(/\s+/).join(), JSON.stringify(RegExp.lastMatch));

// So does what it matches when the library calls it, and it sees its earlier match there.
/(first)/.test("first");
const domain = { toString: () => (console.log(RegExp.$1), /(second)/.test("second"), "a.b") };
console.log(new Bun.Cookie("a", "b", { domain }).domain, RegExp.$1);

// Bun's own modules do change it.
console.log(inspect({ name: 1 }), RegExp.lastMatch);
