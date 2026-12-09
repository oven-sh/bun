// What a value is in several turns of a loop, side by side in registers. The lanes are as narrow as they can be.
import { i64, int } from "dough";
import { IRREGULAR, strideOf } from "./induction.ts";
import { Block, eachOperand, Fl, Fn, Ins, Loop, mapOperands, Op, sizeOf, Ty } from "./ir.ts";
import { knownOf } from "./known.ts";
import { inRows, unzipping } from "./arm64/neon.ts";
import { Lanes, logOf, P, P38, P3A, Shape } from "./lanes.ts";
import { Code } from "./machine.ts";
import type { Version } from "./version.ts";

export const widthOf = (v: Ins): int => sizeOf(v.ty) * 8;
export const bitsAt = (access: Ins): int => sizeOf(access.x) * 8;
export const SHUFFLE_WORDS = Code.Sse | Code.X0f | 0xc6;
const MOST_PARTS = 8;

/** The narrowest lane that holds all that it can be. */
export function lanesFor(v: Ins, at: Block, isSigned: boolean): int {
  const k = knownOf(v, at);
  for (let bits = 8; bits < widthOf(v); bits *= 2) {
    const most = i64(1) << i64(isSigned ? bits - 1 : bits);
    if (isSigned ? k.low >= -most && k.high < most : k.low >= 0n && k.high < most) return bits;
  }
  return widthOf(v);
}

export const enum Packing {
  Cuts,
  /** To the least or the greatest number, if it does not fit. */
  Signed,
  Unsigned,
}

/** Accesses that lie between each other. */
export class Group {
  readonly members: Ins[] = [];
  low: i64 = 0n;
  constructor(readonly stride: int) {}
}

export abstract class Rows extends Lanes {
  /** How many at once, and how many bytes a register has. */
  turns = 0;
  room = 16;
  /** The last turn is in the first lane. */
  isMirrored = false;
  storesAsOne = false;
  /** Nothing is made. It is noted what is asked for. */
  plans = false;
  isImpossible = false;
  // Nothing is loaded twice. What is wanted in pieces of different sizes is taken apart in registers.
  readonly onlyWhole = new Set<Ins>();
  private readonly shapes = new Map<Ins, int>();
  private readonly loaded = new Map<string, Ins>();
  loads = 0;
  stores = 0;
  at: Block;
  ahead: Version | null = null;
  /** By value: the widest lanes that are asked for, a bit for each width, and those in which it is made, unless it is made in any. */
  readonly needed = new Map<Ins, int>();
  readonly asked = new Map<Ins, int>();
  readonly own = new Map<Ins, int>();
  readonly scalars = new Map<Ins, Ins>();
  readonly groups = new Map<Ins, Group>();
  /** Loads that have to stay ahead of a store. */
  readonly early = new Set<Ins>();
  /** By such a load: for how many turns of the round one of these stores has been made. */
  readonly overtaken = new Map<Ins, int>();
  /** By load that stands for others: in which places of a turn they find what they load, if these are not their own. */
  readonly turned = new Map<Ins, int[]>();
  /** By load: the last store behind which it has to stay. */
  readonly behind = new Map<Ins, Ins>();
  /** Accesses that not all turns make. */
  readonly guarded = new Set<Ins>();
  /** Those of them for which there is no instruction. */
  readonly oneByOne = new Set<Ins>();
  /** Stores of them to what all turns store to. The others store what is there. */
  readonly blended = new Set<Ins>();
  /** How many lanes a turn takes, if all members of the groups are treated alike. Then `turns` counts lanes, and `place` those so far. */
  many = 1;
  place: Ins | null = null;
  private readonly addresses = new Map<Ins, Ins>();
  readonly doubts: Ins[] = [];
  private readonly strides = new Map<Ins, i64>();
  private readonly changing = new Map<Ins, boolean>();
  private readonly made = new Map<number, Ins>();
  private readonly chunks = new Map<string, Ins>();
  private readonly uppers = new Map<Ins, Ins>();

  constructor(
    fn: Fn,
    readonly loop: Loop,
  ) {
    super(fn);
    this.at = fn.nowhere;
  }

  /** In lanes of so many bits, register number `k`. */
  abstract widen(v: Ins, bits: int, k: int): Ins;
  /** All ones for the turns that get there. */
  abstract getTo(b: Block, bits: int, k: int): Ins;
  /** It lies in lanes of so many bits, which hold it. */
  abstract hasSign(v: Ins, bits: int): boolean;

  put(i: Ins): Ins {
    return this.at.append(i);
  }

  /** The lanes in which it costs least, or zero if any will do. */
  abstract arrives(v: Ins): int;

  forget(): void {
    this.made.clear();
    this.chunks.clear();
    this.uppers.clear();
    this.scalars.clear();
    this.shapes.clear();
    this.loaded.clear();
    this.addresses.clear();
    this.overtaken.clear();
  }

  /** It is not left to those who need it when it is loaded. */
  isLoadedInTime(load: Ins): boolean {
    if (!this.early.has(load)) return false;
    return this.isArm64 || this.isMirrored || this.many > 1 || this.onlyWhole.has(load) || this.guarded.has(load);
  }

  private loadsAs(load: Ins, shape: int): void {
    if ((this.shapes.get(load) ?? shape) !== shape) this.onlyWhole.add(load);
    this.shapes.set(load, shape);
  }

  isInside(v: Ins): boolean {
    return this.loop.has(v.block);
  }

  strideAt(access: Ins): i64 {
    if (!this.strides.has(access.a)) this.strides.set(access.a, strideOf(this.loop, access.a, this.doubts));
    return this.strides.get(access.a)! / i64(this.many);
  }

  private addressOf(access: Ins): Ins {
    const [a, place] = [access.a, this.place];
    if (this.many === 1) return this.scalar(a);
    if (place === null) return a;
    if (!this.addresses.has(a)) {
      const offset = this.put(this.fn.make2(Op.Shl, Ty.I64, place, this.fn.int(logOf(bitsAt(access)))));
      this.addresses.set(a, this.put(this.fn.make2(Op.Add, Ty.I64, this.fixed(a), offset)));
    }
    return this.addresses.get(a)!;
  }

  changes(v: Ins): boolean {
    if (!this.isInside(v)) return false;
    if (v.op === Op.Load) return this.strideAt(v) !== 0n;
    if (!this.changing.has(v)) {
      let found = !v.isPure || v.mayTrap;
      if (!found) eachOperand(v, it => void (found ||= this.changes(it)));
      this.changing.set(v, found);
    }
    return this.changing.get(v)!;
  }

  /** By how much it changes in a turn, or zero if not always by the same. */
  stepOf(v: Ins): i64 {
    const it: i64 = v.isInt && v.op !== Op.Load ? strideOf(this.loop, v) : 0n;
    return it === IRREGULAR ? 0n : it;
  }

  giveUp(): Ins {
    this.isImpossible = true;
    return this.fn.undef(Ty.V128);
  }

  bytesIn(bits: int): int {
    return Math.min(this.room, this.turns << logOf(bits));
  }

  count(bits: int): int {
    const count = Math.max(1, ((this.turns << logOf(bits)) / this.room) | 0);
    this.isImpossible ||= count > MOST_PARTS;
    return Math.min(count, MOST_PARTS);
  }

  typeOf(bits: int): Ty {
    return this.bytesIn(bits) === 32 ? Ty.V256 : Ty.V128;
  }

  all(bits: int, v: i64): Ins {
    return this.same(bits, v, this.typeOf(bits));
  }

  /** In the first of the turns that are made at once. */
  scalar(v: Ins): Ins {
    if (!this.isInside(v)) return v;
    if (!this.scalars.has(v)) {
      const twin = this.fn.clone(v);
      mapOperands(twin, it => this.scalar(it));
      this.scalars.set(v, this.put(twin));
    }
    return this.scalars.get(v)!;
  }

  /** What does not change is made ahead of the loop, and costs nothing. */
  aheadOfLoop(make: () => Ins): Ins {
    const [at, price, moves, ahead] = [this.at, this.price, this.moves, this.ahead];
    this.at = new Block(-1);
    const it = make();
    for (let i = this.at.first; i !== null && ahead !== null;) {
      const next: Ins | null = i.next;
      ahead.add(i);
      i = next;
    }
    this.at = at;
    this.price = price;
    this.moves = moves;
    return it;
  }

  /** It is the same in all turns. */
  fixed(v: Ins): Ins {
    return this.ahead === null ? v : this.ahead!.atFirst(v);
  }

  note(v: Ins, bits: int, k: int, it: Ins): Ins {
    this.made.set((v.id * 4 + logOf(bits)) * MOST_PARTS + k, it);
    return it;
  }

  /** The lowest bits of what it is. */
  part(v: Ins, bits: int, k: int): Ins {
    if (this.plans && this.changes(v)) {
      this.needed.set(v, Math.max(this.needed.get(v) ?? 0, bits));
      this.asked.set(v, (this.asked.get(v) ?? 0) | bits);
      return this.fn.undef(this.typeOf(bits));
    }
    if (!this.changes(v)) k = 0;
    const found = this.made.get((v.id * 4 + logOf(bits)) * MOST_PARTS + k);
    if (found !== undefined) return found;
    if (!this.changes(v)) {
      const it = this.aheadOfLoop(() => this.spread(bits, this.fixed(v), this.typeOf(bits)));
      return this.note(v, bits, k, it);
    }
    const own = this.own.get(v) ?? bits;
    if (bits === own) return this.note(v, bits, k, v.op === Op.Load ? this.load(v, k) : this.widen(v, bits, k));
    if (bits > own) return this.note(v, bits, k, this.extended(v, own, bits, this.hasSign(v, own), k));
    const how = lanesFor(v, v.block, false) <= bits ? Packing.Unsigned : lanesFor(v, v.block, true) <= bits ? Packing.Signed : Packing.Cuts;
    return this.note(
      v,
      bits,
      k,
      this.narrowed(n => this.part(v, own, n), own, bits, this.isArm64 ? Packing.Cuts : how, k),
    );
  }

  half(v: Ins, k: int): Ins {
    if (k === 0) return this.as(Ty.V128, v);
    if (!this.uppers.has(v)) this.uppers.set(v, this.sixteen(v, 1));
    return this.uppers.get(v)!;
  }

  /** The load of so many bits whose lowest bits it has, if that can be done at any time and in any pieces. */
  private sourceOf(v: Ins, bits: int): Ins | null {
    while ((v.op >= Op.Sext && v.op <= Op.Trunc) || (v.op === Op.Ext && bitsAt(v) >= bits)) v = v.a;
    const isFree = !this.isLoadedInTime(v) && !this.guarded.has(v) && !this.onlyWhole.has(v) && !this.turned.has(v);
    return v.op === Op.Load && bitsAt(v) === bits && this.changes(v) && isFree ? v : null;
  }

  /** The lanes that become register number `k` if they get wider, from the first byte on. */
  piece(v: Ins, from: int, to: int, k: int): Ins {
    const size = ((this.bytesIn(to) * from) / to) | 0;
    const load = this.plans ? null : this.sourceOf(v, from);
    if (load !== null && this.isPlain(load) && !(this.isArm64 && this.bytesIn(from) === 16)) {
      this.loadsAs(load, size);
      const it = this.loadAt(load, this.startOf(load) + i64(k * size), size);
      // What takes it would read more than that.
      return this.bytesIn(to) < 16 ? this.as(Ty.V128, it) : it;
    }
    const whole = this.part(v, from, ((k * size) / this.room) | 0);
    const at = (k * size) % this.room;
    const it = this.half(whole, at >> 4);
    if ((at & 15) === 0) return it;
    if (this.isArm64 && at === 8) return this.upperHalf(it);
    return (at & 3) === 0 ? this.words(it, (0xfee4 >> ((at & 15) >> 1)) & 255) : this.one(P | 0x73, it, Shape.Shift, (at & 15) | (3 << 8));
  }

  extended(v: Ins, from: int, to: int, isSigned: boolean, k: int): Ins {
    const load = this.plans ? null : this.sourceOf(v, from);
    if (load !== null && this.groups.has(load) && this.rowsWith(load) === 0 && (!isSigned || to <= 32))
      return this.pick(load, to, isSigned, k);
    if (this.isArm64 && to > from * 2 && this.bytesIn(from) === 16) return this.muchWider(v, from, to, isSigned, k);
    if (this.room === 32 || isSigned || to > from * 2 || (k & 1) === 0 || (load !== null && this.isPlain(load)))
      return this.extend(isSigned, from, to, this.piece(v, from, to, k), this.typeOf(to));
    return this.two(P | (0x68 + logOf(from)), this.part(v, from, k >> 1), this.all(8, 0n));
  }

  /** What makes it wider gets there by itself. */
  private upperHalf(v: Ins): Ins {
    this.price--;
    this.moves--;
    return this.words(v, 0xee);
  }

  /** Out of a whole register */
  private muchWider(v: Ins, from: int, to: int, isSigned: boolean, k: int): Ins {
    const [size, lane] = [from >> 3, to >> 3];
    const first = (((k * 16) / lane) | 0) * size;
    if (!isSigned)
      return this.bytes(this.part(v, from, first >> 4), n => (n % lane < size ? (first & 15) + ((n / lane) | 0) * size + (n % lane) : 128));
    const key = `${v.id} ${from} ${to} ${k >> 1} signs`;
    if (!this.chunks.has(key)) this.chunks.set(key, this.extended(v, from, to >> 1, true, k >> 1));
    const half = this.chunks.get(key)!;
    return this.extend(true, to >> 1, to, (k & 1) === 0 ? half : this.upperHalf(half));
  }

  /** From lanes of twice as many bits. */
  pack(to: int, isSigned: boolean, low: Ins, high: Ins): Ins {
    const it =
      to === 32
        ? this.two(SHUFFLE_WORDS, low, high, Shape.Imm8, 0x88)
        : this.two(to === 8 ? P | (isSigned ? 0x63 : 0x67) : isSigned ? P | 0x6b : P38 | 0x2b, low, high);
    return it.ty === Ty.V256 ? this.quarters(it, 0xd8) : it;
  }

  /** `wider`: a register with lanes of twice as many bits. */
  joined(to: int, k: int, wider: (k: int) => Ins, join: (low: Ins, high: Ins) => Ins): Ins {
    if (this.count(to * 2) > this.count(to)) return join(wider(k * 2), wider(k * 2 + 1));
    const it = wider(0);
    return it.ty === Ty.V256 ? join(this.half(it, 0), this.half(it, 1)) : join(it, it);
  }

  narrowed(part: (k: int) => Ins, from: int, to: int, how: Packing, k: int): Ins {
    if (how === Packing.Cuts && to < 32 && this.turns << logOf(from) <= 16)
      return this.bytes(part(0), n => (((n >> logOf(to)) << logOf(from)) & 15) + (n & ((to >> 3) - 1)));
    const cut = (bits: int, n: int): Ins =>
      bits === from
        ? part(n)
        : this.joined(
            bits,
            n,
            m => cut(bits * 2, m),
            (low, high) => this.native(unzipping(logOf(bits), 0), low, high),
          );
    if (how === Packing.Cuts && this.isArm64) return cut(to, k);
    const down = (bits: int, n: int): Ins => {
      const isSigned = how === Packing.Signed || (how === Packing.Unsigned && bits > to);
      const it =
        bits === from
          ? part(n)
          : this.joined(
              bits,
              n,
              m => down(bits * 2, m),
              (low, high) => this.pack(bits, isSigned, low, high),
            );
      const cuts = how === Packing.Cuts && to < 32 && bits === Math.min(from, 32);
      return cuts ? this.logic(Op.And, it, this.same(bits, (i64(1) << i64(to)) - 1n, it.ty)) : it;
    };
    return down(to, k);
  }

  /** One lies behind the other, as in the lanes. */
  private isPlain(access: Ins): boolean {
    return !this.groups.has(access) && this.strideAt(access) < 0n === this.isMirrored;
  }

  /** Where the lowest of all turns lies. */
  private startOf(access: Ins): i64 {
    return this.strideAt(access) < 0n ? access.imm - i64((this.turns - 1) * sizeOf(access.x)) : this.firstOf(access);
  }

  /** Where a turn begins */
  firstOf(access: Ins): i64 {
    return access.imm - i64((this.turned.get(access)?.[0] ?? 0) * sizeOf(access.x));
  }

  loadAt(access: Ins, offset: i64, size: int): Ins {
    const mt = size === 32 ? Ty.V256 : size === 16 ? Ty.V128 : size === 8 ? Ty.F64 : size === 4 ? Ty.F32 : Ty.U16;
    if (size < 2) return this.giveUp();
    const key = `${access.id} ${offset} ${size}`;
    if (this.loaded.has(key)) return this.loaded.get(key)!;
    const group = this.groups.get(access);
    for (const it of (group?.members ?? [access]).filter(load => this.overtaken.has(load)))
      if (i64(this.overtaken.get(it)!) * this.strideAt(it) > offset - (group?.low ?? access.imm)) this.onlyWhole.add(it);
    const it = this.put(this.fn.load(mt, this.addressOf(access), offset, 0));
    this.price += this.room === 32 ? 0.5 : 1;
    this.loads++;
    this.loaded.set(key, size === 2 ? this.as(Ty.F32, it) : it);
    return this.loaded.get(key)!;
  }

  private storeAt(access: Ins, offset: i64, size: int, v: Ins): void {
    const mt = size === 32 ? Ty.V256 : size === 16 ? Ty.V128 : size === 8 ? Ty.F64 : size === 4 ? Ty.F32 : Ty.U16;
    this.isImpossible ||= size < 2;
    this.put(this.fn.store(mt, this.addressOf(access), offset, size === 2 ? this.lane(Ty.I32, v, 0) : this.as(mt, v), 0));
    this.price++;
    this.stores++;
  }

  private reversed(v: Ins, bits: int): Ins {
    const [size, last] = [bits >> 3, Math.min(this.bytesIn(bits), 16) - (bits >> 3)];
    if (bits === 64 && v.ty === Ty.V256) return this.quarters(v, 0x1b);
    const isWhole = last + size === 16;
    const it =
      bits >= 32 && isWhole ? this.words(v, bits === 64 ? 0x4e : 0x1b) : this.bytes(v, n => (last - (n & -size) + (n & (size - 1))) & 15);
    return v.ty === Ty.V256 ? this.quarters(it, 0x4e) : it;
  }

  private inSomeLanes(i: Ins, k: int): Ins {
    const [bits, isLoad] = [bitsAt(i), i.op === Op.Load];
    const [address, mask] = [this.scalar(i.a), this.getTo(i.block, bits, k)];
    if (this.bytesIn(bits) < 16 || !this.isPlain(i)) return this.giveUp();
    const it = isLoad
      ? this.fn.make2(Op.Lanes, mask.ty, address, mask)
      : this.fn.make3(Op.Lanes, Ty.Void, address, mask, this.part(i.b, bits, k));
    it.x = P38 | ((isLoad ? 0x2c : 0x2e) + (bits >> 6));
    it.y = Shape.InMemory;
    it.imm = this.startOf(i) + i64(k * this.bytesIn(bits));
    it.fl = isLoad ? Fl.Reads : Fl.Writes;
    this.price += isLoad ? 2 : 3;
    if (!isLoad) this.stores++;
    if (!this.oneByOne.has(i)) return this.put(it);
    const some = (((this.bytesIn(bits) * 8) / bits) * i.block.frequency) / this.loop.head.frequency;
    it.x = bits >> 3;
    this.price += 8 + (Math.ceil(some * 4) | 0);
    this.stores += Math.ceil(some) | 0;
    return this.put(it);
  }

  private load(i: Ins, k: int): Ins {
    const bits = bitsAt(i);
    if (this.guarded.has(i) && i.op === Op.Load) return this.inSomeLanes(i, k);
    if (this.groups.has(i)) return this.pick(i, bits, false, k);
    const [size, isPlain] = [this.bytesIn(bits), this.isPlain(i)];
    this.loadsAs(i, size);
    const it = this.as(this.typeOf(bits), this.loadAt(i, this.startOf(i) + i64((isPlain ? k : this.count(bits) - 1 - k) * size), size));
    if (!this.turned.has(i)) return isPlain ? it : this.reversed(it, bits);
    const [places, lane] = [this.turned.get(i)!, bits >> 3];
    const stride = lane * places.length;
    if (size < stride) return this.giveUp();
    return this.bytes(it, n => (n & -stride) + places[(n & (stride - 1)) >> logOf(bits)] * lane + (n & (lane - 1)));
  }

  store(i: Ins, k: int): void {
    const bits = bitsAt(i);
    if (this.guarded.has(i) && !this.blended.has(i)) return void this.inSomeLanes(i, k);
    const [size, isPlain, now] = [this.bytesIn(bits), this.isPlain(i), this.part(i.b, bits, k)];
    const v = this.blended.has(i) ? this.choose(this.getTo(i.block, bits, k), now, this.load(i, k), bits < 32) : now;
    this.storeAt(i, this.startOf(i) + i64((isPlain ? k : this.count(bits) - 1 - k) * size), size, isPlain ? v : this.reversed(v, bits));
  }

  /** 16 bytes, or twice 16 that are `apart`. */
  private chunk(of: Ins, offset: i64, apart: int): Ins {
    const key = `${of.a.id} ${offset} ${apart} ${this.behind.get(of)?.id ?? 0}`;
    if (!this.chunks.has(key) && apart === 16) this.chunks.set(key, this.loadAt(of, offset, 32));
    if (!this.chunks.has(key)) {
      const low = this.loadAt(of, offset, 16);
      if (apart > 0) this.moves--;
      this.chunks.set(key, apart === 0 ? low : this.pair(low, this.loadAt(of, offset + i64(apart), 16)));
    }
    return this.chunks.get(key)!;
  }

  private blends(size: int): boolean {
    return !this.isArm64 && (size === 2 || size === 4);
  }

  /** Lane `n`, which is at `place(n)` modulo 16, is taken from register number `from(n)`. With three to a turn, no two are at the same place. */
  private oneOfThree(all: Ins[], size: int, place: (n: int) => int, from: (n: int) => int): Ins {
    let it = all[0];
    for (let k = 1; k < 3; k++) {
      let mask = 0;
      for (let n = 0; n * size < 16; n++) if (from(n) === k) mask |= 1 << ((place(n) & 15) >> (size >> 1));
      it = this.two(P3A | (size === 4 ? 0x0c : 0x0e), it, all[k], Shape.Imm8, size === 4 && it.ty === Ty.V256 ? mask * 17 : mask);
    }
    return it;
  }

  /** Lane `n` comes from the byte `from(n)`. */
  private placed(v: Ins, size: int, from: (n: int) => int): Ins {
    if (size === 2) return this.bytes(v, byte => from(byte >> 1) + (byte & 1));
    return this.words(v, (from(0) >> 2) | from(1) | (from(2) << 2) | (from(3) << 4));
  }

  /** How many arm64 takes apart as it loads, or weaves as it stores. */
  private rowsWith(access: Ins): int {
    const { stride, low } = this.groups.get(access)!;
    const [size, bytes] = [sizeOf(access.x), this.bytesIn(bitsAt(access))];
    const fits = stride % size === 0 && stride <= 4 * size && int(access.imm - low) % size === 0 && bytes >= 8 && bytes > size;
    return this.isArm64 && fits ? (stride / size) | 0 : 0;
  }

  private allRows(access: Ins, k: int): Ins {
    const [many, bytes] = [this.rowsWith(access), this.bytesIn(bitsAt(access))];
    const [it, isLoad] = [this.fn.make1(Op.Lanes, Ty.Void, this.addressOf(access)), access.op === Op.Load];
    [it.x, it.y, it.fl] = [
      inRows(many, logOf(bitsAt(access)), bytes, isLoad),
      Shape.InMemory | Shape.Native,
      isLoad ? Fl.Reads : Fl.Writes,
    ];
    it.imm = this.groups.get(access)!.low + i64(k * bytes * many);
    this.price += many * 2;
    this.moves += many === 4 && bitsAt(access) < 64 ? 8 : many;
    if (isLoad) this.loads += many;
    else this.stores += many;
    return this.put(it);
  }

  private row(load: Ins, k: int): Ins {
    const [low, size] = [this.groups.get(load)!.low, sizeOf(load.x)];
    const keyOf = (n: int): string => `${load.a.id} ${low} ${size} ${k} ${n} ${this.behind.get(load)?.id ?? 0}`;
    if (!this.chunks.has(keyOf(0))) {
      const all = this.allRows(load, k);
      for (let n = 0; n < this.rowsWith(load); n++)
        this.chunks.set(keyOf(n), this.put(this.fn.make1(Op.Result, Ty.V128, all))).get(keyOf(n))!.x = n;
    }
    return this.chunks.get(keyOf((int(load.imm - low) / size) | 0))!;
  }

  /** Out of all that lies there. */
  private pick(load: Ins, bits: int, isSigned: boolean, k: int): Ins {
    const { stride, low } = this.groups.get(load)!;
    this.loadsAs(load, bits);
    if (this.rowsWith(load) > 0) return this.row(load, k);
    const [size, lane, isWide] = [sizeOf(load.x), bits >> 3, this.typeOf(bits) === Ty.V256];
    const turns = (Math.min(this.bytesIn(bits), 16) / lane) | 0;
    const [first, apart, inside] = [k * turns * (isWide ? 2 : 1) * stride, isWide ? turns * stride : 0, int(load.imm - low)];
    const at = (n: int): Ins => this.chunk(load, low + i64(first + n), apart);
    if (size === lane && size >= 4 && stride === size * 2 && inside % size === 0 && turns * size === 16)
      return size === 4
        ? this.two(SHUFFLE_WORDS, at(0), at(16), Shape.Imm8, inside === 0 ? 0x88 : 0xdd)
        : this.two(P | (inside === 0 ? 0x6c : 0x6d), at(0), at(16));
    if (size === lane && this.blends(size) && stride === size * 3 && inside % size === 0 && turns * size === 16) {
      const place = (turn: int): int => turn * stride + inside;
      return this.placed(
        this.oneOfThree([at(0), at(16), at(32)], size, place, turn => place(turn) >> 4),
        size,
        turn => place(turn) & 15,
      );
    }
    const up = isSigned ? lane - size : 0;
    const source = (n: int): int => {
      const byte = (n & (lane - 1)) - up;
      return byte < 0 || byte >= size || n >= turns * lane ? -1 : (n >> logOf(bits)) * stride + inside + byte;
    };
    let found: Ins | null = null;
    for (let from = 0; from < turns * stride; from += 16) {
      let isUsed = false;
      for (let n = 0; n < 16; n++) isUsed ||= source(n) >= from && source(n) < from + 16;
      if (!isUsed) continue;
      // Nothing is read behind the last turn.
      const start = Math.min(from, this.turns * stride - 16 - first - apart);
      if (first + start < 0) return this.giveUp();
      const some = this.bytes(at(start), n => (source(n) >= from && source(n) < from + 16 ? source(n) - start : 128));
      found = found === null ? some : this.logic(Op.Or, found, some);
    }
    return up === 0 ? found! : this.shift(Op.Sar, bits, found!, up * 8);
  }

  /** The lanes in turns. Returns as many registers. */
  private weave(rows: Ins[], size: int): Ins[] {
    if (size === 16) return rows.slice();
    if (rows.length === 2) {
      const n = logOf(size * 8);
      return [this.two(P | (n === 3 ? 0x6c : 0x60 + n), rows[0], rows[1]), this.two(P | (n === 3 ? 0x6d : 0x68 + n), rows[0], rows[1])];
    }
    const [one, other] = [this.weave(rows.slice(0, 2), size), this.weave(rows.slice(2), size)];
    return [...this.weave([one[0], other[0]], size * 2), ...this.weave([one[1], other[1]], size * 2)];
  }

  /** They are alike, in the order of their places, and leave no gaps. */
  /** The lanes out of which it stores. What a turn stores is put together in one, if the parts arrive in such. */
  storedFrom(store: Ins): int {
    const [group, all] = [this.groups.get(store), (this.groups.get(store)?.stride ?? 0) * 8];
    if (!this.storesAsOne || (all !== 16 && all !== 32 && all !== 64) || this.isArm64 || !group!.members.every(it => it.b.isInt))
      return bitsAt(store);
    return group!.members.some(it => this.arrives(it.b) >= all) ? all : bitsAt(store);
  }

  private storeAsOne(group: Group, all: int, k: int): void {
    const [first, bits] = [group.members[0], bitsAt(group.members[0])];
    const parts = group.members.map((it, m) => {
      const [v, isWhole] = [this.part(it.b, all, k), (m + 1) * bits === all || (bits < 32 && lanesFor(it.b, it.block, false) <= bits)];
      const cut = (): Ins => (isWhole ? v : this.logic(Op.And, v, this.all(all, (i64(1) << i64(bits)) - 1n)));
      const inPlace = (): Ins => (m === 0 ? cut() : this.shift(Op.Shl, all, cut(), m * bits));
      return this.changes(it.b) ? inPlace() : this.aheadOfLoop(inPlace);
    });
    const whole = parts.slice(1).reduce((a, b) => this.logic(Op.Or, a, b), parts[0]);
    this.storeAt(first, group.low + i64(k * this.bytesIn(all)), this.bytesIn(all), whole);
  }

  storeAll(group: Group, k: int): void {
    const [first, many] = [group.members[0], group.members.length];
    if (this.storedFrom(first) > bitsAt(first)) return this.storeAsOne(group, this.storedFrom(first), k);
    const [bits, size] = [bitsAt(first), sizeOf(first.x)];
    if (this.bytesIn(bits) < 16 && this.rowsWith(first) === 0) return void this.giveUp();
    const rows = group.members.map(it => this.part(it.b, bits, k));
    if (this.rowsWith(first) > 0) return void (this.allRows(first, k).list = rows);
    const lanes = (16 / size) | 0;
    const turnAt = (m: int, lane: int): int => Math.imul(lane - m + lanes, 3) & (lanes - 1);
    const ready = many === 3 && this.blends(size) ? rows.map((row, m) => this.placed(row, size, lane => turnAt(m, lane) * size)) : [];
    const third = (n: int): Ins => {
      if (ready.length > 0)
        return this.oneOfThree(
          ready,
          size,
          lane => lane * size,
          lane => (n * lanes + lane) % 3,
        );
      const [a, b, c] = rows.map((row, m) =>
        this.bytes(row, byte => {
          const lane = ((n * 16 + byte) / size) | 0;
          return lane % many === m ? ((lane / many) | 0) * size + (byte & (size - 1)) : 128;
        }),
      );
      return this.logic(Op.Or, this.logic(Op.Or, a, b), c);
    };
    const start = k * this.bytesIn(bits) * many;
    const all = many === 3 ? [third(0), third(1), third(2)] : this.weave(rows, size);
    if (this.bytesIn(bits) === 32 && (many === 2 || (many === 3 && size === 4 && !this.isArm64))) {
      const halves = (x: int, y: int, how: int): Ins => this.two(P3A | 0x46, all[x], all[y], Shape.Imm8, how);
      const between = many === 2 ? [] : [this.two(P3A | 0x0c, all[2], all[0], Shape.Imm8, 0xf0)];
      const whole = [halves(0, 1, 0x20), ...between, halves(many - 2, many - 1, 0x31)];
      whole.forEach((it, n) => this.storeAt(first, group.low + i64(start + n * 32), 32, it));
      this.moves -= 2;
      return;
    }
    all.forEach((it, n) => {
      this.storeAt(first, group.low + i64(start + n * 16), 16, it);
      if (it.ty !== Ty.V256) return;
      this.storeAt(first, group.low + i64(start + (many + n) * 16), 16, this.sixteen(it, 1));
      this.moves--;
      this.price--;
    });
  }

  /** What `v` is in the last turn, if it is in lanes of so many bits. */
  last(v: Ins, row: Ins, bits: int): Ins {
    const isSigned = this.hasSign(v, bits);
    const mt = !v.isInt ? v.ty : bits === 64 ? Ty.I64 : bits === 32 ? Ty.I32 : bits === 16 ? Ty.U16 : Ty.U8;
    return this.numberIn(v.ty, this.extract(row, mt, this.bytesIn(bits) - (bits >> 3)), bits, isSigned);
  }

  /** The number in the lowest bits of `v`. */
  numberIn(ty: Ty, v: Ins, bits: int, isSigned: boolean): Ins {
    if (ty > Ty.I64 || bits === sizeOf(ty) * 8) return v;
    if (bits < 32) {
      v = this.put(this.fn.make1(Op.Ext, Ty.I32, v));
      v.x = (bits === 8 ? Ty.I8 : Ty.I16) + (isSigned ? 0 : 1);
    }
    return ty === Ty.I32 ? v : this.put(this.fn.make1(isSigned ? Op.Sext : Op.Zext, Ty.I64, v));
  }
}
