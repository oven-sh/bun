// Whether two accesses to memory can meet.
import { i64, int, wrapI64 } from "dough";
import { isInRows } from "./arm64/neon.ts";
import { Place } from "./build.ts";
import { Fl, Fn, Ins, Op, resolvedSoFar, sizeOf, Ty } from "./ir.ts";
import { knownOf } from "./known.ts";
import { Library, World } from "./world.ts";

const DEPTH = 4;
/** The size of what may go on for any length, in both directions. */
export const ANY_SIZE = -1;

const isObject = (v: Ins): boolean => v.op === Op.Slot || (v.op === Op.Global && v.x !== 0) || (v.fl & Fl.Restrict) !== 0;

export const isReadOnly = (v: Ins): boolean => v.op === Op.Param && (v.fl & Fl.ReadOnly) !== 0;

function isShort(v: Ins): boolean {
  v = resolvedSoFar(v);
  return v.op === Op.Zext || v.op === Op.Sext || ((v.op === Op.Shl || v.op === Op.Mul) && v.b.isConst && isShort(v.a));
}

/** What an address has been computed from. Where a walk has not been yet, operands may have been replaced. */
export function rootOf(v: Ins, depth: int = DEPTH): Ins {
  for (v = resolvedSoFar(v); v.op === Op.Add && v.b.isConst;) v = resolvedSoFar(v.a);
  if (v.op !== Op.Add || depth === 0) return v;
  const a = rootOf(v.a, depth - 1);
  if (isObject(a)) return (v.fl & Fl.Counts) === 0 || isShort(v.b) ? a : v;
  const b = rootOf(v.b, depth - 1);
  if (isObject(b)) return (v.fl & Fl.Counts) === 0 || isShort(v.a) ? b : v;
  const isDistance = (x: Ins): boolean => x.op === Op.Shl || x.op === Op.Mul || x.op === Op.Zext || x.op === Op.Sext;
  return isDistance(b) ? a : isDistance(a) ? b : v;
}

/** Finds the slots, and what is restricted, whose addresses go nowhere but into accesses. */
export function findEscapes(world: World, fn: Fn, by: Ins[][] | null = null): void {
  for (const s of fn.slots) s.escapes = false;
  const epoch = ++fn.epoch;
  const counts = (v: Ins): boolean => v.op === Op.Slot || v.mark === epoch;
  const escape = (v: Ins, user: Ins): void => {
    if (!counts(v)) return;
    const root = rootOf(v);
    if (root.op === Op.Slot) {
      fn.slots[root.x].escapes = true;
      by?.[root.x].push(user);
    } else if ((root.fl & Fl.Restrict) !== 0) root.fl &= ~Fl.Safe;
  };
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if ((i.fl & Fl.Restrict) !== 0) {
        i.fl |= Fl.Safe;
        i.mark = epoch;
      }
      if (i.op === Op.Load || i.op === Op.Copy || i.op === Op.Fill || i.op === Op.Cmp || i.op === Op.Prefetch) continue;
      if (i.op === Op.Add) {
        if (!counts(i.a) && !counts(i.b)) continue;
        i.mark = epoch;
        const root = rootOf(i);
        if (rootOf(i.a) !== root) escape(i.a, i);
        if (rootOf(i.b) !== root) escape(i.b, i);
        if (rootOf(i, DEPTH - 1) !== root) escape(root, i);
        continue;
      }
      if (i.n > 0 && i.op !== Op.Store) escape(i.a, i);
      if (i.n > 1) escape(i.b, i);
      if (i.n > 2) escape(i.c, i);
      const list = i.list;
      if (list === null || (i.op === Op.Ret && list.every(v => v.op === Op.Param))) continue;
      const what = i.op === Op.Call && (i.fl & Fl.Direct) !== 0 ? world.library[i.x] : Library.Unknown;
      if (what === Library.Reads || what === Library.Memcmp || (what >= Library.Memcpy && what <= Library.Memset && i.uses === 0)) continue;
      for (let k = 0; k < list.length; k++)
        if (i.op !== Op.Call || (fn.sites[i.y].places[k] & (Place.NoEscape | Place.Copy)) === 0) escape(list[k], i);
    }
  }
  for (const b of fn.blocks) for (const phi of b.phis) for (const v of phi.args) escape(v, phi);
}

/** A base, an index times a power of two, and a distance. */
export class Parts {
  index: Ins | null = null;
  shift: int = 0;
  offset: i64 = 0n;

  constructor(public base: Ins) {
    if (base.op !== Op.Add) return;
    const isIndex = (x: Ins): boolean => x.op === Op.Shl || x.op === Op.Zext || x.op === Op.Sext;
    let index = isIndex(base.a) && !isIndex(base.b) ? base.a : base.b;
    this.base = index === base.a ? base.b : base.a;
    for (; this.base.op === Op.Add && this.base.b.isConst; this.base = this.base.a) this.offset = wrapI64(this.offset + this.base.b.imm);
    for (; index.op === Op.Add && index.b.isConst; index = index.a) this.offset = wrapI64(this.offset + index.b.imm);
    if (index.op === Op.Shl && index.b.isConst && index.b.imm < 16n) {
      this.shift = int(index.b.imm & 15n);
      index = index.a;
    }
    for (; index.op === Op.Add && index.b.isConst; index = index.a)
      this.offset = wrapI64(this.offset + wrapI64(index.b.imm << i64(this.shift)));
    this.index = index;
  }
}

const SMALL: i64 = 0x10000000000n;

function mayMeetOnBase(a: Ins, aOffset: i64, aSize: int, b: Ins, bOffset: i64, bSize: int): boolean {
  const [x, y] = [new Parts(a), new Parts(b)];
  if (x.base !== y.base) return true;
  let low = wrapI64(bOffset + y.offset - aOffset - x.offset);
  let high = low;
  if (low > SMALL || low < -SMALL) return true;
  if (x.index !== y.index || x.shift !== y.shift) {
    const step = i64(1) << i64(Math.min(x.index === null ? 16 : x.shift, y.index === null ? 16 : y.shift));
    const rest = low & (step - 1n);
    if (rest >= i64(aSize) && rest + i64(bSize) <= step) return false;
    for (const it of [x, y]) {
      const index = it.index;
      if (index === null) continue;
      const k = knownOf(index, index.block);
      if ((k.low < -0x100000000n && k.high > 0x100000000n) || k.low > 0x100000000n || k.high < -0x100000000n) return true;
      const [least, most] = [
        k.low < -0x100000000n ? -SMALL * 256n : k.low << i64(it.shift),
        k.high > 0x100000000n ? SMALL * 256n : k.high << i64(it.shift),
      ];
      low += it === y ? least : -most;
      high += it === y ? most : -least;
    }
  }
  return low < i64(aSize) && high > i64(-bSize);
}

export class Aliases {
  constructor(
    readonly world: World,
    readonly fn: Fn,
  ) {}

  isPrivate(root: Ins): boolean {
    return root.op === Op.Slot && !this.fn.slots[root.x].escapes;
  }

  /** Calls only get there by way of their arguments. */
  private isHidden(root: Ins): boolean {
    return this.isPrivate(root) || (root.op === Op.Param && (~root.fl & (Fl.ForResult | Fl.Safe)) === 0);
  }

  private areApart(x: Ins, y: Ins): boolean {
    if (x.op === Op.Above) return x.x === 0 && y.op !== Op.Above;
    if (x.op === Op.Slot)
      return (
        isObject(y) || y.op === Op.Param || y.op === Op.Above || y.op === Op.Global || y.op === Op.Imported || !this.fn.slots[x.x].escapes
      );
    if (x.op === Op.Global) return x.x !== 0 && isObject(y) && (y.op !== Op.Global || x.x !== y.x);
    // A library may have several names for a variable.
    if (x.op === Op.Imported) return isObject(y);
    return (x.fl & Fl.Restrict) !== 0 && (y.op === Op.Param || isObject(y) || (x.fl & Fl.Safe) !== 0);
  }

  mayMeet(a: Ins, aOffset: i64, aSize: int, aTag: i32, b: Ins, bOffset: i64, bSize: int, bTag: i32): boolean {
    const isBounded = aSize !== ANY_SIZE && bSize !== ANY_SIZE;
    if (a === b) return !isBounded || (aOffset < bOffset + i64(bSize) && bOffset < aOffset + i64(aSize));
    if (!this.world.mayBeSame(aTag >>> 0, bTag >>> 0)) return false;
    const [x, y] = [rootOf(a), rootOf(b)];
    if (x !== y) return !this.areApart(x, y) && !this.areApart(y, x);
    return !isBounded || mayMeetOnBase(a, aOffset, aSize, b, bOffset, bSize);
  }

  /** `unless`: what is said of an argument that does not count. */
  private mayCallReach(i: Ins, a: Ins, unless: u32): boolean {
    const [root, places] = [rootOf(a), this.fn.sites[i.y].places];
    return !this.isHidden(root) || i.args.some((v, k) => v.ty === Ty.I64 && (places[k] & unless) === 0 && rootOf(v) === root);
  }

  /** The instruction writes memory. */
  mayChange(i: Ins, a: Ins, offset: i64, size: int, tag: i32): boolean {
    if (isReadOnly(rootOf(a))) return false;
    switch (i.op) {
      case Op.Store:
        if ((i.fl & (Fl.Reads | Fl.Once)) === Fl.Reads && !this.isPrivate(rootOf(a))) return true;
        return this.mayMeet(a, offset, size, tag, i.a, i.imm, sizeOf(i.x), i.y);
      case Op.Load:
        return (i.fl & Fl.Writes) !== 0 && !this.isPrivate(rootOf(a));
      case Op.Copy:
      case Op.Fill:
        return this.mayMeet(a, offset, size, tag, i.a, 0n, int(i.imm), 0);
      case Op.Lanes:
        if (isInRows(i)) return this.mayMeet(a, offset, size, tag, i.a, i.imm, 64, 0);
        break;
      case Op.Call: {
        const what = (i.fl & Fl.Direct) !== 0 ? this.world.library[i.x] : Library.Unknown;
        if (what >= Library.Memcpy && what <= Library.Memset) return this.mayMeet(a, offset, size, tag, i.args[0], 0n, ANY_SIZE, 0);
        return this.mayCallReach(i, a, Place.ReadOnly);
      }
    }
    return !this.isPrivate(rootOf(a));
  }

  /** The instruction reads memory. */
  maySee(i: Ins, a: Ins, offset: i64, size: int, tag: i32): boolean {
    if ((i.fl & Fl.Volatile) !== 0 && i.changes && !this.isPrivate(rootOf(a))) return true;
    switch (i.op) {
      case Op.Load:
        return (i.fl & Fl.Fixed) === 0 && this.mayMeet(a, offset, size, tag, i.a, i.imm, sizeOf(i.x), i.y);
      case Op.Copy:
        return this.mayMeet(a, offset, size, tag, i.b, 0n, int(i.imm), 0);
      case Op.Lanes:
        if (isInRows(i)) return this.mayMeet(a, offset, size, tag, i.a, i.imm, 64, 0);
        break;
      case Op.Ret: {
        const root = rootOf(a);
        return root.op !== Op.Slot && root.op !== Op.Above;
      }
      case Op.Call: {
        const what = (i.fl & Fl.Direct) !== 0 ? this.world.library[i.x] : Library.Unknown;
        if (what === Library.Memset) return false;
        if (what >= Library.Reads && what <= Library.Memcmp)
          return i.args.some(v => v.ty === Ty.I64 && !v.isConst && this.mayMeet(a, offset, size, tag, v, 0n, ANY_SIZE, 0));
        return this.mayCallReach(i, a, Place.Fills);
      }
    }
    return !this.isPrivate(rootOf(a));
  }
}
