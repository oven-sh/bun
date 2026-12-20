// Newer and rarer built-ins that the prelude lacks, for their usual arguments. Undefined leaves a call to the engine.

const types = require("node:util/types");
const TYPED = Object.getPrototypeOf(Uint8Array.prototype);
const isOwn = (test, x) => !$prelude.isHost(x) && !$prelude.wordsOf(x) && test(x);
const textOf = (x, encoding) =>
  isOwn(types.isUint8Array, x) && x.length ? Buffer.prototype.toString.call(x, encoding) : undefined;
const copyOf = x => (isOwn(types.isTypedArray, x) ? new globalThis[x[Symbol.toStringTag]](x) : undefined);
/** Only of the text that they would be written as. */
function bytesOf(text, encoding) {
  const bytes = typeof text === "string" && Buffer.from(text, encoding);
  if (bytes && bytes.toString(encoding) === text) return new Uint8Array(bytes);
}
function* flatten(lists) {
  for (const list of lists) {
    if (!$isObject(list)) throw new TypeError("GetIteratorFlattenable expects its first argument to be an object");
    for (const item of list[Symbol.iterator] ? list : { [Symbol.iterator]: () => list }) yield item;
  }
}
const swapper = size => bytes => {
  if (!isOwn(types.isUint8Array, bytes) || bytes.length % size) return;
  for (let at = 0; at < bytes.length; at += size)
    for (let low = at, high = at + size - 1; low < high; low++, high--)
      [bytes[low], bytes[high]] = [bytes[high], bytes[low]];
  return bytes;
};
/** The prelude has only taken what is padded and has no spaces. */
function fromBase64(_, given) {
  if (typeof given !== "string") return;
  const text = given.replace(/[\t\n\f\r ]/g, "");
  const digits = text.length % 4 ? text : text.replace(/==?$/, "");
  if (digits.length % 4 === 1 || /[^A-Za-z\d+/]/.test(digits))
    throw require("./signals").thrownException("The string contains invalid characters.", "InvalidCharacterError");
  return Buffer.from(digits, "base64").toString("latin1");
}
const getter = (o, key) => Object.getOwnPropertyDescriptor(o, key)?.get;

module.exports = new Map([
  [atob, fromBase64],
  [Uint8Array.prototype.toHex, self => textOf(self, "hex")],
  [Uint8Array.prototype.toBase64, (self, options) => (options === undefined ? textOf(self, "base64") : undefined)],
  [Uint8Array.fromHex, (_, text) => bytesOf(text, "hex")],
  [Uint8Array.fromBase64, (_, text, options) => (options === undefined ? bytesOf(text, "base64") : undefined)],
  [TYPED.toSorted, (self, order) => copyOf(self)?.sort(order)],
  [TYPED.toReversed, self => copyOf(self)?.reverse()],
  [Buffer.prototype.swap16, swapper(2)],
  [Buffer.prototype.swap32, swapper(4)],
  [Buffer.prototype.swap64, swapper(8)],
  [
    getter(RegExp.prototype, "unicodeSets"),
    self => (isOwn(types.isRegExp, self) ? self.flags.includes("v") : undefined),
  ],
  [getter(ArrayBuffer.prototype, "resizable"), self => (isOwn(types.isArrayBuffer, self) ? false : undefined)],
  [
    Iterator.from,
    (_, x) =>
      Array.isArray(x) || x instanceof Map || x instanceof Set || x instanceof Iterator
        ? x[Symbol.iterator]()
        : undefined,
  ],
  [
    Iterator.prototype.flatMap,
    (self, f) =>
      self instanceof Iterator && typeof f === "function"
        ? flatten(Iterator.prototype.map.call(self, f)).drop(0)
        : undefined,
  ],
]);
