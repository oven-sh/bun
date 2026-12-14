import { JSCallback } from "bun:ffi";
import * as c from "./values.c";

function show(name: string, values: unknown[]) {
  const f = c[name];
  const all = values.map(value => {
    try {
      const result = f(value);
      return Object.is(result, -0) ? "-0" : typeof result === "bigint" ? `${result}n` : String(result);
    } catch (error) {
      return (error as Error).name;
    }
  });
  console.log(name, all.join(" "));
}

const limits = [7, 8, 15, 16, 31, 32, 53, 63, 64, 70].flatMap(n => [2 ** n - 1, 2 ** n, -(2 ** n), -(2 ** n) - 1]);
const numbers = [0, -0, 1, -1, 1.5, -1.5, 3000000000.5, 1e300, NaN, Infinity, -Infinity, ...limits];
const big = "0 -1 9007199254740990 9007199254740991 9007199254740992 -9007199254740991 -9007199254740992"
  .concat(" 9223372036854775808 18446744073709551621")
  .split(" ")
  .map(BigInt);
const others = [true, false, null, undefined, "1", Symbol(), {}, { valueOf: () => 3 }, new Uint8Array(1)];
for (const name of ["boolean", "c8", "i8", "u8", "i16", "u16", "i32", "u32", "i64", "u64", "f32", "f64", "nothing"])
  for (const way of name == "nothing" ? [""] : ["", "_called", "_large"])
    show(name + way, [...numbers, ...big, ...others]);
show("address", [0, 1, 2 ** 31, 2 ** 47, ...big]);
show("number", [0, -1, 1.5, 2 ** 47, -(2 ** 47), null, undefined, true, "1", {}, { ptr: 5 }, ...big]);
show("bits", [0xfffe000000000001n, 0xffff000000000001n, 0x7ff0000000000001n, 0x8000000000000000n]);

const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const detached = new Uint8Array(new ArrayBuffer(1));
detached.buffer.transfer();
const resizable = new Uint8Array(new ArrayBuffer(1, { maxByteLength: 2 })).fill(9);
show("first", [
  bytes,
  bytes.subarray(2),
  new DataView(bytes.buffer, 3),
  bytes.buffer,
  Buffer.from("A"),
  detached,
  resizable,
]);
const flat = (n: number) => Buffer.alloc(n, "a").toString();
show("text", [
  "",
  "é",
  "日本",
  "a\0b",
  flat(127),
  flat(128),
  flat(20) + flat(20),
  null,
  Buffer.from("c\0"),
  {},
  () => {},
]);

const throws = new JSCallback(
  () => {
    throw new RangeError("from the callback");
  },
  { args: ["int"], returns: "int" },
);
const collects = new JSCallback(() => (Bun.gc(true), c.text("other").length), { args: ["int"], returns: "int" });
console.log(c.text_behind(collects, "kept"));
try {
  c.text_behind(throws, "lost");
} catch (error) {
  console.log((error as Error).message);
}
console.log(c.truth(bytes.subarray(7)), c.count(1), c.count(1n), c.count(1), c.weak(1), c.word(1), c.target0(1));
console.log(c.i32(), c.f64(), c.i32(1, 2), c.old(1.5, 2), c.i32.call(null, 3), [4].map(c.i32)[0], c.i32(...[5]));
console.log(
  c.many(1, 2.5, 3, 4.5, 5, "6", 7, 8.5, 9, 10, 11, 12, 13),
  c.many(1, 2, -3, 4, 5n, "6", 200, 8, 9, 10, 11, 12, -13),
  c.many(1, 2, 3, 4, 5, "6", 7, 8, 9, 10, 11, 12),
  c.old_many(1, 2, 3, 4, 5, 6, 7, 8, -9, 200, -300, true),
  c.many(1, 2, 3, 4, 5, "é", 7, 8, 9, 10, 11, 200, 13),
);
