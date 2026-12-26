// Built-ins that a closed program gets at by other ways than their names.
import assert from "node:assert";
import events from "node:events";
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import tty from "node:tty";
import { below, pick, report } from "../hosts/random.js";

const isWild = process.argv[3] === "wild";
const root = typeof self === "object" ? self : global;
report("global", () => [
  new root.TextEncoder().encode("é"),
  root.btoa("a"),
  new root.URL("http://a/b").pathname,
  root.crypto.randomUUID().length,
  {} instanceof root.Blob,
]);
report("absent", () => [
  `no${below(9)}` in root,
  typeof root[`no${below(9)}`],
  typeof console[`no${below(9)}`],
  typeof root[isWild ? atob("QmxvYg==") : "Map"],
]);
report("computed", () => ["dir", "base"].map(part => path[`${part}name`]("/a/b")));
report("classes", () => [
  {} instanceof fs.ReadStream,
  new Error() instanceof assert.AssertionError,
  builtinModules.includes("fs"),
  process.isBun,
  navigator.platform,
  fs.lchmod,
]);
report("names", () => Object.getOwnPropertyNames(Object.getPrototypeOf([below(9)])));
report("terminal", () => [
  process.stdout.hasColors?.(),
  process.stdin.isTTY,
  process.send,
  tty.WriteStream.prototype.hasColors(),
  tty.WriteStream.prototype.hasColors(256, { TERM: "xterm-256color" }),
]);
report("tags", () => [root, process, console, path, crypto, performance].map(x => Object.prototype.toString.call(x)));
const [like, list] = [{ 0: below(9), 2: 3, length: 3 }, Array.prototype];
report("borrowed", () => [
  list.some.call(like, x => x > 4),
  list.every.call(like, x => x),
  list.find.call(like, x => !x),
  list.includes.call(like),
  list.reduce.call(like, (a, b) => a + b),
  list.concat.call(like, [1]),
  list.concat.call("a", 1),
]);
console.log(
  await Promise.try(x => x + 1, below(9)),
  new Uint8Array(await crypto.subtle.digest("SHA-1", Buffer.of(1)))[0],
);
process.stdout.write(Buffer.from("bytes\n"));
process.stdout.write("é\n", "utf8");
const late = (await import("node:path")).join("a", "b");
const { tmpdir } = await import("os");
const util = await import("node:util");
report("imports", () => [late, tmpdir(), util.format("%d", 1.5)]);
const [segments, weak] = [new Intl.Segmenter().segment(`a👩🏿\r\n${below(9)}`), new WeakMap()];
report("segments", () => [-1, 0, 1, 4, 6, 7, 8, NaN].map(at => segments.containing(at)));
report("weak", () => [
  weak.getOrInsert(like, 1),
  weak.getOrInsert(like, 2),
  weak.getOrInsertComputed(weak, key => key === weak),
]);
report("no maker", () => weak.getOrInsertComputed(like));
report("write", () => Buffer.alloc(3).write("é", undefined, undefined, undefined));
const emitter = new events().on("a", report);
report("events", () => [
  events.listenerCount(emitter, "a"),
  events.getEventListeners(emitter, "b"),
  Array[Symbol.species] === Array,
]);
const wrapped = new String(`a${below(9)}`);
report("wrapper", () => [
  wrapped,
  wrapped.length,
  wrapped[1],
  2 in wrapped,
  Object.keys(wrapped),
  wrapped + 1,
  wrapped instanceof String,
]);
for (let i = 0; i < 200; i++) {
  const chunks = [0, 1, 2].map(() =>
    Buffer.from(Array.from({ length: below(6) }, () => pick(97, 0, 0xd8, 0xdc, 0xff, 0xfe, 128 + below(32)))),
  );
  const [web, node] = [
    new TextDecoder(pick("latin1", "utf-16le")),
    new StringDecoder(pick("base64", "ascii", "UTF-8")),
  ];
  report(`web ${chunks.map(chunk => chunk.toString("hex"))}`, () => [
    web.encoding,
    chunks.map((chunk, n) => web.decode(chunk, { stream: n < 2 })),
    web.decode(chunks[0]),
  ]);
  report("node", () => [node.encoding, chunks.map(chunk => node.write(chunk)), node.end()]);
}
if (isWild) {
  const [data, bytes] = [Bun.YAML.parse("list: [{ a: 1 }, { a: x }, { a: [2] }, { b: 3 }]"), Bun.allocUnsafe(4)];
  for (let i = 0; i < 9; i++) {
    bytes[i % 5] = pick(-1.5, 300, NaN, 1e10);
    report("engine", () => [data.list.length, data.list[i % 5]?.a, data.list[0] === data.list[i & 1], bytes[i % 5]]);
    data.list[0].a = i;
    const words = new BigInt64Array(2);
    words[i % 3] = BigInt(-i) ** 29n;
    report("lists", () => [
      [...data.list],
      `${[words[i % 3], new BigUint64Array(words.buffer)[0]]}`,
      Array.isArray(data),
      Bun.peek("a".repeat(2000 + i)).length,
    ]);
  }
}
console.log((await import("node:events")).once.length);
