import { Console } from "node:console";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import stream from "node:stream";
import util from "node:util";
import zlib from "node:zlib";
import { checkpoint, log } from "../system/common.js";

class Point {
  x = 1;
}
// prettier-ignore
const NUMBERS = [-1, -0, 1.5, 70000, 2 ** 32 + 1, -(2 ** 40), 2 ** 53, 1e21, NaN, Infinity, -Infinity];
const TEXTS = ["", "a", "it's", 'a "b"', "é\n日", "long ".repeat(40)];
// prettier-ignore
const OTHERS = [undefined, null, true, 5n, Symbol("s"), {}, { a: [1] }, Object.create(null), new Point(), [], [1, "a"], new Map(), /a/, Point, () => {}];
const ALL = [...NUMBERS, ...TEXTS, ...OTHERS];
const NO_TEXTS = [1, ...OTHERS];
const NO_FUNCTIONS = ALL.filter(x => typeof x !== "function");

function attempt(f) {
  try {
    return (f(), "taken");
  } catch (error) {
    return [`${error}`, error.code, error.constructor.name, error instanceof DOMException || Object.keys(error)];
  }
}
const each = (name, values, f) =>
  values.forEach((x, n) =>
    log(
      name,
      n,
      attempt(() => f(x)),
    ),
  );
const [stdout, input, nothing] = [new stream.Writable(), new stream.PassThrough().setMaxListeners(0), () => {}];

each("integer", ALL, x => new Console({ stdout, groupIndentation: x }));
each("int32", ALL, x => net.setDefaultAutoSelectFamilyAttemptTimeout(x));
each("uint32", ALL, x => readline.createInterface({ input, tabSize: x }).close());
each("number", ALL, x => new net.Socket({ keepAliveInitialDelay: x }));
each(
  "range",
  ALL.filter(x => x !== 1.5),
  x => zlib.createGzip({ level: x }).destroy(),
);
each("port", [-1, 1.5, 70000, NaN, "", "a", " "], x => new net.Socket().connect({ port: x }));
each("signal", ALL, x => stream.finished(new stream.Readable(), { signal: x }, nothing));
each("object", ALL, x => stream.finished(new stream.Readable(), x, nothing));
each("choice", ALL, x => new Console({ stdout, colorMode: x }));
each("array", ALL, x => new Console(input).table([], x));
each("string", ALL, x => util.styleText("red", x));
each("function", ALL, x => util.callbackify(x));
each("value", ALL, x => new stream.Readable({ highWaterMark: x }));
each("types", NO_TEXTS, x => stdout.write(x));
checkpoint();

for (const name of ["basename", "dirname", "extname", "isAbsolute", "join", "normalize", "parse", "resolve"])
  each(name, NO_TEXTS, x => path[name](x));
for (const name of ["basename", "join", "relative", "resolve"]) each(name, NO_TEXTS, x => path[name]("a", x));
each("from", [undefined, null, 1, true, {}, new Point(), new Map()], x => Buffer.from(x));
each("alloc", [-1, NaN, Infinity, 2 ** 53, ...TEXTS, ...OTHERS], x => Buffer.alloc(x));
each("concat", ALL, x => Buffer.concat(x));
each("concat item", ALL, x => Buffer.concat([Buffer.alloc(1), x]));
each("byteLength", ALL, x => Buffer.byteLength(x));
each("compare", ALL, x => Buffer.compare(Buffer.alloc(1), x));
each("equals", ALL, x => Buffer.alloc(1).equals(x));
each("encoding", ["a", "utf-9"], x => Buffer.alloc(1).toString(x));
const WRITERS = {
  readUInt8: "writeUInt8",
  readInt16BE: "writeInt16BE",
  readUInt32LE: "writeUInt32LE",
  readInt32BE: "writeInt32BE",
  readDoubleLE: "writeDoubleLE",
};
for (const [read, write] of Object.entries(WRITERS)) {
  const offsets = [-1, 0, 1, 1.5, 4, 2 ** 40, NaN, "a", null];
  each(read, offsets, x => Buffer.alloc(4)[read](x));
  each(write, offsets, x => Buffer.alloc(4)[write](1, x));
  each(write, NUMBERS, x => Buffer.alloc(4)[write](x, 0));
}
each("setTimeout", NO_FUNCTIONS, x => setTimeout(x));
each("nextTick", NO_FUNCTIONS, x => process.nextTick(x));
each("queueMicrotask", NO_FUNCTIONS, x => queueMicrotask(x));
each("on", NO_FUNCTIONS, x => new EventEmitter().on("a", x));
each("setMaxListeners", ALL, x => new EventEmitter().setMaxListeners(x));
try {
  new EventEmitter().emit("error", { a: 1 });
} catch ({ code, message }) {
  log(code, message);
}
each("btoa", TEXTS, x => btoa(x));
each("BigInt", [undefined, null, 1.5, NaN, "a", "1.5", "1n"], x => BigInt(x));
each("arithmetic", [1, 0n, -1n], x => [2n + x, 2n / x, 2n ** x]);

const options = { all: { type: "boolean", short: "a" }, out: { type: "string", short: "o" }, in: { type: "string" } };
for (const line of [
  "--x",
  "-x",
  "-ax",
  "word",
  "--out",
  "--in",
  "-o",
  "--all=1",
  "--out --all",
  "-o -a",
  "--no-all",
  "--no-in",
])
  for (const allows of [false, true]) {
    const config = { args: line.split(" "), options, allowPositionals: allows, allowNegative: allows, tokens: true };
    log(
      line,
      attempt(() => log(util.parseArgs(config))),
    );
  }
log(await readFile().catch(error => [`${error}`, error.code]));
