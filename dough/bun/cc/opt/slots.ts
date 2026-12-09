// Objects in the frame that are only loaded from and stored to at known places become values.
import { i64, int, u64, wrapI64 } from "dough";
import { Place } from "./build.ts";
import { drop, eachOperand, Fl, Fn, Ins, insertBefore, Op, resolved, sizeOf, Ty, unsignedOf, valueOf, inEachByte } from "./ir.ts";
import { lowBits } from "./known.ts";
import { Ahead } from "./lanes.ts";
import { sweep } from "./order.ts";
import { promote } from "./promote.ts";
import { Feature } from "./world.ts";

const MOST_BYTES = 256;
const MOST_MIRRORED = 2048;
const MOST_LANES = 6;
const MOST_BYTES_LENT = 64;
const MOST_LENT = 2;
const NONE = 255;

const enum Byte {
  /** An access starts or ends ahead of it. */
  Edge = 1,
  /** An access goes on with it. */
  Inner = 2,
  /** One that cannot be done in parts. */
  Whole = 4,
  Integer = 8,
  Touched = 16,
  Copied = 32,
  /** A store starts or ends ahead of it. */
  EdgeOfStore = 64,
  EdgeOfCopy = 128,
}

class Cut {
  isBad = false;
  readonly bytes: Uint8Array;
  /** By byte: the type of the widest access that starts there, and then that of the piece. */
  readonly types: Uint8Array;
  // By byte: where the piece starts and ends, and its variable.
  readonly start: Uint16Array;
  readonly end: Uint16Array;
  readonly variable: Int32Array;
  /** It gets nothing but copies of the same bytes, from memory or from its like. Then each way to read it has a variable of its own. */
  mirrors = true;
  copiedFrom = -1;
  copiedUntil = -1;
  readonly views = new Map<int, i32>();

  constructor(
    readonly size: i32,
    private readonly numbers: i32,
  ) {
    this.bytes = new Uint8Array(size + 1);
    this.types = new Uint8Array(size + 1);
    this.types.fill(NONE);
    this.start = new Uint16Array(size + 1);
    this.end = new Uint16Array(size + 1);
    this.variable = new Int32Array(size + 1);
  }

  touch(at: int, mt: Ty, isStore: boolean): void {
    const end = at + sizeOf(mt);
    if (this.types[at] === NONE || sizeOf(this.types[at]) < sizeOf(mt)) this.types[at] = mt;
    for (let k = at; k < end; k++)
      this.bytes[k] |=
        Byte.Touched | (mt <= Ty.I64 ? Byte.Integer : 0) | (k === at ? 0 : mt <= Ty.I64 ? Byte.Inner : Byte.Inner | Byte.Whole);
    this.bytes[at] |= isStore ? Byte.Edge | Byte.EdgeOfStore : Byte.Edge;
    this.bytes[end] |= isStore ? Byte.Edge | Byte.EdgeOfStore : Byte.Edge;
  }

  isInParts(at: int, size: int): boolean {
    for (let k = at + 1; k < at + size; k++) if ((this.bytes[k] & Byte.Edge) !== 0) return true;
    return false;
  }

  /** The type of what is going to start there, or `NONE` */
  partAt(at: int): int {
    const mt = this.types[at];
    for (let k = at + 1; mt <= Ty.I64 && k < at + sizeOf(mt); k++)
      if ((this.bytes[k] & Byte.EdgeOfStore) !== 0 && !this.isInAddress(k)) return unsignedOf(1 << (31 - Math.clz32(k - at)));
    return mt;
  }

  /** The sixteen bytes are cut as a vector may be. */
  hasLanes(from: int): boolean {
    let count = 0;
    for (let at = from; at < from + 16; at = this.end[at], count++) {
      const size = this.end[at] - at;
      if (this.start[at] !== at || size > 8 || size <= 0 || ((at - from) & (size - 1)) !== 0) return false;
    }
    return count <= MOST_LANES;
  }

  isUntouched(at: int, size: int): boolean {
    for (let k = at; k < at + size; k++) if ((this.bytes[k] & Byte.Touched) !== 0) return false;
    return true;
  }

  private isInAddress(at: int): boolean {
    return (at & 7) !== 0 && (at | 7) < this.size && ((this.numbers >> (at >> 3)) & 1) === 0;
  }

  private add(fn: Fn, at: int, end: int): void {
    let isInteger = this.types[at] === NONE || sizeOf(this.types[at]) !== end - at;
    for (let k = at; k < end; k++) isInteger ||= end - at <= 8 && (this.bytes[k] & Byte.Integer) !== 0;
    if (isInteger) this.types[at] = unsignedOf(end - at);
    this.isBad ||= sizeOf(this.types[at]) !== end - at;
    for (let k = at; k <= end; k += 8) this.isBad ||= this.isInAddress(k);
    this.start.fill(at, at, end);
    this.end.fill(end, at, end);
    this.variable.fill(fn.variables.push(valueOf(this.types[at])) - 1, at, end);
  }

  /** What is stored to in parts is kept in parts, unless it may be an address. What no load or store touches is cut where copies start and end, and at words. */
  plan(fn: Fn): void {
    for (let at = 1; at < this.size; at++)
      if ((this.bytes[at] & Byte.Edge) !== 0 && this.isInAddress(at)) this.touch(at & -8, Ty.I64, false);
    for (let at = 0, end = 1; at < this.size; at = end++) {
      if ((this.bytes[at] & Byte.Touched) === 0) {
        if ((this.bytes[at] & Byte.Copied) === 0) continue;
        while (end < this.size && (end & 7) !== 0 && (this.bytes[end] & (Byte.Touched | Byte.EdgeOfCopy | Byte.Copied)) === Byte.Copied)
          end++;
        end = at + Math.min(1 << (31 - Math.clz32(end - at)), (at | 8) & -(at | 8));
        this.add(fn, at, end);
        continue;
      }
      let [some, isWhole] = [0, false];
      for (; (this.bytes[end] & Byte.Inner) !== 0; end++) {
        some |= this.bytes[end];
        isWhole ||= (this.bytes[end] & (Byte.Edge | Byte.Whole)) === (Byte.Edge | Byte.Whole);
      }
      if (isWhole || (some & Byte.EdgeOfStore) === 0) {
        let more = end;
        while ((more & 7) !== 0 && (this.bytes[more] & ~Byte.Edge) === Byte.Copied) more++;
        if ((this.bytes[at] & (Byte.Integer | Byte.EdgeOfStore)) === Byte.Integer && (more - at === 4 || more - at === 8)) end = more;
        this.add(fn, at, end);
        continue;
      }
      for (let next = at + 1; at < end; at = next++) {
        while ((this.bytes[next] & Byte.Edge) === 0 || this.isInAddress(next)) next++;
        next = at + (1 << (31 - Math.clz32(next - at)));
        this.add(fn, at, next);
      }
    }
  }
}

class Splitter {
  private readonly cuts: (Cut | null)[];
  private readonly accesses: Ins[] = [];

  constructor(private readonly fn: Fn) {
    this.cuts = fn.slots.map(s => (s.size <= MOST_MIRRORED && s.incoming < 0 && s.outgoing < 0 ? new Cut(s.size, s.numbers) : null));
  }

  private offsetOf(a: Ins): i64 {
    let offset: i64 = 0n;
    for (; a.op === Op.Add && a.b.isConst; a = a.a) offset = wrapI64(offset + a.b.imm);
    return offset;
  }

  private cutOf(a: Ins): Cut | null {
    while (a.op === Op.Add && a.b.isConst) a = a.a;
    const cut = a.op === Op.Slot ? this.cuts[a.x] : null;
    return cut !== null && !cut.isBad ? cut : null;
  }

  private spoil(v: Ins): void {
    const cut = this.cutOf(v);
    if (cut !== null) cut.isBad = true;
  }

  private check(a: Ins, offset: i64, size: i64): void {
    const cut = this.cutOf(a);
    const at = wrapI64(this.offsetOf(a) + offset);
    if (cut !== null && (at < 0n || at + size > i64(cut.size))) cut.isBad = true;
  }

  private survey(): void {
    for (const b of this.fn.blocks) {
      for (const phi of b.phis) eachOperand(phi, v => this.spoil(v));
      for (let i = b.first; i !== null; i = i.next) {
        if (i.op === Op.Add && i.b.isConst) continue;
        if (i.op < Op.Load || i.op > Op.Fill || (i.fl & Fl.Volatile) !== 0) {
          eachOperand(i, v => this.spoil(v));
          continue;
        }
        if (i.op === Op.Store) this.spoil(i.b);
        if (i.op === Op.Copy && this.cutOf(i.a) === this.cutOf(i.b)) this.spoil(i.a);
        if (i.op === Op.Copy) this.check(i.b, 0n, i.imm);
        this.check(i.a, i.op <= Op.Store ? i.imm : 0n, i.op <= Op.Store ? i64(sizeOf(i.x)) : i.imm);
        const cut = this.cutOf(i.a);
        if (cut === null && (i.op !== Op.Copy || this.cutOf(i.b) === null)) continue;
        this.accesses.push(i);
        if (cut !== null && i.op <= Op.Store) cut.touch(int(this.offsetOf(i.a) + i.imm), i.x, i.op === Op.Store);
      }
    }
  }

  /** Sixteen bytes that are only moved have been a copy. They are one again if a slot has them in parts. */
  private reopen(): boolean {
    const fn = this.fn;
    const placeOf = (i: Ins): int => int(this.offsetOf(i.a) + i.imm);
    const moves = (i: Ins): boolean => i.x === Ty.V128 && i.y === 0 && (i.fl & (Fl.Once | Fl.Volatile | Fl.Stays | Fl.Pretended)) === 0;
    const isInParts = (i: Ins): boolean => this.cutOf(i.a)?.isInParts(placeOf(i), 16) === true && !fn.slots[slotOf(i.a).x].isReopened;
    if (!this.accesses.some(i => i.op <= Op.Store && moves(i) && isInParts(i))) return false;
    const stores = new Map<Ins, Ins[]>();
    for (const b of fn.blocks)
      for (let i = b.first; i !== null; i = i.next)
        if (i.op === Op.Store && moves(i) && i.b.op === Op.Load && moves(i.b)) stores.set(i.b, [...(stores.get(i.b) ?? []), i]);
    const copy = (to: Ins, from: Ins, at: Ins): void => {
      const it = insertBefore(at, fn.make2(Op.Copy, Ty.Void, to, from));
      it.imm = 16n;
      it.fl = Fl.Reads | Fl.Writes;
    };
    const address = (i: Ins): Ins => (i.imm === 0n ? i.a : insertBefore(i, fn.make2(Op.Add, Ty.I64, i.a, fn.const(Ty.I64, i.imm))));
    const isOnlyMoved = (load: Ins): boolean => stores.get(load)!.length === load.uses;
    const seen = [...stores.keys()].filter(load => isOnlyMoved(load) && (isInParts(load) || stores.get(load)!.some(isInParts)));
    for (const load of seen) {
      const all = stores.get(load)!;
      const like = this.cutOf(load.a) !== null ? load : all.length === 1 ? all[0] : null;
      const at = like === null ? 1 : placeOf(like);
      const between = fn.newSlot(16, 8, like === null || (at & 7) !== 0 ? 0 : (fn.slots[slotOf(like.a).x].numbers >> (at >> 3)) & 3);
      copy(between, address(load), load);
      for (const store of all) copy(address(store), between, store);
      for (const i of [...all, load]) {
        if (this.cutOf(i.a) !== null) fn.slots[slotOf(i.a).x].isReopened = true;
        drop(i);
      }
    }
    return seen.length > 0;
  }

  private findMirrors(): void {
    for (const i of this.accesses) {
      const to = i.op === Op.Load ? null : this.cutOf(i.a);
      if (to === null) continue;
      to.mirrors &&= i.op === Op.Copy;
      if (!to.mirrors) continue;
      const [from, until] = [int(this.offsetOf(i.a)), int(this.offsetOf(i.a) + i.imm)];
      to.mirrors = to.copiedFrom < 0 || (to.copiedFrom === from && to.copiedUntil === until);
      [to.copiedFrom, to.copiedUntil] = [from, until];
    }
    for (const i of this.accesses) {
      const read = i.op === Op.Load ? this.cutOf(i.a) : i.op === Op.Copy ? this.cutOf(i.b) : null;
      if (read === null) continue;
      const from = int(i.op === Op.Load ? this.offsetOf(i.a) + i.imm : this.offsetOf(i.b));
      read.mirrors &&= from >= read.copiedFrom && from + (i.op === Op.Load ? sizeOf(i.x) : int(i.imm)) <= read.copiedUntil;
    }
    for (let changed = true; changed;) {
      changed = false;
      for (const i of this.accesses) {
        const [to, from] = [this.cutOf(i.a), i.op === Op.Copy ? this.cutOf(i.b) : null];
        if (to === null || from === null || !to.mirrors || from.mirrors) continue;
        to.mirrors = false;
        changed = true;
      }
    }
    for (const cut of this.cuts) if (cut !== null && cut.size > MOST_BYTES) cut.isBad ||= !cut.mirrors;
    for (let changed = true; changed;) {
      changed = false;
      for (const i of this.accesses) {
        const from = i.op === Op.Copy && i.imm > i64(MOST_BYTES) && this.cutOf(i.a) === null ? this.cutOf(i.b) : null;
        if (from !== null) changed = from.isBad = true;
      }
    }
  }

  private viewOf(cut: Cut, at: int, mt: Ty): i32 {
    const key = at * 16 + (mt <= Ty.I64 ? unsignedOf(sizeOf(mt)) : mt);
    if (!cut.views.has(key)) cut.views.set(key, this.fn.variables.push(valueOf(mt)) - 1);
    return cut.views.get(key)!;
  }

  private findViews(): void {
    for (const i of this.accesses) {
      const [to, from] = [this.cutOf(i.a), i.op === Op.Copy ? this.cutOf(i.b) : null];
      if (i.op === Op.Load && to?.mirrors === true) this.viewOf(to, int(this.offsetOf(i.a) + i.imm), i.x);
      else if (from?.mirrors === true && to?.mirrors !== true)
        this.eachPiece(i, (done, mt) => void this.viewOf(from, int(this.offsetOf(i.b)) + done, mt));
    }
    for (let changed = true; changed;) {
      changed = false;
      for (const i of this.accesses) {
        const [to, from] = [this.cutOf(i.a), i.op === Op.Copy ? this.cutOf(i.b) : null];
        if (to === null || from === null || !to.mirrors) continue;
        const known = from.views.size;
        for (const key of [...to.views.keys()]) this.viewOf(from, (key >> 4) - to.copiedFrom + int(this.offsetOf(i.b)), key & 15);
        changed ||= from.views.size > known;
      }
    }
  }

  private mirror(i: Ins, to: Cut): void {
    const [fn, from] = [this.fn, this.cutOf(i.b)];
    const values = [...to.views.keys()].map(key => {
      const done = (key >> 4) - to.copiedFrom;
      return from === null
        ? insertBefore(i, fn.load(key & 15, i.b, i64(done), 0))
        : this.read(from, int(this.offsetOf(i.b)) + done, key & 15, i);
    });
    [...to.views.values()].forEach((variable, k) => void (insertBefore(i, fn.make1(Op.Set, Ty.Void, values[k])).x = variable));
  }

  /** What is copied from one to the other is cut alike where nothing else has been said. */
  private spread(): void {
    for (let changed = true, turns = 0; changed && turns < 4; turns++) {
      changed = false;
      for (const i of this.accesses) {
        const [to, from] = [this.cutOf(i.a), this.cutOf(i.b)];
        if (i.op !== Op.Copy || to === null || from === null || from.mirrors) continue;
        const [there, here] = [int(this.offsetOf(i.a)), int(this.offsetOf(i.b))];
        for (let k = 0; k < int(i.imm); k++) {
          const [x, y] = [to.partAt(there + k), from.partAt(here + k)];
          const [cut, at, mt] = [x === NONE ? to : from, x === NONE ? there + k : here + k, x === NONE ? y : x];
          if (mt === NONE || k + sizeOf(mt) > int(i.imm) || !cut.isUntouched(at, sizeOf(mt))) continue;
          cut.touch(at, mt, false);
          changed = true;
        }
      }
    }
  }

  private plan(): void {
    for (const i of this.accesses) {
      for (const a of i.op === Op.Copy ? [i.a, i.b] : i.op === Op.Fill ? [i.a] : []) {
        const cut = this.cutOf(a);
        if (cut === null) continue;
        const [from, until] = [int(this.offsetOf(a)), int(this.offsetOf(a) + i.imm)];
        for (let k = from; k < until; k++) cut.bytes[k] |= Byte.Copied;
        cut.bytes[from] |= Byte.Edge | Byte.EdgeOfCopy;
        cut.bytes[until] |= Byte.Edge | Byte.EdgeOfCopy;
      }
    }
    for (const cut of this.cuts) if (cut !== null && !cut.isBad && !cut.mirrors) cut.plan(this.fn);
  }

  /** A vector is read and written as a whole, or by lanes. */
  private checkVectors(): void {
    const needs = (mt: Ty): u32 => (mt === Ty.V128 ? Feature.Sse4 : mt === Ty.V256 ? Feature.Avx2 : Feature.Avx512);
    for (const i of this.accesses) {
      for (const a of i.op === Op.Copy ? [i.a, i.b] : [i.a]) {
        const cut = this.cutOf(a);
        if (cut === null || cut.mirrors) continue;
        const from = int(this.offsetOf(a) + (i.op <= Op.Store ? i.imm : i64(0)));
        const until = from + (i.op <= Op.Store ? sizeOf(i.x) : int(i.imm));
        for (let at = cut.start[from]; at < until; at = cut.end[at]) {
          if (cut.types[at] <= Ty.F64 || !(at < from || cut.end[at] > until || (i.op === Op.Fill && i.x !== 0))) continue;
          const isLane = i.op <= Op.Store && i.x <= Ty.F64 && at <= from && ((from - at) & (until - from - 1)) === 0;
          cut.isBad ||= !isLane || (this.fn.features & needs(cut.types[at])) === 0;
        }
        if (i.op !== Op.Copy) continue;
        const other = this.cutOf(a === i.a ? i.b : i.a);
        const by = int(this.offsetOf(a === i.a ? i.b : i.a)) - from;
        for (let at = cut.start[from]; other !== null && !other.mirrors && at < until; at = cut.end[at]) {
          if (cut.types[at] <= Ty.F64 || (at >= from && other.start[at + by] === at + by && other.types[at + by] === cut.types[at]))
            continue;
          const isWithin = at >= from && cut.end[at] <= until && cut.types[at] === Ty.V128;
          other.isBad ||= !isWithin || !other.hasLanes(at + by) || (this.fn.features & Feature.Sse4) === 0;
        }
      }
    }
  }

  private as(v: Ins, ty: Ty, at: Ins): Ins {
    if (v.ty === ty) return v;
    return insertBefore(at, this.fn.make1(!v.isInt || ty > Ty.I64 ? Op.Bitcast : ty === Ty.I64 ? Op.Zext : Op.Trunc, ty, v));
  }

  private shift(op: Op, v: Ins, bytes: int, at: Ins): Ins {
    return bytes === 0 ? v : insertBefore(at, this.fn.make2(op, v.ty, v, this.fn.int(bytes * 8)));
  }

  private get(cut: Cut, start: int, at: Ins): Ins {
    const i = insertBefore(at, this.fn.make(Op.Get, valueOf(cut.types[start])));
    i.x = cut.variable[start];
    return i;
  }

  /** The bits above those of a narrow integer are left open. */
  private read(cut: Cut, from: int, mt: Ty, at: Ins): Ins {
    if (cut.mirrors) {
      const i = insertBefore(at, this.fn.make(Op.Get, valueOf(mt)));
      i.x = this.viewOf(cut, from, mt);
      return i;
    }
    const [size, start] = [sizeOf(mt), cut.start[from]];
    if (start === from && cut.end[from] === from + size) return this.as(this.get(cut, from, at), valueOf(mt), at);
    if (cut.types[start] > Ty.F64) return new Ahead(this.fn, at).extract(this.get(cut, start, at), mt, from - start);
    if (mt === Ty.V128) {
      let lanes = this.fn.vector(0n, 0n);
      for (let k = from; k < from + size; k = cut.end[k])
        lanes = new Ahead(this.fn, at).insert(lanes, cut.types[k], k - from, this.get(cut, k, at));
      return lanes;
    }
    const whole = size === 8 ? Ty.I64 : Ty.I32;
    let all: Ins | null = null;
    for (let k = start; k < from + size; k = cut.end[k]) {
      let v = this.get(cut, k, at);
      if (!v.isInt) v = this.as(v, v.ty - 2, at);
      if (cut.end[k] - k < 4 && (cut.end[k] < from + size || size === 8))
        v = insertBefore(at, this.fn.make2(Op.And, v.ty, v, this.fn.int(cut.end[k] - k === 1 ? 255 : 65535)));
      v = k < from ? this.as(this.shift(Op.Shr, v, from - k, at), whole, at) : this.shift(Op.Shl, this.as(v, whole, at), k - from, at);
      all = all === null ? v : insertBefore(at, this.fn.make2(Op.Or, whole, all, v));
    }
    return this.as(all!, valueOf(mt), at);
  }

  private write(cut: Cut, from: int, mt: Ty, value: Ins, at: Ins): void {
    const until = from + sizeOf(mt);
    const isExact = cut.start[from] === from && cut.end[from] === until;
    const start = cut.start[from];
    if (!isExact && cut.types[start] > Ty.F64) {
      const changed = new Ahead(this.fn, at).insert(this.get(cut, start, at), mt, from - start, value);
      return void (insertBefore(at, this.fn.make1(Op.Set, Ty.Void, changed)).x = cut.variable[start]);
    }
    if (!isExact && !value.isInt) value = this.as(value, value.ty - 2, at);
    for (let k = cut.start[from]; k < until; k = cut.end[k]) {
      const ty = valueOf(cut.types[k]);
      const whole = ty <= Ty.I64 || isExact ? ty : ty - 2;
      let v = this.as(this.shift(Op.Shr, value, Math.max(k - from, 0), at), whole, at);
      if (k < from || cut.end[k] > until) {
        const [by, mask] = [Math.max(from - k, 0), lowBits((Math.min(until, cut.end[k]) - Math.max(from, k)) * 8)];
        const rest = insertBefore(
          at,
          this.fn.make2(Op.And, whole, this.as(this.get(cut, k, at), whole, at), this.fn.const(whole, wrapI64(~(mask << u64(by * 8))))),
        );
        v = insertBefore(at, this.fn.make2(Op.And, whole, v, this.fn.const(whole, wrapI64(mask))));
        v = insertBefore(at, this.fn.make2(Op.Or, whole, rest, this.shift(Op.Shl, v, by, at)));
      }
      insertBefore(at, this.fn.make1(Op.Set, Ty.Void, this.as(v, ty, at))).x = cut.variable[k];
    }
  }

  /** In which the bytes are moved. */
  private eachPiece(i: Ins, visit: (done: int, mt: Ty) => void): void {
    const [to, source] = [this.cutOf(i.a), i.op === Op.Copy ? this.cutOf(i.b) : null];
    const from = source?.mirrors === true ? null : source;
    const [there, here] = [to === null ? 0 : int(this.offsetOf(i.a)), from === null ? 0 : int(this.offsetOf(i.b))];
    for (let done = 0, size = 0; done < int(i.imm); done += size) {
      size = to !== null ? to.end[there + done] - there - done : from !== null ? from.end[here + done] - here - done : 16;
      size = 1 << (31 - Math.clz32(Math.min(int(i.imm) - done, size)));
      const isWhole = (cut: Cut | null, at: int): boolean => cut !== null && cut.start[at] === at && sizeOf(cut.types[at]) === size;
      const usual = size === 16 ? Ty.V128 : unsignedOf(size);
      visit(done, isWhole(from, here + done) ? from!.types[here + done] : isWhole(to, there + done) ? to!.types[there + done] : usual);
    }
  }

  private moveBytes(i: Ins): void {
    const fn = this.fn;
    const [to, from] = [this.cutOf(i.a), i.op === Op.Copy ? this.cutOf(i.b) : null];
    if (to?.mirrors === true) return this.mirror(i, to);
    const [there, here] = [to === null ? 0 : int(this.offsetOf(i.a)), from === null ? 0 : int(this.offsetOf(i.b))];
    this.eachPiece(i, (done, mt) => {
      const size = sizeOf(mt);
      let v =
        mt > Ty.F64 ? fn.float(Op.FConst, mt, 0, 0n) : this.as(fn.const(size === 8 ? Ty.I64 : Ty.I32, inEachByte(i.x)), valueOf(mt), i);
      if (i.op === Op.Copy) v = from === null ? insertBefore(i, fn.load(mt, i.b, i64(done), 0)) : this.read(from, here + done, mt, i);
      if (to === null) insertBefore(i, fn.store(mt, i.a, i64(done), v, 0));
      else this.write(to, there + done, mt, v, i);
    });
  }

  run(): boolean {
    this.survey();
    if (this.reopen()) return new Splitter(this.fn).run();
    if (!this.accesses.some(i => this.cutOf(i.a) !== null || this.cutOf(i.b) !== null)) return false;
    this.findMirrors();
    this.spread();
    this.plan();
    this.checkVectors();
    this.findViews();
    let did = false;
    for (const i of this.accesses) {
      const cut = this.cutOf(i.a);
      if (i.op > Op.Store) {
        if (cut === null && (i.op === Op.Fill || this.cutOf(i.b) === null)) continue;
        this.moveBytes(i);
      } else if (cut === null) continue;
      else if (i.op === Op.Store) this.write(cut, int(this.offsetOf(i.a) + i.imm), i.x, resolved(i.b), i);
      else {
        i.to = this.read(cut, int(this.offsetOf(i.a) + i.imm), i.x, i);
        if (i.x < Ty.I32) (i.to = insertBefore(i, this.fn.make1(Op.Ext, Ty.I32, i.to))).x = i.x;
      }
      drop(i);
      did = true;
    }
    return did;
  }
}

const slotOf = (a: Ins): Ins => (a.op === Op.Add && a.b.isConst ? slotOf(a.a) : a);

/** What is put together in the frame, and is seldom shown to a function that only reads it, is shown as a copy. Needs the frequencies. */
export function lendCopies(fn: Fn): boolean {
  const [written, lent] = [new Float64Array(fn.slots.length), new Float64Array(fn.slots.length)];
  const times = new Int32Array(fn.slots.length);
  const isLent = (call: Ins, k: int): boolean =>
    call.op === Op.Call && (~fn.sites[call.y].places[k] & (Place.NoEscape | Place.ReadOnly)) === 0 && slotOf(call.args[k]).op === Op.Slot;
  const spoil = (v: Ins): void => void (slotOf(v).op === Op.Slot && (times[slotOf(v).x] = MOST_LENT + 1));
  const calls: Ins[] = [];
  for (const b of fn.blocks) {
    for (const phi of b.phis) eachOperand(phi, spoil);
    for (let i = b.first; i !== null; i = i.next) {
      const call = i;
      if (i.op === Op.Call && i.args.some((_, k) => isLent(call, k))) {
        calls.push(i);
        i.args.forEach((v, k) => {
          if (!isLent(call, k)) return spoil(v);
          times[slotOf(v).x]++;
          lent[slotOf(v).x] += b.frequency;
        });
      } else if (i.op === Op.Copy) spoil(i.a);
      else if (i.op === Op.Store || i.op === Op.Fill) {
        if (i.op === Op.Store) spoil(i.b);
        if (slotOf(i.a).op === Op.Slot) written[slotOf(i.a).x] = Math.max(written[slotOf(i.a).x], b.frequency);
      } else if (i.op !== Op.Load && !(i.op === Op.Add && i.b.isConst)) eachOperand(i, spoil);
    }
  }
  let did = false;
  for (const call of calls) {
    call.args.forEach((v, k) => {
      if (!isLent(call, k)) return;
      const [whole, slot] = [slotOf(v), fn.slots[slotOf(v).x]];
      if (times[whole.x] > MOST_LENT || lent[whole.x] * 2 > written[whole.x] || slot.size > MOST_BYTES_LENT) return;
      if (slot.incoming >= 0 || slot.outgoing >= 0) return;
      const copy = fn.newSlot(slot.size, slot.align, slot.numbers);
      const move = insertBefore(call, fn.make2(Op.Copy, Ty.Void, copy, whole));
      move.imm = i64(slot.size);
      move.fl = Fl.Reads | Fl.Writes;
      v.uses--;
      copy.uses++;
      let offset: i64 = 0n;
      for (; v !== whole; v = v.a) offset = wrapI64(offset + v.b.imm);
      call.args[k] = offset === 0n ? copy : insertBefore(call, fn.make2(Op.Add, Ty.I64, copy, fn.const(Ty.I64, offset)));
      did = true;
    });
  }
  return did;
}

/** Needs the order. */
export function splitSlots(fn: Fn): boolean {
  if (fn.slots.length === 0) return false;
  const did = new Splitter(fn).run();
  if (did) promote(fn);
  fn.variables.length = 0;
  if (did) sweep(fn);
  return did;
}
