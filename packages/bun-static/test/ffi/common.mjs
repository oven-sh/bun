import { CFunction, JSCallback } from "bun:ffi";

export const LIBC = "libc.so.6";
// prettier-ignore
export const TYPES = ["char", "i8", "u8", "i16", "u16", "i32", "u32", "i64", "u64", "f64", "f32", "bool", "ptr", "i64_fast", "u64_fast", "function"];

const shown = x =>
  typeof x === "bigint" ? `${x}n` : Object.is(x, -0) ? "-0" : typeof x === "string" ? escape(x) : `${x}`;

export function outcome(f) {
  try {
    return [f()].flat().map(shown).join();
  } catch (error) {
    return error instanceof Error ? `${error} ${error.code}` : `thrown ${error}`;
  }
}

/** A function that calls another one through native code. */
export const through = (f, signature, seenAs = signature) =>
  CFunction({ ...signature, ptr: new JSCallback(f, seenAs).ptr });

// prettier-ignore
export const VALUES = [
  undefined, null, true, false, 0, -0, 1, -1, 0.5, -1.5, 127, 128, 255, 256, 65535, 65536, 2 ** 31, -(2 ** 31) - 1, 2 ** 32 + 5, 2 ** 53 - 2,
  2 ** 53 - 1, 2 ** 53, 1 - 2 ** 53, -(2 ** 53), 2 ** 63, -(2 ** 63), 2 ** 64 + 2 ** 20, -1e30, 1e300, NaN, Infinity, -Infinity, 0n, 5n, -5n,
  2n ** 63n, 2n ** 64n + 3n, -(2n ** 70n) - 1n, "", "1", Symbol(), {}, [], [7], () => {}, { valueOf: () => 3.5 }, { valueOf: () => "4" },
  { valueOf() { throw 1; } }, { ptr: 9 }, { ptr: -9n }, { ptr: "9" }, { ptr: null }, { get ptr() { throw 2; } }, Object(6), new Date(8),
];
