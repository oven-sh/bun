"use dough";
import { as8, check, EMPTY, int, isInt32, load, load64, low, putInt, putLongText, putNumber, putQuoted, putShortText } from "dough";
import { putSmallInt, splat8, store, store16, store32, store64, TextBuilder, u64, widest } from "dough";
import type { Cpu } from "dough";
import * as E from "../index.ts";
import { epochs, Fitted, JSArray, JSObject, NO_SHAPE, O, P, PlainObject, realm, setTop, Shape, stack, vm } from "../index.ts";
import type { JS } from "../index.ts";

// What `JSON.stringify` writes without running a script.

function lacksToJSON(from: JSObject | null): boolean {
  for (let o = from; o !== null; o = o.shape.proto) if ((o.flags & O.Exotic) !== 0 || o.shape.find("toJSON") >= 0) return false;
  return true;
}

/** Eight words for each property: the key in quotes, a colon and a quote, and in the last one where that is, or 0 if it is left out. */
function findHeads(shape: Shape): boolean {
  "use noinline";
  if (shape.isDict || shape.hasIndices || shape.find("toJSON") >= 0 || !lacksToJSON(shape.proto)) return false;
  let hasLong = shape.headsEpoch & 1;
  if (shape.rare.heads.length < shape.count * 8) {
    const heads = new BigUint64Array(shape.count * 8);
    const one = new Uint8Array(128);
    for (let i = 0; i < shape.count; i++) {
      const key = shape.table.keys[i];
      if (typeof key !== "string" || (shape.flagsAt(i) & P.Enumerable) === 0) {
        hasLong = 1;
        continue;
      }
      if (key.length > 52 || (shape.flagsAt(i) & P.Accessor) !== 0) return false;
      const end = putQuoted(one, 0, key);
      if (end < 0 || end > 54) return false;
      store16(one, end, 0x223a);
      for (let k = 0; k < 7; k++) heads[i * 8 + k] = load64(one, k * 8);
      heads[i * 8 + 7] = u64(end + 1);
      if (end > 30) hasLong = 1;
    }
    shape.more().heads = heads;
  }
  shape.headsEpoch = (now() | hasLong) >>> 0;
  return true;
}

/** The lowest bit is left for shapes with long keys, or some that are left out. */
function now(): u32 {
  "use inline";
  return (epochs.protos << 1) >>> 0;
}

/** Of an ordinary object. */
export function hasHeads(shape: Shape): boolean {
  "use inline";
  return (shape.headsEpoch ^ now()) >>> 0 < 2 || findHeads(shape);
}

/** The shape of the arrays that have no `toJSON`. */
export function plainArrays(): Shape {
  const shape = realm.arrayShape;
  if (shape.headsEpoch !== now() && lacksToJSON(shape.proto)) shape.headsEpoch = now();
  return shape.headsEpoch === now() ? shape : NO_SHAPE;
}

/** Of an ordinary object. */
export function isQuickShape(shape: Shape): boolean {
  return shape.isDict ? !shape.hasIndices && shape.find("toJSON") < 0 && lacksToJSON(shape.proto) : hasHeads(shape);
}

/** What a dictionary had at first. */
export class Names {
  readonly keys: Shape["table"]["keys"];
  readonly flags: u8[];
  constructor(readonly shape: Shape) {
    this.keys = shape.table.keys.slice(0, shape.count);
    this.flags = shape.table.flags.slice(0, shape.count);
  }
}

export function isQuick(o: JSObject): boolean {
  return E.isOrdinary(o) ? isQuickShape(o.shape) : o instanceof JSArray && !o.sparse && o.ownShape === plainArrays();
}

/** One narrow unit, so many times. */
export function isSimpleGap(gap: string): boolean {
  for (let i = 0; i < gap.length; i++) if (gap.charCodeAt(i) !== gap.charCodeAt(0) || gap.charCodeAt(i) > 255) return false;
  return true;
}

export const MOST_INDENT = 191;
const DEEPEST = 64;
/** For a property. */
const ROOM = 640;

type Bytes = Uint8Array;
type Heads = BigUint64Array;
type Rest = View<Uint8Array>;

const enum Slot {
  Object,
  /** Or the length. */
  Shape,
  Next,
  Count,
}

function putDouble<W extends Width>(d: Cpu<W>, out: Bytes, x: number): Rest {
  "use noinline";
  check(out.length >= 64);
  const end = putNumber(d, out, 0, x);
  out[end] = 44;
  return out.subarray(end);
}

function putOther(out: Bytes, at: usize, v: JS): Int<-1, 140737488355328> {
  "use inline";
  if (isInt32(v)) return putInt(out, at, v);
  if (typeof v === "string") return putQuoted(out, at, v);
  if (v !== undefined) return -1;
  store32(out, at, 0x6c6c756e);
  return at + 4;
}

function putLine<W extends Width>(d: Cpu<W>, out: Bytes, at: usize, unit: u8, indent: u8): int {
  "use inline";
  out[at] = 10;
  for (let i = 0; i < indent; i += d.bytes) store(out, at + 1 + i, splat8(d, unit));
  return at + 1 + indent;
}

function putHead<W extends Width>(d: Cpu<W>, isLong: boolean, out: Bytes, at: usize, heads: Heads, from: int): int {
  "use inline";
  const first = as8(load(d, heads, from));
  if (d.bytes === 64 && !isLong) store(out, at, low(first));
  else store(out, at, first);
  if (d.bytes === 16) store(out, at + 16, as8(load(d, heads, from + 2)));
  if (d.bytes < 64 && isLong) store(out, at + 32, as8(load(d, heads, from + 4)));
  if (d.bytes === 16 && isLong) store(out, at + 48, as8(load(d, heads, from + 6)));
  return at + (int(heads[from + 7] & 255n) & 255);
}

/** After the comma or the brace. */
function putName<W extends Width>(d: Cpu<W>, lines: boolean, isLong: boolean, out: Bytes, heads: Heads, from: int, unit: u8, by: u8): int {
  "use inline";
  if (!lines) return putHead(d, isLong, out, 1, heads, from);
  const end = putHead(d, isLong, out, putLine(d, out, 1, unit, by), heads, from);
  store16(out, end, 0x2220);
  return end + 1;
}

const enum State {
  Running,
  /** By what is after the value. */
  Refused,
  Stopped,
}

/**
 * When it has to stop, the objects that are being written are put on the stack.
 * What writes a value puts a comma after it, and returns the room from there on, or none if it has stopped.
 */
export class Run implements Value {
  depth: Int<0, 64> = 1;
  /** The bracket of the innermost one has been written. */
  isBegun = false;
  /** And not for lack of room. */
  isStuck = false;
  private state = State.Running;
  private left: usize = 0;
  private arrays: Shape = NO_SHAPE;
  private readonly base: u32 = vm.top;
  private epoch: u32 = 0;
  /** The depth of those that may not have others in them. */
  private readonly last: Int<0, 63>;
  private readonly unit: u8;
  private readonly step: Int<0, 10>;

  constructor(
    o: JSObject,
    private readonly outer: u8,
    gap: string,
    room: int,
  ) {
    if (this.base > E.STACK_LIMIT) E.throwRange("Maximum call stack size exceeded.");
    this.step = gap.length;
    this.unit = gap.length === 0 ? 0 : gap.charCodeAt(0) & 255;
    this.last = Math.min(gap.length === 0 ? DEEPEST : Math.trunc(MOST_INDENT / gap.length) - outer, DEEPEST, room) - 1;
    this.keep(0, o, o instanceof JSArray ? o.elems.length : o.shape, 0);
  }

  private keep(depth: u8, o: JSObject, was: JS | Shape | Names, next: usize): void {
    const at = this.base + depth * Slot.Count;
    stack[at + Slot.Object] = o;
    stack[at + Slot.Shape] = was;
    stack[at + Slot.Next] = next | 0;
  }

  objectAt(depth: int): JSObject {
    return stack[this.base + depth * Slot.Count] as JSObject;
  }

  /** What the innermost one had at first, unless it is an array. */
  shape(): Shape | null {
    const shape = stack[this.base + (this.depth - 1) * Slot.Count + Slot.Shape];
    return shape instanceof Shape ? shape : shape instanceof Names ? shape.shape : null;
  }

  /** Of the innermost one, which is no array */
  keyAt(i: int): E.Key {
    const was = stack[this.base + (this.depth - 1) * Slot.Count + Slot.Shape];
    return (was instanceof Names ? was.keys[i] : (was as Shape).table.keys[i]) as E.Key;
  }

  /** The number of the value that somebody else has to write. */
  take(): i32 {
    const at = this.base + (this.depth - 1) * Slot.Count + Slot.Next;
    const i = stack[at] as i32;
    stack[at] = i + 1;
    return i;
  }

  /** False if all is written. */
  goOn(out: TextBuilder): boolean {
    setTop(this.base + DEEPEST * Slot.Count);
    this.arrays = plainArrays();
    this.epoch = now();
    const fits = out.write(2 * ROOM, room => widest(d => (this.step === 0 ? this.write(d, false, room) : this.write(d, true, room))));
    if (!fits) E.throwRange("Out of memory");
    setTop(this.base + this.depth * Slot.Count);
    return this.depth > 0;
  }

  private write<W extends Width, I extends Exact<boolean>>(d: Cpu<W>, lines: I, out: Bytes): int {
    let rest = out.subarray(0);
    rest[0] = this.isBegun ? 44 : this.shape() === null ? 91 : 123;
    this.state = State.Running;
    for (let depth = this.depth - 1; depth >= 0; depth--) {
      const o = this.objectAt(depth);
      const was = stack[this.base + depth * Slot.Count + Slot.Shape];
      const next = (stack[this.base + depth * Slot.Count + Slot.Next] as i32) >>> 0;
      if (o instanceof JSArray) rest = this.moreItems(d, lines, rest, o, depth, next, (was as i32) >>> 0);
      else if (was instanceof Names) rest = this.namedMembers(d, lines, rest, o, depth, next, was);
      else if ((was as Shape).isDict) rest = this.namedMembers(d, lines, rest, o, depth, next, null);
      else rest = this.anyMembers(d, lines, rest, o, depth, next, was as Shape);
      if (rest.length === 0) return out.length - this.left;
    }
    this.depth = 0;
    return out.length - rest.length;
  }

  private endAt(rest: Bytes): void {
    this.left = rest.length;
    this.isBegun = rest[0] === 44;
  }

  private refuse(rest: Bytes): Rest {
    "use noinline";
    this.endAt(rest);
    this.state = State.Refused;
    return rest.subarray(0, 0);
  }

  /** Before the value number `next`. */
  private stop(depth: u8, o: JSObject, was: JS | Shape | Names, next: usize, rest: Bytes): Rest {
    "use noinline";
    this.keep(depth, o, was, this.state === State.Refused ? next - 1 : next);
    if (this.state === State.Running) this.endAt(rest);
    if (this.state !== State.Stopped) {
      this.depth = depth + 1;
      this.isStuck = this.state === State.Refused;
    }
    this.state = State.Stopped;
    return rest.subarray(0, 0);
  }

  private stopMembers(depth: u8, o: PlainObject, next: usize, rest: Bytes): Rest {
    "use noinline";
    return this.stop(depth, o, o.ownShape, next, rest);
  }

  private indentAt(depth: int): u8 {
    "use inline";
    return Math.imul((this.outer + depth) | 0, this.step) & 255;
  }

  private unusual<W extends Width, I extends Exact<boolean>>(d: Cpu<W>, lines: I, rest: Bytes, at: usize, v: JS, depth: u8): Rest {
    "use noinline";
    if (v instanceof JSObject) {
      if (depth >= this.last || !E.isOrdinary(v) || !isQuickShape(v.shape)) return this.refuse(rest);
      rest[at] = 123;
      if (v.shape.isDict) return this.namedMembers(d, lines, rest.subarray(at), v, depth + 1, 0, null);
      return this.anyMembers(d, lines, rest.subarray(at), v, depth + 1, 0, v.shape);
    }
    return this.simple(rest, at, v);
  }

  private simple(rest: Bytes, at: usize, v: JS): Rest {
    "use noinline";
    check(at + 48 <= rest.length);
    const end = putOther(rest, at, v);
    if (end < 0 || end >= rest.length) return this.refuse(rest);
    rest[end] = 44;
    return rest.subarray(end);
  }

  private otherText<W extends Width>(d: Cpu<W>, rest: Bytes, at: usize, v: JS): Rest {
    "use noinline";
    return putLongText(d, rest, at, v, () => this.simple(rest, at, v));
  }

  private noText<W extends Width, I extends Exact<boolean>>(
    d: Cpu<W>, lines: I, isMember: boolean, rest: Bytes, at: usize, v: JS, depth: u8,
  ): Rest {
    "use inline";
    if (v instanceof PlainObject) {
      if (depth < this.last && v.ownShape.headsEpoch === this.epoch) {
        rest[at] = 123;
        return this.members(d, lines, rest.subarray(at), v, depth + 1);
      }
    } else if (v instanceof JSArray) {
      if (depth < this.last && v.ownShape === this.arrays && !v.sparse) {
        store32(rest, at, 0x2c5d5b);
        return v.elems.length > 0 ? this.items(d, lines, rest.subarray(at), v, depth + 1) : rest.subarray(at + 2);
      }
    } else if (isInt32(v)) {
      const n = v >>> 0;
      if (n < 1000000) {
        const after = putSmallInt(rest, at, n);
        rest[after] = 44;
        return rest.subarray(after);
      }
    } else if (typeof v === "number") {
      return putDouble(d, rest.subarray(at), v);
    } else if (v === true || v === null) {
      store64(rest, at, v === null ? 0x2c6c6c756en : 0x2c65757274n);
      return rest.subarray(at + 4);
    } else if (v === false) {
      store64(rest, at, 0x2c65736c6166n);
      return rest.subarray(at + 5);
    } else if (isMember && v === undefined) {
      return rest.subarray(0);
    }
    return this.unusual(d, lines, rest, at, v, depth);
  }

  /** It goes at `at`, where there is a quote. */
  private value<W extends Width, I extends Exact<boolean>>(
    d: Cpu<W>, lines: I, isMember: boolean, rest: Bytes, at: usize, v: JS, depth: u8,
  ): Rest {
    "use inline";
    return putShortText(d, rest, at, v, () => this.otherText(d, rest, at, v), () => this.noText(d, lines, isMember, rest, at, v, depth));
  }

  private close<W extends Width>(d: Cpu<W>, lines: boolean, rest: Bytes, depth: u8, bracket: u8): Rest {
    "use inline";
    const end = rest[0] !== 44 ? 1 : lines ? putLine(d, rest, 0, this.unit, this.indentAt(depth)) : 0;
    store16(rest, end, 0x2c00 | bracket);
    return rest.subarray(end + 1);
  }

  // These begin after a bracket or a comma, which is there.

  private members<W extends Width, I extends Exact<boolean>>(d: Cpu<W>, lines: I, out: Bytes, o: PlainObject, depth: u8): Rest {
    "use noinline";
    const heads = o.ownShape.rare.heads;
    const slots = o.slots;
    const count = Math.trunc(heads.length / 8);
    const indent = lines ? this.indentAt(depth + 1) : 0;
    check(count <= slots.length);
    let rest = out.subarray(0);
    for (let i: usize = 0; ; i++) {
      if (rest.length < ROOM) return this.stopMembers(depth, o, i, rest);
      if (i >= count) return this.close(d, lines, rest, depth, 125);
      const v = slots[i];
      rest = this.value(d, lines, true, rest, putName(d, lines, false, rest, heads, i * 8, this.unit, indent), v, depth);
    }
  }

  private anyMembers<W extends Width, I extends Exact<boolean>>(
    d: Cpu<W>, lines: I, out: Bytes, o: JSObject, depth: u8, from: u32, was: Shape,
  ): Rest {
    "use noinline";
    const heads = was.rare.heads;
    const count = Math.trunc(heads.length / 8);
    const indent = lines ? this.indentAt(depth + 1) : 0;
    const isChanged = o.shape !== was;
    let rest = out.subarray(0);
    for (let i: usize = from; ; i++) {
      if (rest.length < ROOM) return this.stop(depth, o, was, i, rest);
      if (i >= count) return this.close(d, lines, rest, depth, 125);
      if (heads[i * 8 + 7] === 0n) continue;
      if (isChanged) rest = this.refuse(rest);
      else rest = this.value(d, lines, true, rest, putName(d, lines, true, rest, heads, i * 8, this.unit, indent), o.slot(i), depth);
    }
  }

  /** `was`: null if no script has run since it was begun. */
  private namedMembers<W extends Width, I extends Exact<boolean>>(
    d: Cpu<W>, lines: I, out: Bytes, o: JSObject, depth: u8, from: u32, was: Names | null,
  ): Rest {
    "use noinline";
    const shape = o.shape;
    const keys = was !== null ? was.keys : shape.table.keys;
    const flags = was !== null ? was.flags : shape.table.flags;
    const count = was !== null ? keys.length : shape.count;
    const indent = lines ? this.indentAt(depth + 1) : 0;
    const isChanged = was !== null && was.shape !== shape;
    let rest = out.subarray(0);
    for (let i: usize = from; ; i++) {
      if (rest.length < ROOM) return this.stop(depth, o, was ?? new Names(shape), i, rest);
      if (i >= count) return this.close(d, lines, rest, depth, 125);
      const key = keys[i];
      if (typeof key !== "string" || (flags[i] & P.Enumerable) === 0) continue;
      const at = lines ? putLine(d, rest, 1, this.unit, indent) : 1;
      rest[at] = 34;
      const left = putShortText(d, rest, at, key, () => rest.subarray(0, 0), () => rest.subarray(0, 0)).length;
      const end = left !== 0 ? rest.length - left : putQuoted(rest, at, key);
      if (end < 0 || end > 511 || isChanged || (flags[i] & P.Accessor) !== 0) {
        rest = this.refuse(rest);
      } else {
        store32(rest, end, lines ? 0x22203a : 0x223a);
        rest = this.value(d, lines, true, rest, end + (lines ? 2 : 1), o.slot(i), depth);
      }
    }
  }

  private someItems<W extends Width, I extends Exact<boolean>>(
    d: Cpu<W>, lines: I, out: Bytes, a: JSArray, depth: u8, next: usize, end: u32,
  ): Rest {
    "use inline";
    const elems = a.elems;
    const indent = lines ? this.indentAt(depth + 1) : 0;
    let rest = out.subarray(0);
    for (let i = next; ; i++) {
      if (rest.length < ROOM) return this.stop(depth, a, end | 0, i, rest);
      if (i >= end) return this.close(d, lines, rest, depth, 93);
      const v = i < elems.length ? elems[i] : EMPTY;
      if (v === EMPTY) {
        rest = this.refuse(rest);
      } else {
        const at = lines ? putLine(d, rest, 1, this.unit, indent) : 1;
        rest[at] = 34;
        rest = this.value(d, lines, false, rest, at, v, depth);
      }
    }
  }

  private items<W extends Width, I extends Exact<boolean>>(d: Cpu<W>, lines: I, out: Bytes, a: JSArray, depth: u8): Rest {
    "use noinline";
    return this.someItems(d, lines, out, a, depth, 0, a.elems.length);
  }

  private moreItems<W extends Width, I extends Exact<boolean>>(
    d: Cpu<W>, lines: I, out: Bytes, a: JSArray, depth: u8, next: usize, end: u32,
  ): Rest {
    "use noinline";
    return this.someItems(d, lines, out, a, depth, next, end);
  }
}
