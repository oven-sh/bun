// A script ties something to an object of each kind, or to a member of it, and later looks whether that is still there.
// Not all of that works as in Bun. But the answers must be the same whether or not there is a collection in between.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createSecretKey } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { MIMEType } from "node:util";
import { collect } from "./collect.mjs";

/** How to make one, and its members. */
const KINDS = {
  url: [() => new URL("http://a/?x=1"), "searchParams"],
  query: [() => new URLSearchParams("a=1")],
  request: [
    () => new Request("http://a/", { method: "POST", body: "x", headers: { a: "1" } }),
    "headers",
    "body",
    "signal",
  ],
  response: [() => new Response("x", { headers: { a: "1" } }), "headers", "body"],
  headers: [() => new Headers({ a: "1" })],
  abort: [() => new AbortController(), "signal"],
  aborted: [() => AbortSignal.abort(), "reason"],
  transform: [() => new TransformStream(), "readable", "writable"],
  encoderStream: [() => new TextEncoderStream(), "readable", "writable"],
  readable: [() => new ReadableStream()],
  reader: [() => new ReadableStream().getReader(), "closed"],
  writer: [() => new WritableStream().getWriter(), "closed", "ready"],
  view: [() => new Uint8Array(8), "buffer"],
  large: [() => new Uint8Array(40000), "buffer"],
  floats: [() => new Float64Array(8), "buffer"],
  part: [() => new Uint8Array(80).subarray(8, 16), "buffer"],
  nodeBuffer: [() => Buffer.alloc(8), "buffer"],
  dataView: [() => new DataView(new ArrayBuffer(8)), "buffer"],
  shared: [() => new Int32Array(new SharedArrayBuffer(8)), "buffer"],
  resizable: [() => new Uint8Array(new ArrayBuffer(8, { maxByteLength: 16 })), "buffer"],
  empty: [() => new Uint8Array(0), "buffer"],
  detached: [
    () => {
      const v = new Uint8Array(4);
      v.buffer.transfer();
      return v;
    },
    "buffer",
  ],
  memory: [() => new WebAssembly.Memory({ initial: 1 }), "buffer"],
  fn: [() => function () {}, "prototype"],
  cls: [
    () =>
      class {
        m() {}
      },
    "prototype",
  ],
  sub: [() => new (class {})(), "__proto__", "constructor"],
  gen: [() => function* () {}, "prototype"],
  generator: [() => (function* () {})(), "__proto__"],
  bound: [() => (() => 1).bind(null)],
  arrow: [() => () => 1],
  getter: [
    () =>
      Object.getOwnPropertyDescriptor(
        {
          get a() {
            return 1;
          },
        },
        "a",
      ),
    "get",
  ],
  args: [
    () =>
      (function () {
        return arguments;
      })([1]),
    "0",
  ],
  error: [() => new Error("e", { cause: {} }), "cause"],
  aggregate: [() => new AggregateError([1]), "errors"],
  dom: [() => new DOMException("a")],
  match: [() => /(?<a>a)/d.exec("a"), "groups", "indices"],
  pattern: [() => /a/g],
  date: [() => new Date(5)],
  boxed: [() => Object(5)],
  text: [() => Object("abc")],
  symbol: [() => Object(Symbol())],
  big: [() => Object(5n)],
  map: [() => new Map()],
  set: [() => new Set()],
  weakMap: [() => new WeakMap()],
  ref: [() => new WeakRef(globalThis)],
  iterator: [() => [1].values()],
  list: [() => [[]], "0"],
  frozen: [() => Object.freeze({ a: {} }), "a"],
  bare: [() => Object.create(null)],
  proxy: [() => new Proxy({ a: {} }, {}), "a"],
  callableProxy: [() => new Proxy(function () {}, {}), "prototype"],
  pending: [() => new Promise(() => {})],
  settled: [() => Promise.resolve({})],
  event: [() => new CustomEvent("a", { detail: {} }), "detail"],
  message: [() => new MessageEvent("a", { data: {} }), "data", "ports"],
  target: [() => new EventTarget()],
  channel: [() => new MessageChannel(), "port1"],
  blob: [() => new Blob(["a"])],
  file: [() => new File(["a"], "n")],
  bunFile: [() => Bun.file("a")],
  form: [() => new FormData()],
  decoder: [() => new TextDecoder()],
  encoder: [() => new TextEncoder()],
  timer: [() => setTimeout(() => {}, 1e6).unref(), "_onTimeout"],
  ended: [() => setTimeout(() => {}, 0)],
  immediate: [() => setImmediate(() => {})],
  emitter: [() => new EventEmitter(), "_events"],
  nodeStream: [() => new Readable(), "_readableState"],
  hash: [() => createHash("md5")],
  key: [() => createSecretKey(Buffer.alloc(4))],
  strings: [() => new StringDecoder()],
  stats: [() => fs.statSync(process.execPath), "mtime"],
  storage: [() => new AsyncLocalStorage()],
  mime: [() => new MIMEType("a/b;c=d"), "params"],
  intl: [() => new Intl.NumberFormat(), "format"],
  collator: [() => new Intl.Collator(), "compare"],
  hasher: [() => new Bun.CryptoHasher("md5")],
};

// Each way ties something to an object, and returns the test for that.
const [ways, tie] = (0, eval)(`/* bun:jsc */ {
  const at = (o, key) => (key ? o[key] : o);
  class Stamp extends class { constructor(o) { return o; } } { #x; static has(o) { return #x in o; } }
  const [set, map, symbol, registry] = [new WeakSet(), new WeakMap(), Symbol(), new FinalizationRegistry(() => {})];
  const ways = {
    strong: o => x => x === o,
    set: o => (set.add(o), x => set.has(x)),
    map: o => (map.set(o, [o]), x => map.get(x)?.[0] === x),
    ref: o => ((o = new WeakRef(o)), x => o.deref() === x),
    token: o => (registry.register(globalThis, 1, o), x => registry.unregister(x)),
    field: o => (new Stamp(o), Stamp.has),
    property: o => ((o.p = 1), x => x.p === 1),
    symbol: o => ((o[symbol] = 1), x => x[symbol] === 1),
    element: o => ((o[7] = 1), x => x[7] === 1),
    accessor: o => (Object.defineProperty(o, "h", { get: Date }), x => "h" in x),
    name: o => (Object.defineProperty(o, "name", { value: "z" }), x => x.name === "z"),
    deleted: o => (delete o.length, delete o.stack, x => [Object.hasOwn(x, "length"), Object.hasOwn(x, "stack")].join()),
    prototype: o => (Object.setPrototypeOf(o, { __proto__: Object.getPrototypeOf(o), q: 1 }), x => x.q === 1),
    closed: o => (Object.preventExtensions(o), x => !Object.isExtensible(x)),
    frozen: o => (Object.freeze(o), Object.isFrozen),
    parent: o => ((o = Object.create(o)), x => Object.getPrototypeOf(o) === x),
    change(o) {
      o.append?.("e", "1"), o.setTime?.(9), o.compile?.("b"), o.exec?.("ab"), o.fill?.(3), o.transfer?.();
      o.decode?.(new Uint8Array([0xe3]), { stream: true });
      return x => [x.append && x.get("e"), x.getTime?.(), x.source, x.lastIndex, x.fill && x[0], x.detached, x.decode?.()].join();
    },
  };
  const withKey = test => (x, key) => test(at(x, key));
  [Object.keys(ways), (way, o, key) => withKey(ways[way](at(o, key)))];
}${" ".repeat(process.argv.length)}`);

/** Who reads the member first, what the program keeps, and who reads the member of that in the end. */
const FORMS = [
  (way, o, key) => ({ test: tie(way, o, key), kept: o, theirs: key }),
  (way, o, key) => ({ test: tie(way, o, key), kept: o, ours: key }),
  (way, o, key) => ({ test: tie(way, o, key), kept: o[key] }),
  (way, o, key) => ({ kept: o[key], test: tie(way, o, key) }),
  (way, o, key) => ({ test: tie(way, o[key]), kept: o, theirs: key }),
  (way, o, key) => ({ test: tie(way, o[key]), kept: o, ours: key }),
  (way, o, key) => ({ test: tie(way, o[key]), kept: o[key] }),
];
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.message;
  }
}
for (const [kind, [make, ...keys]] of Object.entries(KINDS)) {
  const cases = [];
  for (const way of ways)
    for (const key of ["", ...keys])
      for (const [n, form] of FORMS.entries())
        if (key || !n) cases.push([`${kind}.${key} ${way} ${n}`, attempt(() => form(way, make(), key))]);
  await collect();
  for (const [name, made] of cases) {
    const { test, kept, ours, theirs } = made;
    console.log(name, test ? attempt(() => test(ours ? kept[ours] : kept, theirs)) : made);
  }
}
process.exit();
