// A callback keeps so many megabytes, while native code waits for it and has pointers to bytes.
import { CString, JSCallback, dlopen, ptr, read } from "bun:ffi";
import { LIBC } from "./common.mjs";

const [megabytes, usesEngine] = process.argv.slice(2);
const { qsort, memcpy, strchr } = dlopen(LIBC, {
  qsort: { args: ["ptr", "u64", "u64", "function"] },
  memcpy: { args: ["ptr", "buffer", "u64"], returns: "ptr" },
  strchr: { args: ["cstring", "i32"], returns: "cstring" },
}).symbols;

const COUNT = 200;
const numbers = BigInt64Array.from({ length: COUNT }, (_, n) => BigInt((n * 7919) % 1009));
const [kept, copies, waiting] = [[], [], []];

const compare = new JSCallback(
  (a, b) => {
    while (kept.length < megabytes * 250 * Math.min(copies.length / COUNT, 1)) kept.push(Array(500).fill(copies));
    const copy = new Int32Array(1 + (copies.length % 3) * 3000);
    const address = memcpy(copy, new Int32Array([copies.length]), 4);
    copies.push({ copy, address, rest: strchr("é=" + copies.length, 61) });
    // To follow one of its promises takes no request, but the engine's stack.
    if (usesEngine && waiting.length < 20) waiting.push((async () => await new Bun.Transpiler().transform("a = 1"))());
    return read.i32(a) - read.i32(b);
  },
  { args: ["ptr", "ptr"], returns: "i32" },
);
qsort(numbers, COUNT, 8, compare);

const text = Buffer.from("text\0");
console.log(`${new CString(ptr(text), 1, 2)} ${new CString(ptr(text))}`, text.length);
console.log(numbers.join(), await Promise.all(waiting));
console.log(copies.every(({ copy, address, rest }, n) => ptr(copy) === address && copy[0] === n && rest === "=" + n));
