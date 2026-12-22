const said = [];
const kind = v =>
  v === null
    ? "null"
    : typeof v !== "object" && typeof v !== "function"
      ? typeof v
      : Object.prototype.toString.call(v).slice(8, -1) + ":" + (v.constructor?.name ?? "none");
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Buffer } from "node:buffer";
import util from "node:util";
import crypto from "node:crypto";
import zlib from "node:zlib";
for (let turn = 0; turn < 30; turn++) {
  said.length = 0;
  said.push(
    kind(Buffer.from("ab")),
    kind(Buffer.alloc(2)),
    kind(Buffer.allocUnsafe(2)),
    kind(Buffer.concat([Buffer.from("a")])),
    kind(Buffer.from("ab").subarray(1)),
    kind(Buffer.from("ab").slice(1)),
    kind(Buffer.from("ab").toJSON()),
    kind(Buffer.from("ab").buffer),
    kind(Buffer.from("ab").entries()),
    kind(new TextEncoder().encode("a")),
    kind(new TextEncoder().encodeInto("a", new Uint8Array(2))),
    kind(new TextDecoder().decode(new Uint8Array(1))),
    kind(new Blob(["a"])),
    kind(new Blob(["a"]).slice(0)),
    kind(new File(["a"], "f")),
    kind(new URL("http://a/b?c=1")),
    kind(new URL("http://a/b?c=1").searchParams),
    kind(new URLSearchParams("a=1").entries()),
    kind(new Headers({ a: "1" })),
    kind(new Headers({ a: "1" }).entries()),
    kind(new Request("http://a/")),
    kind(new Response("x")),
    kind(new Response("x").headers),
    kind(new Response("x").clone()),
    kind(Response.json({})),
    kind(new FormData()),
    kind(new AbortController().signal),
    kind(AbortSignal.abort().reason),
    kind(new Event("e")),
    kind(new EventTarget()),
    kind(new MessageChannel().port1),
    kind(performance.now()),
    kind(performance.mark("m")),
    kind(performance.getEntries()),
    kind(new ReadableStream()),
    kind(new ReadableStream().getReader()),
    kind(new WritableStream()),
    kind(new TransformStream().readable),
    kind(crypto.randomBytes(2)),
    kind(crypto.createHash("sha1")),
    kind(crypto.createHash("sha1").update("a").digest()),
    kind(crypto.getRandomValues(new Uint8Array(1))),
    kind(crypto.randomUUID()),
    kind(zlib.gzipSync("a")),
    kind(zlib.gunzipSync(zlib.gzipSync("a"))),
  );
  said.push(
    kind(fs.statSync("/")),
    kind(fs.statSync("/", { bigint: true })),
    kind(fs.statSync("/nowhere-at-all", { throwIfNoEntry: false })),
    kind(fs.readdirSync("/")),
    kind(fs.readdirSync("/", { withFileTypes: true })[0]),
    kind(fs.readdirSync("/", { encoding: "buffer" })[0]),
    kind(fs.realpathSync("/")),
    kind(fs.realpathSync("/", "buffer")),
    kind(fs.existsSync("/")),
    kind(fs.statSync("/").mtime),
    kind(path.parse("/a/b.c")),
    kind(os.cpus()),
    kind(os.userInfo()),
    kind(os.networkInterfaces()),
    kind(util.inspect({})),
    kind(util.types.isDate(new Date())),
    kind(util.parseArgs({ args: [] })),
    kind(process.hrtime()),
    kind(process.hrtime.bigint()),
    kind(process.memoryUsage()),
    kind(process.cpuUsage()),
    kind(process.versions),
    kind(Bun.version),
    kind(Bun.file("/nowhere")),
    kind(Bun.hash("a")),
    kind(Bun.nanoseconds()),
    kind(Bun.inspect({})),
    kind(Bun.deepEquals(1, 1)),
    kind(Bun.escapeHTML("<")),
    kind(Bun.stringWidth("a")),
    kind(Bun.pathToFileURL("/a")),
    kind(Bun.fileURLToPath("file:///a")),
    kind(new Bun.Glob("*")),
    kind(new Bun.CryptoHasher("sha1")),
    kind(Bun.gzipSync("a")),
    kind(Bun.concatArrayBuffers([new ArrayBuffer(1)])),
    kind(Bun.concatArrayBuffers([new ArrayBuffer(1)], Infinity, true)),
    kind(Bun.which("sh")),
    kind(Bun.which("no-such-program-at-all")),
    kind(Bun.env),
    kind(Bun.argv),
    kind(Bun.semver.satisfies("1.0.0", "*")),
    kind(Bun.TOML.parse("a=1")),
    kind(Bun.color("red", "[rgb]")),
    kind(Bun.color("red", "{rgb}")),
    kind(Bun.color("red", "number")),
    kind(Bun.color("nothing", "css")),
  );
}
console.log(said.join(" "));
