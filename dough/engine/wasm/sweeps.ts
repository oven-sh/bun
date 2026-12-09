"use dough";
"use on demand";
// Loops that only copy or fill memory. If nothing can go wrong, all rounds but the last are done at once.
import { int, u64 } from "dough";
import { ACCESSED, Reader, T } from "./front.ts";
import type { ValType } from "./front.ts";

/** After `Prefix.Misc`. They take an address, another one or a value, and a number of bytes, and say whether they have done it. */
export const enum Sweep {
  /** With the size of the value */
  Fill = 64,
  /** With the direction, or 0 if the two must not overlap */
  Copy,
}

const MOST_INSTRUCTIONS = 48;
const FEWEST_ROUNDS = 16;
const FEWEST_BYTES = 8;

/** Of what locals have when the round begins */
class Sum {
  readonly times = new Map<u32, i32>();
  constructor(readonly rest: i32) {}

  plus(other: Sum, times: i32): Sum {
    const all = new Sum((this.rest + Math.imul(other.rest, times)) | 0);
    for (const [local, n] of this.times) all.times.set(local, n);
    for (const [local, n] of other.times) all.times.set(local, ((all.times.get(local) ?? 0) + Math.imul(n, times)) | 0);
    return all;
  }

  isLike(other: Sum): boolean {
    const left = this.plus(other, -1);
    return left.rest === 0 && [...left.times.values()].every(n => n === 0);
  }

  get code(): int[] {
    const all = [0x41, this.rest];
    for (const [local, n] of this.times) {
      if (n === 1 || n === -1) all.push(0x20, local, n === 1 ? 0x6a : 0x6b);
      else if (n !== 0) all.push(0x20, local, 0x41, n, 0x6c, 0x6a);
    }
    return this.rest === 0 && all.length > 4 && all[4] === 0x6a ? [0x20, all[3], ...all.slice(5)] : all;
  }
}

const ZERO = new Sum(0);

/** No `i32`. `code` makes an `i64` of it. */
class Bits {
  constructor(
    readonly local: int,
    readonly code: int[],
  ) {}
}

class Test {
  constructor(
    readonly op: int,
    readonly a: Sum,
    readonly b: Sum,
  ) {}
}

/** Also what a load has got */
class Access {
  constructor(
    readonly at: Sum,
    readonly offset: u32,
    readonly size: int,
    readonly value: Term | null,
  ) {}
}

type Term = Sum | Bits | Test | Access;

class Round {
  readonly now = new Map<u32, Term>();
  readonly loads: Access[] = [];
  readonly stores: Access[] = [];
  private readonly stack: Term[] = [];

  constructor(private readonly locals: Gc<ValType[]>) {}

  private atFirst(i: u32): Term | null {
    const type = this.locals[i], it = new Sum(0);
    it.times.set(i, 1);
    if (type === T.I32) return it;
    if (type === T.I64) return new Bits(i, [0x20, i]);
    return type === T.F64 ? new Bits(i, [0x20, i, 0xbd]) : type === T.F32 ? new Bits(i, [0x20, i, 0xbc, 0xad]) : null;
  }

  private constant(bits: u64): Bits {
    return new Bits(-1, [0x42, int(bits & 0xffffffffn), int(bits >> 32n)]);
  }

  private combined(op: int): Term | null {
    const b = this.stack.pop(), a = this.stack.pop();
    if (!(a instanceof Sum && b instanceof Sum)) return null;
    if (op >= 0x47 && op <= 0x4f) return new Test(op, a, b);
    if (op === 0x6a || op === 0x6b) return a.plus(b, op === 0x6a ? 1 : -1);
    return b.times.size > 0 ? null : op === 0x6c ? ZERO.plus(a, b.rest) : op === 0x74 ? ZERO.plus(a, 1 << (b.rest & 31)) : null;
  }

  private access(op: int, r: Reader): Access | null {
    const value = op >= 0x36 ? (this.stack.pop() ?? null) : null, at = this.stack.pop();
    if (r.u32("") >= 64 || !(at instanceof Sum)) return null;
    const it = new Access(at, int(r.u64("") & 0xffffffffn) >>> 0, 1 << (ACCESSED.charCodeAt(2 * (op - 0x28) + 1) - 48), value);
    if (value === null) this.loads.push(it);
    else this.stores.push(it);
    return it;
  }

  /** What makes it go round again */
  read(r: Reader): Term | null {
    for (let left = MOST_INSTRUCTIONS; left > 0; left--) {
      const op = r.byte("");
      if (op === 0x0d) return r.byte("") === 0 && r.byte("") === 0x0b && this.stack.length === 1 ? this.stack[0] : null;
      if ((op === 0x21 || op === 0x22) && this.stack.length > 0) {
        this.now.set(r.u32(""), this.stack[this.stack.length - 1]);
        if (op === 0x21) this.stack.pop();
        continue;
      }
      let made: Term | null = null;
      if (op === 0x20) {
        const i = r.u32("");
        made = this.now.get(i) ?? this.atFirst(i);
      } else if (op === 0x41) made = new Sum(r.i32(""));
      else if (op >= 0x42 && op <= 0x44) made = this.constant(op === 0x42 ? r.i64("") : op === 0x43 ? u64(r.fixed32("")) : r.fixed64(""));
      else if (op >= 0x28 && op <= 0x3e) made = this.access(op, r);
      else if (op >= 0x47 && op <= 0x74) made = this.combined(op);
      if (made === null) return null;
      if (op < 0x36 || op > 0x3e) this.stack.push(made);
    }
    return null;
  }

  /** By how much it changes from one round to the next, if that is always the same */
  stepOf(sum: Sum): number {
    let all = 0;
    for (const [local, n] of sum.times) {
      const now = this.now.get(local);
      if (now === undefined) continue;
      if (!(now instanceof Sum) || now.times.size !== 1 || now.times.get(local) !== 1) return NaN;
      all = (all + Math.imul(n, now.rest)) | 0;
    }
    return all;
  }

  /** It takes nothing from the round before but what is counted. */
  isOfThisRound(it: Term): boolean {
    if (it instanceof Bits) return it.local < 0 || !this.now.has(it.local >>> 0);
    return it instanceof Access || !Number.isNaN(it instanceof Sum ? this.stepOf(it) : this.stepOf(it.a) + this.stepOf(it.b));
  }

  /** They have one address, and leave no gap. */
  covers(all: Access[]): boolean {
    const size = all[0].size, offsets = all.map<int>(it => it.offset).sort((a, b) => a - b);
    const areInARow = all.every((it, i) => it.size === size && it.at.isLike(all[0].at) && offsets[i] === i * size);
    return areInARow && Math.abs(this.stepOf(all[0].at)) === all.length * size;
  }
}

/** How many rounds are sure to be followed by another one. `provided` gets what that takes. */
function countRounds(round: Round, test: Term, provided: int[]): int[] | null {
  if (test instanceof Bits || test instanceof Access) return null;
  const isOrdered = test instanceof Test && test.op !== 0x47;
  const [a, b] = test instanceof Sum ? [test, ZERO] : isAbove(test.op) ? [test.a, test.b] : [test.b, test.a];
  const step = round.stepOf(a.plus(b, -1)), size = Math.abs(step) | 0;
  if (size === 0 || size > 64 || (size & (size - 1)) !== 0) return null;
  if (isOrdered && (step > 0 || (round.stepOf(a) !== 0 && round.stepOf(b) !== 0))) return null;
  const left = (step < 0 ? a.plus(b, -1) : b.plus(a, -1)).code;
  if (test instanceof Test && isOrdered) provided.push(...a.code, ...b.code, 0x4a + (test.op & 1));
  return size === 1 ? left : [...left, 0x41, 31 - Math.clz32(size), 0x76];
}

/** The first is to be greater. */
const isAbove = (op: int): boolean => op === 0x4a || op === 0x4b || op >= 0x4e;

/** What comes after the address */
function source(round: Round, lowest: (it: Access) => int[]): int[] | null {
  const { loads, stores } = round, first = stores[0], value = first.value;
  if (loads.length > 0) {
    const isCopy = loads.length === stores.length && round.covers(loads) && round.stepOf(loads[0].at) === round.stepOf(first.at);
    const isAsLoaded = (it: Access, i: int): boolean => it.value === loads[i] && it.offset === loads[i].offset && it.size === loads[i].size;
    return isCopy && stores.every(isAsLoaded) ? lowest(loads[0]) : null;
  }
  if (value instanceof Sum) {
    const isSame = stores.every(it => it.value instanceof Sum && it.value.isLike(value));
    return isSame && round.stepOf(value) === 0 ? [...value.code, 0xad] : null;
  }
  if (!(value instanceof Bits) || !round.isOfThisRound(value)) return null;
  return stores.every(it => it.value instanceof Bits && it.value.code.join() === value.code.join()) ? value.code.slice() : null;
}

/**
 * Instructions that go ahead of the loop that begins there, which is valid. Each number takes one place, and an `i64` two.
 * Blocks have no type. 0xfc is followed by `Sweep` and its number.
 */
export function sweepAt(r: Reader, locals: Gc<ValType[]>): int[] | null {
  const round = new Round(locals), test = r.byte("") === 0x40 ? round.read(r) : null;
  if (test === null || round.stores.length === 0 || !round.covers(round.stores)) return null;
  if (![...round.now.values()].every(it => round.isOfThisRound(it))) return null;
  const provided: int[] = [], rounds = countRounds(round, test, provided);
  if (rounds === null) return null;
  const step = round.stepOf(round.stores[0].at) | 0, isByBytes = Math.abs(step) === 1;
  const bytes = isByBytes ? rounds.slice() : [...rounds, 0x41, Math.abs(step), 0x6c];
  const lowest = (it: Access): int[] => (step > 0 ? it.at.code : [...it.at.plus(new Sum((0 - step) | 0), 1).code, ...bytes, 0x6b]);
  const from = source(round, lowest);
  if (from === null) return null;
  const isInOrder = round.stores.every((it, i) => it.offset === (step > 0 ? i : round.stores.length - 1 - i) * it.size);
  const how = round.loads.length === 0 ? [Sweep.Fill, round.stores[0].size] : [Sweep.Copy, !isInOrder ? 0 : step > 0 ? 1 : 2];
  const all = [...rounds, 0x41, isByBytes ? FEWEST_BYTES : FEWEST_ROUNDS, 0x6b, 0x41, 1 << 24, 0x49, 0x04, ...provided];
  if (provided.length > 0) all.push(0x04);
  all.push(...lowest(round.stores[0]), ...from, ...bytes, 0xfc, ...how, 0x04);
  const moved: u32[] = [];
  for (const [i, now] of round.now) {
    if (!(now instanceof Sum) || !now.times.has(i)) continue;
    all.push(0x20, i, ...rounds, ...(now.rest === 1 ? [0x6a] : now.rest === -1 ? [0x6b] : [0x41, now.rest, 0x6c, 0x6a]));
    moved.push(i);
  }
  for (const i of moved.reverse()) all.push(0x21, i);
  all.push(0x0b, 0x0b);
  if (provided.length > 0) all.push(0x0b);
  return all;
}
