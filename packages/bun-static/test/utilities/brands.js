// What an object is does not depend on its prototype or its tag.
// Also with inference.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { isDeepStrictEqual, types } from "node:util";
import zlib from "node:zlib";
import { checkpoint, log } from "../system/common.js";

function outcome(f, x) {
  try {
    return f(x);
  } catch {
    return "throws";
  }
}
const hex = x => Buffer.prototype.toString.call(x, "hex");
const views = [
  () => new Uint8Array([65, 66]),
  () => new Uint16Array([0x4142, 0x4344]),
  () => new Float64Array([65.5]),
  () => new BigInt64Array([65n]),
];
const uses = [
  x => (fs.writeFileSync("file", x), fs.readFileSync("file", "hex")),
  x => createHash("md5").update(x).digest("hex"),
  x => zlib.crc32(x),
  x => new TextDecoder().decode(x),
  x => Buffer.byteLength(x),
  x => hex(Buffer.alloc(5).fill(x)),
  x => hex(Buffer.concat([x])),
  x => Buffer.from("abc").copy(x),
  x => Uint8Array.prototype.setFromHex.call(x, "00").written,
  hex,
];
for (const make of views)
  for (const above of [null, Object.prototype, Buffer.prototype, Uint8Array.prototype])
    log(uses.map(use => outcome(use, Object.setPrototypeOf(make(), above))));

checkpoint();
const others = [
  () => ({}),
  () => new Date(0),
  () => new WeakMap(),
  () => new Number(1),
  () => new ArrayBuffer(1),
  () => function () {},
  () => function* () {},
  () => async function* () {},
];
const tagged = {
  get [Symbol.toStringTag]() {
    throw new Error("read");
  },
};
const generators = Object.getPrototypeOf(function* () {});
const tests = Object.keys(types).filter(name => !/Key|Event/.test(name));
for (const make of [...views, ...others]) {
  for (const above of [null, Buffer.prototype, generators, { [Symbol.toStringTag]: "Module" }, tagged])
    log(tests.filter(name => types[name](Object.setPrototypeOf(make(), above))).sort());
  log(isDeepStrictEqual(Object.setPrototypeOf(make(), Object.prototype), {}));
}
for (const start of [function* () {}, async function* () {}])
  log(Bun.deepEquals(Object.setPrototypeOf(start(), Object.prototype), {}, true));
const renamed = Object.defineProperty(new Uint8Array(1), Symbol.toStringTag, { value: "Module" });
log(Bun.deepEquals(Object.setPrototypeOf(renamed, null), new Uint8Array(1), true));
function listOf() {
  return arguments;
}
log(isDeepStrictEqual(new Proxy(listOf(), {}), listOf()));
