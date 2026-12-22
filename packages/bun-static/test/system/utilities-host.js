import { isAscii, isUtf8 } from "node:buffer";
import { createHash, createHmac, hash, randomInt } from "node:crypto";
import path from "node:path";
import { format, inspect, isDeepStrictEqual, promisify, stripVTControlCharacters, types } from "node:util";
import { isContext } from "node:vm";
import { checkpoint, log } from "./common.js";

let seed = process.argv.length;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[random(list.length)];
const joined = (list, most) => Array.from({ length: random(most) }, () => pick(list)).join("");
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return `${error.name}: ${error.message}`;
  }
}
const hasEngine = !!process.env.ENGINE_AT;
const running = [createHash("SHA256").update("x".repeat(1e5)), createHmac("sha1", "key").update("x".repeat(1e5))];
log(performance.mark("first", { startTime: 2, detail: { a: 1 } }) instanceof PerformanceMark);
checkpoint();

performance.mark("second", { startTime: 5 });
log(
  performance.measure("both", "first", "second"),
  performance.measure("part", { end: "second", duration: 1 }).startTime,
);
log(
  performance.getEntriesByType("mark"),
  performance.clearMarks("first"),
  performance.getEntries().map(e => e.name),
);
log(performance.mark("now").startTime <= performance.now(), performance.getEntriesByName("now", "mark").length);

// Text and hashes
const PIECES = ["one ", "Two", "\n", "\x1b[31m", "\x1b[0m", "é", "±", "語", "👍🏽", "  ", "\ud800"];
const flag = () => pick([true, false, undefined]);
for (let n = 0; n < 200; n++) {
  const [text, other, name] = [joined(PIECES, 12), joined(PIECES, 12), pick(Object.keys(Bun.hash))];
  log(
    Bun.stringWidth(text),
    Bun.stringWidth(text, { ambiguousIsNarrow: flag(), countAnsiEscapeCodes: flag(), perCodePoint: flag() }),
    Bun.stripANSI(text),
    stripVTControlCharacters(text),
  );
  log(
    Bun.wrapAnsi(text, pick([0, 3, 7.5, Infinity, undefined]), { hard: flag(), trim: flag(), wordWrap: flag() }),
    Bun.sliceAnsi(text, random(9) - 3, pick([5, -1, undefined]), pick(["…", false, undefined, { ellipsis: "." }])),
  );
  log(
    name,
    Bun.hash(text),
    Bun.hash[name](
      pick([text, Buffer.from(text), new Int32Array([n]).buffer]),
      pick([undefined, 7, -1, 2 ** 40, 2n ** 63n + 1n]),
    ),
  );
  log(
    Bun.diff[pick(["lines", "words", "chars", "hunks"])](
      text + other,
      other + text,
      pick([undefined, { maxEditLength: 3 }, { context: 0, ignoreCase: true, ignoreWhitespace: true }]),
    ),
  );
  const bytes = Buffer.from(text).subarray(random(2));
  log(
    isUtf8(bytes),
    isAscii(bytes),
    bytes.compare(Buffer.from(other + "ab"), 0, 2, 0, bytes.length >> 1),
    bytes.toString("ascii"),
    bytes.toString("HEX"),
  );
  log(
    bytes[pick(["indexOf", "lastIndexOf", "includes"])](
      pick(["n", 10, "é"]),
      random(80) - 40,
      pick([undefined, "latin1"]),
    ),
    Buffer.alloc(7, text + "."),
    bytes.copy(Buffer.alloc(4), random(6), 0, 99),
  );
  const digits = joined(["ab", "0", "F", "\n", " ", "-", "/", "*"], 9) + pick(["", "=", "==\n"]);
  log(
    digits,
    ["hex", "base64", "base64url", "UTF8"].map(encoding => [
      Buffer.from(digits, encoding).toString("hex"),
      Buffer.byteLength(digits, encoding),
    ]),
  );
}
log(
  running[0].copy().update("a").digest("hex"),
  running[0].copy().digest("hex"),
  hash("md5", "a"),
  Bun.SHA256.hash("a", "base64"),
  Bun.SHA256.hash(Buffer.from("a")),
);
for (const each of running) log(hasEngine ? each.update("a").end("b").read() : each.digest("hex"));
log(
  [...new Set(Array.from({ length: 999 }, () => randomInt(-1, 3)))].sort(),
  randomInt(1),
  Buffer.isEncoding("Hex"),
  Buffer.isEncoding("no"),
  Buffer.byteLength(new ArrayBuffer(3)),
);
const VERSIONS = ["1.2.3", "1.2.3-b.1", "v2", "^1.0", "no", "é", ">=1.2.3-a <2 || 3"];
for (const a of VERSIONS) log(VERSIONS.map(b => [attempt(() => Bun.semver.order(a, b)), Bun.semver.satisfies(a, b)]));

// Paths
const { win32 } = path;
for (let n = 0; n < 200; n++) {
  const [a, b] = [0, 1].map(() => joined(["/", "\\", "a", "..", ".x", "C:", "é"], 7));
  const [full, plain] = [pick(["c:\\", "D:/", "\\\\host\\share\\"]) + a, `\\a${b}`];
  log(
    a,
    b,
    "isAbsolute dirname extname normalize parse basename".split(" ").map(name => win32[name](a)),
    win32.join(a, b),
    win32.basename(a, ".x"),
    path.basename(a, ".x"),
  );
  log(
    win32.resolve(b, full, "x"),
    win32.resolve(plain),
    win32.relative(full, `C:\\${b}`),
    win32.toNamespacedPath(full),
  );
}
log(
  win32.sep,
  win32.resolve("a") === `${process.cwd()}/a`.replaceAll("/", "\\"),
  require("node:path/win32").basename("a\\b"),
);

// Graphs
class Point {
  x = 1;
}
const SCALARS = [2, 1.5, "", "a: b", "true", "é\n語", "word", null, true, undefined];
function graph(depth, kinds) {
  const list = () => Array.from({ length: random(3) }, () => graph(depth - 1, kinds) ?? null);
  const pairs = () => Array.from({ length: random(3) }, () => [pick(["a", "b", "1"]), graph(depth - 1, kinds)]);
  // prettier-ignore
  const makers = [() => pick(SCALARS), list, () => Object.fromEntries(pairs()), () => new Map(pairs()), () => new Set([pick(SCALARS)]), () => new Date(random(2)), () => /a/g,
    () => Int32Array.of(random(2)), () => pick([NaN, -0, 1n])];
  return makers[depth ? random(kinds) : 0]();
}
for (let n = 0; n < 300; n++) {
  const [plain, rich] = [graph(3, 3) ?? null, graph(3, 9)];
  const yaml = Bun.YAML.stringify(plain, null, 2);
  log(
    yaml,
    Bun.YAML.parse(yaml),
    Bun.deepEquals(plain, JSON.parse(JSON.stringify(plain))),
    Bun.deepEquals(graph(1, 3), graph(1, 3), flag()),
  );
  const copy = structuredClone(rich, undefined);
  log(
    inspect(copy, { depth: random(4), colors: !!flag() }),
    isDeepStrictEqual(rich, copy),
    Bun.deepEquals(rich, copy),
    isDeepStrictEqual(graph(1, 9), graph(1, 9)),
  );
}
for (const text of ["", "a: &x [1, *x]\n__proto__: .inf", "? [a]\n: b", "a: [", "a: b: c", '---\n1\n---\n"\\u00e9"'])
  log(attempt(() => inspect(Bun.YAML.parse(text))));
for (const text of ['{"a":"é"} \r\n\n2\n[3]', "\n", '"a"\n'])
  log(Bun.JSONL.parseChunk(text), Bun.JSONL.parseChunk(Buffer.from(text), text.indexOf("\n")), Bun.JSONL.parse(text));
const LINES = '{"a":[1.5e+3,true,"é\\n\\u0041"],"b":{}}\n[\n-20, null ]\r\n"x y"\n';
for (let from = 0; from < LINES.length; from++)
  for (let to = from; to <= LINES.length; to++)
    log(LINES.slice(from, to), Bun.JSONL.parseChunk(pick([LINES, Buffer.from(LINES)]), from, to));
log(
  Object.getOwnPropertySymbols(Object.getOwnPropertyDescriptors(setInterval)).length,
  await promisify(setTimeout)(1, 2),
);
const failure = Object.assign(new RangeError("no", { cause: 1 }), { stack: "RangeError: no\n    at here", code: 2 });
// prettier-ignore
const SAMPLES = [new Point(), Point, async function named() {}, function* steps() {}, failure, Promise.resolve(1), new Promise(() => {}), new Proxy({ a: 1 }, {}), new WeakMap(), new WeakSet(),
  Object(1), Object("ab"), Symbol("s"), { get a() {}, __proto__: null }, [1, , 2], Buffer.from("ab"), new ArrayBuffer(2), new DataView(new ArrayBuffer(1)), new Float32Array(1),
  (function () { return arguments; })(1), { [inspect.custom]: () => "custom" }, "line\n".repeat(30)];
// prettier-ignore
const TESTS = [types.isArgumentsObject, types.isAsyncFunction, types.isGeneratorFunction, types.isGeneratorObject, types.isMapIterator, types.isSetIterator, types.isWeakMap, types.isWeakSet,
  types.isNumberObject, types.isStringObject, types.isArrayBuffer, types.isSharedArrayBuffer, types.isAnyArrayBuffer, types.isFloat32Array, types.isTypedArray, types.isKeyObject, types.isProxy];
for (const x of SAMPLES) log(inspect(x), format("%s and", 1, [x]));
for (const x of [...SAMPLES, new Map().keys(), new Set().values(), SAMPLES[3](), new SharedArrayBuffer(1)])
  log(TESTS.flatMap(test => (test(x) ? TESTS.indexOf(test) : [])));
log(
  isDeepStrictEqual([new Point(), log], [new Point(), log]),
  isDeepStrictEqual({ f: log }, { f: pick }),
  structuredClone({
    get a() {
      return new Point();
    },
  }),
);
if (hasEngine)
  log(
    inspect({ url: new URL("http://a/b"), made: new Function("return new Map([[1, {}]])")() }),
    Bun.diff.createPatch("a\n", "b\n"),
    Bun.hash(Bun.concatArrayBuffers([Buffer.from("a")], 1, true)),
  );

log(
  SAMPLES.slice(5, 8).map(Bun.peek.status),
  Bun.peek(SAMPLES[5]),
  typeof Bun.gc(true),
  Bun.shrink(),
  Bun.unsafe.setJITPolicy(1),
  isContext({}),
);
log(Math.abs(performance.timeOrigin + performance.now() - Date.now()) < 500, new URLSearchParams("a=1&b=2&a=3"));
const delays = require("node:perf_hooks").monitorEventLoopDelay({ resolution: 2 });
log(delays.min, delays.max, delays.mean, delays.percentile(50), delays.enable(), delays.enable());
while (delays.count < 3) await Bun.sleep(5);
log(
  delays.disable(),
  delays.disable(),
  delays.min <= delays.percentile(50),
  delays.max >= delays.mean,
  delays.mean > 1e6,
);

log(Bun.deepEquals({ a: 1 }, { a: 1 }, true, true));
if (process.env.ENGINE_AT)
  for (const skipsPrototypes of [true, false, 1])
    log(Bun.deepEquals(new (class A {})(), new (class B {})(), true, skipsPrototypes));
