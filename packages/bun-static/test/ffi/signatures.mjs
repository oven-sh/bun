// A function keeps its signature, whatever becomes of the typed arrays that a replaced built-in gets to see.
import { dlopen } from "bun:ffi";
import { LIBC } from "./common.mjs";

const seen = [];
const { get } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "length");
Object.defineProperty(Uint8Array.prototype, "length", {
  configurable: true,
  get() {
    return (seen.push(this), get.call(this));
  },
});
const original = Uint8Array;
globalThis.Uint8Array = new Proxy(original, { construct: (_, args) => seen[seen.push(new original(...args)) - 1] });
const { abs } = dlopen(LIBC, { abs: { args: ["i32"], returns: "i32" } }).symbols;
globalThis.Uint8Array = original;
delete Uint8Array.prototype.length;

for (const bytes of seen) if (bytes.length === 2) bytes.fill(0).buffer.transfer();
console.log(abs(-1000));
