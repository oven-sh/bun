// Gives many ropes to each built-in function that reflection finds, in each way that it might take them. It is for BUN_STATIC_READS.
// It lists the cases in the file that it is given. With one of those as a second argument, it runs no other.

import { Database } from "bun:sqlite";
import assert from "node:assert";
import buffer from "node:buffer";
import { Console } from "node:console";
import crypto from "node:crypto";
import events from "node:events";
import { openSync, writeSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import querystring from "node:querystring";
import stream from "node:stream";
import { StringDecoder } from "node:string_decoder";
import url from "node:url";
import util from "node:util";
import v8 from "node:v8";
import vm from "node:vm";
import zlib from "node:zlib";

process.on("uncaughtException", () => {}).on("unhandledRejection", () => {});
const N = 20;
const rope = n => (1e8 + n + "-").repeat(110);
const ropes = () => Array.from({ length: N }, (_, n) => rope((n * 7) % N));
const record = t => Object.fromEntries(t.map((s, n) => ["k" + n, s]));
const pick = (o, names) => Object.fromEntries(names.split(/\s+/).map(name => [name, o[name]]));
const sink = () => new stream.Writable({ write: (chunk, encoding, done) => done() });

/** Each makes a receiver from a list of ropes. */
const samples = {
  array: t => t,
  sparse: t => (delete t[3], t),
  named: t => Object.assign(t, { x: 1 }),
  string: () => rope(99),
  short: () => "a-b-".repeat(30),
  number: () => 5,
  bigint: () => 5n,
  regexp: () => /-x|1/,
  global: () => /\d/g,
  map: () => new Map([[rope(77), 1]]),
  set: () => new Set([rope(77)]),
  filled: t => new Map(t.entries()),
  weak: () => new WeakMap(),
  iterator: t => t.values(),
  date: () => new Date(0),
  bytes: () => new Uint8Array(N),
  doubles: () => new Float64Array(N),
  buffer: () => Buffer.alloc(2000),
  view: () => new DataView(new ArrayBuffer(16)),
  object: record,
  error: () => new Error(rope(1)),
  fn: () => parseFloat,
  promise: () => Promise.resolve(rope(1)),
  url: () => new URL("http://a/b"),
  params: () => new URLSearchParams("a=1"),
  headers: () => new Headers(),
  form: () => new FormData(),
  encoder: () => new TextEncoder(),
  decoder: () => new TextDecoder(),
  collator: () => new Intl.Collator(),
  segmenter: () => new Intl.Segmenter(),
  list: () => new Intl.ListFormat(),
  numbers: () => new Intl.NumberFormat(),
  hash: () => crypto.createHash("sha1"),
  hmac: () => crypto.createHmac("sha1", "k"),
  hasher: () => new Bun.CryptoHasher("sha1"),
  glob: () => new Bun.Glob("*a"),
  emitter: () => new events().on(rope(0), Number),
  target: () => new EventTarget(),
  strings: () => new StringDecoder(),
  sink,
  console: () => new Console(sink()),
  through: () => new stream.PassThrough(),
  arrays: () => new Bun.ArrayBufferSink(),
  cookies: () => new Bun.CookieMap(),
  message: () => new http.OutgoingMessage(),
  query: () => new Database(":memory:").query("select " + Array(N).fill("length(?)")),
};
const spaces = {
  Object,
  Array,
  String,
  Number,
  BigInt,
  Symbol,
  Math,
  JSON,
  Reflect,
  Date,
  RegExp,
  Map,
  Set,
  Promise,
  Iterator,
  Error,
  Uint8Array,
  Float64Array,
  BigInt64Array,
  ArrayBuffer,
  Buffer,
  URL,
  Response,
  Intl,
  util,
  types: util.types,
  path,
  win32: path.win32,
  buffer,
  querystring,
  url: { ...url },
  assert,
  events,
  Readable: pick(stream.Readable, "from"),
  crypto: pick(crypto, "hash createHash createHmac createSecretKey timingSafeEqual"),
  zlib: pick(zlib, "crc32 deflateSync gzipSync inflateSync"),
  v8: pick(v8, "serialize"),
  http: pick(http, "validateHeaderName validateHeaderValue"),
  vm: pick(vm, "createContext"),
  Bun: pick(
    Bun,
    "deepEquals deepMatch escapeHTML hash inspect stringWidth stripANSI wrapAnsi sliceAnsi color gzipSync deflateSync pathToFileURL fileURLToPath concatArrayBuffers indexOfLine peek sha CookieMap Cookie Glob",
  ),
  hashes: Bun.hash,
  inspect: Bun.inspect,
  semver: Bun.semver,
  YAML: Bun.YAML,
  TOML: Bun.TOML,
  JSON5: Bun.JSON5,
  JSONL: Bun.JSONL,
  globalThis: pick(
    globalThis,
    `Object Array String Number Boolean BigInt Symbol Date RegExp Map Set WeakMap WeakSet
    Error AggregateError Uint8Array Float64Array BigInt64Array ArrayBuffer URL URLSearchParams
    Headers Request Response Blob File Event CustomEvent DOMException TextDecoder Proxy
    parseInt parseFloat isNaN isFinite escape unescape encodeURI encodeURIComponent decodeURI
    decodeURIComponent atob btoa structuredClone`,
  ),
};

function attempt(f) {
  try {
    return f();
  } catch {}
}
/** Some readers only flatten what they have seen before. */
const often = (x, f) => [x, x, x, x].map(x => f(x));
const sum = t => t.reduce((a, b) => a + b);
const uncurried = f => Function.prototype.call.bind(f);
/** Each takes a function, its receiver and a list of ropes. */
const uses = {
  none: (f, o) => f.call(o),
  other: (f, o) => f.call(o, rope(98)),
  from: (f, o) => f.call(o, rope(98), 1),
  back: (f, o) => f.call(o, rope(98), -1),
  list: (f, o, t) => f.call(o, t),
  spread: (f, o, t) => f.apply(o, t),
  format: (f, o, t) => f.call(o, "%s%d%j%o".repeat(N / 4), ...t),
  pairs: (f, o, t) =>
    f.call(
      o,
      t.map(s => [s, "1"]),
    ),
  values: (f, o, t) =>
    f.call(
      o,
      t.map((s, n) => ["k" + n, s]),
    ),
  record: (f, o, t) => f.call(o, record(t)),
  nested: (f, o, t) =>
    f.call(
      o,
      t.map(s => ({ s })),
    ),
  deep: (f, o, t) =>
    f.call(
      o,
      t.reduce((next, s) => ({ s, next }), {}),
    ),
  table: (f, o, t) => f.call(o, new Map(t.entries())),
  steps: (f, o, t) => f.call(o, t.values()),
  cursor: (f, o, t) => f.call(o, new Map(t.entries()).values()),
  twins: (f, o, t) => f.call(o, t, ropes()),
  records: (f, o, t) => f.call(o, record(t), record(ropes())),
  tables: (f, o, t) => f.call(o, new Map(t.entries()), new Map(ropes().entries())),
  second: (f, o, t) => f.call(o, { a: 1 }, t),
  options: (f, o, t) => f.call(o, "http://a/", { headers: record(t) }),
  raw: (f, o, t) => f.call(o, { raw: t }, ...ropes()),
  number: (f, o) => f.call(o, Number),
  nan: (f, o) => f.call(o, isNaN),
  finite: (f, o) => f.call(o, isFinite),
  is: (f, o) => f.call(o, Object.is),
  int: (f, o) => f.call(o, parseInt),
  max: (f, o) => f.call(o, Math.max),
  mapped: (f, o, t) => f.call(o, t, Number),
  keyed: (f, o, t) => f.call(o, t, String),
  popped: (f, o, t) => f.call(o, t.pop.bind(t)),
  replaced: (f, o, t) => f.call(o, /-/g, t.pop.bind(t)),
  returned: (f, o, t) => f.call(o, () => t.pop()),
  replacer: (f, o, t) => f.call(o, /-/g, () => t.pop()),
  plainReplacer: (f, o, t) => f.call(o, "-", () => t.pop()),
  by: (f, o, t) => f.call(o, t, s => s),
  length: (f, o, t) => f.call(o, { length: N }, () => t.pop()),
  map: (f, o, t) => t.map(f, o),
  bound: (f, o, t) => t.forEach(f.bind(o, rope(98))),
  method: (f, o, t) => t.map(uncurried(f)),
  sort: (f, o, t) => t.sort(f.bind(o)),
  order: (f, o, t) => t.sort(uncurried(f)),
  mapper: (f, o, t) => Array.from(t, f, o),

  each: (f, o, t) => t.map(s => attempt(() => f.call(o, s))),
  own: (f, o, t) => t.map(s => attempt(() => f.call(s, "#"))),
  last: (f, o, t) => t.map(s => attempt(() => f.call(o, "a", s))),
  whole: (f, o, t) => often(sum(t), s => f.call(o, s)),
  within: (f, o, t) => often(sum(t), s => f.call(s, "#")),
  again: (f, o, t) => often(t, t => f.call(o, t)),
  then: (f, o, t) => Promise.allSettled(t.map(s => Promise.resolve(s).then(f.bind(o)))),
};

// These would affect the cases that follow, or take long with the characters of a string.
const SKIPPED =
  /^(constructor|debug.*|deprecate|setTraceSigInt|__.*|setMaxListeners|pipe|wrap|init|time.*|countReset|.*Descriptors)$/;
function methodsOf(o) {
  const keys = new Set();
  for (let at = Object(o); at && at !== Object.prototype; at = Object.getPrototypeOf(at))
    for (const key of Reflect.ownKeys(at)) keys.add(key);
  const isMethod = key => typeof o[key] === "function" && (o === parseFloat || o[key] !== Function.prototype[key]);
  return [...keys].filter(key => !SKIPPED.test(String(key)) && attempt(() => isMethod(key)));
}

const log = openSync(process.argv[2], "w");
for (const name in spaces) samples["the " + name] = () => spaces[name];
for (const [name, sample] of Object.entries(samples))
  for (const key of methodsOf(sample([])))
    for (const prefix of typeof key === "string" && /^[A-Z]/.test(key) ? ["", "new "] : [""])
      for (const [way, use] of Object.entries(uses)) {
        const label = `${prefix}${String(key)} of ${name}: ${way}`;
        if (label !== (process.argv[3] ?? label)) continue;
        writeSync(log, label + "\n");
        const o = sample(sample.length && ropes()),
          f = o[key];
        const result = attempt(() => use(prefix ? (...all) => new f(...all) : f, o, ropes()));
        if (result instanceof Iterator) attempt(() => result.toArray());
        if (result instanceof Promise) await new Promise(done => setImmediate(done));
      }
writeSync(log, "done\n");
process.exit();
