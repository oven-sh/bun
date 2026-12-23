// A file of the library loads when it is first used, which may be after the program has changed what it reads.
import { Readable } from "node:stream";
import util from "node:util";
import zlib from "node:zlib";
import { checkpoint, log } from "../system/common.js";

checkpoint();
const { freeze, getOwnPropertyNames } = Object;
const { isSafeInteger } = Number;
let calls = 0;
Object.freeze = Object.getOwnPropertyNames = Number.isSafeInteger = () => void calls++;
const results = [
  `${zlib.inflateSync(zlib.deflateSync("a", { level: 1 }))}`,
  new Readable({ highWaterMark: 3 }).readableHighWaterMark,
  await new Blob(["a"]).stream().text(),
  Bun.spawnSync(["true"], { timeout: 1e5 }).exitCode,
];
const own = [Object.freeze({}), Number.isSafeInteger(1)];
Object.assign(Object, { freeze, getOwnPropertyNames });
Number.isSafeInteger = isSafeInteger;
log(results, own, calls);

const classes = { Map, Set, WeakRef };
globalThis.Map = globalThis.Set = class {};
const channel = require("node:diagnostics_channel").channel("a");
channel.subscribe(() => {});
channel.bindStore({ run: (value, f) => f() });
Object.assign(globalThis, classes);
log(channel.hasSubscribers);

for (const key of ["get", "value", "countAnsiEscapeCodes"]) {
  Object.prototype[key] = true;
  const found = [Bun.stringWidth("\x1b[31ma", {}), new Response("a").headers.has("a"), new File(["a"], "b").name];
  delete Object.prototype[key];
  log(key, found);
}
util.inspect({});
util.types.isMapIterator = util.types.isSetIterator = () => log("called");
log(util.inspect([new Map([[1, 2]]).keys(), new Set([1]).values()]));
