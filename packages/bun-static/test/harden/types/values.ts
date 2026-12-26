// What lines.ts needs of static_tier/optimizer/values.h, which it compiles with $CXX or clang++.

import { dlopen } from "bun:ffi";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "bun-static-values-"));
const [source, library] = [join(import.meta.dir, "values.cpp"), join(directory, "values.so")];
await Bun.$`${process.env.CXX ?? "clang++"} -std=c++2b -shared -fPIC ${source} -o ${library}`;
const native: any = dlopen(library, {
  start: { returns: "ptr" },
  create: { args: ["ptr", "char", "ptr"], returns: "ptr" },
  constant: { args: ["ptr", "char", "ptr"], returns: "ptr" },
  make: { args: ["ptr", "ptr", "ptr", "ptr"], returns: "ptr" },
  describe: { args: ["ptr", "ptr", "ptr"], returns: "cstring" },
  infer: { args: ["ptr", "ptr", "int"], returns: "bool" },
}).symbols;
rmSync(directory, { recursive: true });

export type Range = { min: number; max: number };
export interface Value extends Range {
  pointer: number;
  op: string;
  kind: string;
  bits: bigint;
  low: number;
  high: number;
  a?: Value;
  b?: Value;
  integer?: Value;
}
const text = (s: string) => Buffer.from(s + "\0");

/** Frees all earlier values. */
export class Values {
  #all = native.start();
  #known = new Map<number, Value>();
  #at(pointer: number): Value {
    const [numbers, words] = [new Float64Array(4), new BigUint64Array(5)];
    const op = String(native.describe(pointer, numbers, words));
    const [[min, max, low, high], [kind, bits, ...others]] = [numbers, words];
    const [a, b, integer] = others.map(other => (other ? this.#at(Number(other)) : undefined));
    const fields = { pointer, op, kind: String.fromCharCode(Number(kind)), bits, min, max, low, high, a, b, integer };
    return Object.assign(this.#known.getOrInsert(pointer, fields), fields);
  }
  /** As it is given. */
  create = (op: string, kind: string, a?: Value) =>
    this.#at(native.create(text(op), kind.charCodeAt(0), a?.pointer ?? null));
  constant = (kind: string, digits: string) => this.#at(native.constant(this.#all, kind.charCodeAt(0), text(digits)));
  make = (op: string, a: Value, b?: Value) => this.#at(native.make(this.#all, text(op), a.pointer, b?.pointer ?? null));
}
function infer(v: Value, ...given: Range[]) {
  const ranges = new Float64Array(given.flatMap(({ min, max }) => [min, max]));
  return native.infer(v.pointer, ranges, given.length) ? { min: ranges[0], max: ranges[1] } : undefined;
}
export const forward = (v: Value, x: Range, y: Range) => infer(v, x, y);
export const backward = (v: Value, own: Range, x: Range, y: Range) => infer(v, own, x, y);
