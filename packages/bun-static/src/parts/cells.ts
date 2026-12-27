// Busy code takes a cell of the heap by itself. A call would cost more than the work, and the optimizer would have to forget what it knows there.
// Nothing in here collects. Where a run of free cells ends, the code gives up, and calls the runtime as any other does.

import { RUNTIME } from "../runtime";
import type { Line, Need, Writer } from "./emit";

/** The loads and stores are of what only allocation changes. */
export interface Allocator extends Writer {
  loadOwn(base: Line, offset: number, kind: string): Line;
  storeOwn(value: Line, base: Line, offset: number): void;
  select(condition: Line, yes: Line, no: Line): Line;
}

/** A Run of layout.h, and a Mold of structs.h. "counts" has its room in 15 bits, then "may_change", the bin, and how many uses are left. */
const RUN = { free: 0, first: 8, step: 16, size: 24 };
const MOLD = { target: 0, layout: 4, proto: 8, counts: 12 };
const [MAY_CHANGE, ONE_USE] = [1 << 15, 1 << 24];

/** As "take_from_run" of heap.h. Nothing may give up after this, or the collector would find a cell that has not been filled. */
export function takeCell(w: Allocator, bin: Line, need: Need) {
  const run = w.op("Add", w.op("Mul", bin, w.int(RUN.size)), w.int(RUNTIME["&state.runs"]));
  const free = w.loadOwn(run, RUN.free, "i");
  need(w.op("NotEqual", free, w.int(0)));
  const less = w.op("Add", free, w.int(-1));
  const index = w.op("BitXor", w.op("Clz", w.op("BitXor", free, less)), w.int(63));
  const cell = w.op("Add", w.loadOwn(run, RUN.first, "i"), w.op("Mul", index, w.loadOwn(run, RUN.step, "i")));
  w.storeOwn(w.op("BitAnd", free, less), run, RUN.free);
  // The search of the stack has to find the sum, and not only its terms. The optimizer computes no "Select" again, and the back end folds no mask into an address.
  return w.select(w.word(1), w.op("BitAnd", cell, w.int(-4)), w.int(0));
}

/** As "fits" of parts.h. "needPrototype" checks that of a constructor which may have got another. */
export function needMold(w: Allocator, target: Line, need: Need, needPrototype?: (proto: Line) => void) {
  const hash = w.op("ZShr", w.op("Mul", w.op("Trunc", target), w.word(0x9e3779b1 | 0)), w.word(23));
  const mold = w.op("Add", w.op("ZExt32", w.op("Shl", hash, w.word(4))), w.int(RUNTIME["&state.molds"]));
  // The word for an address of the upper heap is not equal to any address.
  const field = (offset: number) => w.op("ZExt32", w.loadOwn(mold, offset, "w"));
  need(w.op("Equal", field(MOLD.target), target));
  const counts = w.loadOwn(mold, MOLD.counts, "w");
  need(w.op("Below", w.word(ONE_USE - 1), counts));
  if (needPrototype) needPrototype(field(MOLD.proto));
  else need(w.op("Equal", w.op("BitAnd", counts, w.word(MAY_CHANGE)), w.word(0)));
  const bin = w.op("ZExt32", w.op("BitAnd", w.op("ZShr", counts, w.word(16)), w.word(255)));
  return {
    bin: w.op("Add", bin, w.int(RUNTIME.BINS)),
    room: w.op("BitAnd", counts, w.word(MAY_CHANGE - 1)),
    layout: () => w.loadOwn(mold, MOLD.layout, "i"),
    proto: () => field(MOLD.proto),
    use: () => w.storeOwn(w.op("Add", counts, w.word(-ONE_USE)), mold, MOLD.counts),
  };
}

/** An instance. "line" has its address, and the variable "shape" the shape that it has started with. */
export class Newborn {
  constructor(
    private line: Line,
    public shape: number,
  ) {}
  /**
   * Itself, if "object" is that instance, and the lines since have only computed, without a call, a store or a join.
   * Then it still has that shape, any collection that has seen it has set its cards, and nothing has been loaded from it.
   * "entry" is the label that an inlined constructor starts at, if that is no loop.
   */
  ifUntouched(lines: string[], object: Line, entry?: number) {
    const [values, variables] = [new Set([this.line]), new Set<string>()];
    for (let n = this.line + 1; n < lines.length; n++) {
      const [op, a, b] = lines[n].split(" ");
      if (/^(Invoke|Load|Store|Block)/.test(op) && lines[n] !== `Block ${entry}`) return;
      if (op === "Set") values.has(+a) ? variables.add(b) : variables.delete(b);
      if (op === "Get" && variables.has(b)) values.add(n);
    }
    if (values.has(object)) return this;
  }
}
