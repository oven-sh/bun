// Operations on all lanes have the names of x86-64 so far. Here they become instructions.
import { i64, int, wrapI64 } from "dough";
import * as C from "../../all.ts";
import { Cc, Fl, Fn, Ins, insertBefore, mapOperands, Op, resolved, Ty } from "../ir.ts";
import { inEachLane, Shape, SHIFT_OF_LANE } from "../lanes.ts";
import { Code } from "../machine.ts";
import { sweep } from "../order.ts";
import type { Patterns } from "../texts.ts";
import { Refused } from "../variables.ts";
import type { World } from "../world.ts";
import { gatherTogether } from "./gathering.ts";
import { join } from "./joins.ts";
import { instructionOf, PLAIN, rowsOf } from "./names.ts";
import * as N from "./neon.ts";
import { spreadBits } from "./nibbles.ts";
import { isAll, Q, U } from "./neon.ts";

const NARROWING = new Map<int, int>([
  [0x563, N.limiting(0)],
  [0x567, U | N.cutting(0)],
  [0x56b, N.limiting(1)],
  [0x62b, U | N.cutting(1)],
]);
const ROUNDING = new Map<int, int>([
  [4, U | N.ofOne(25, 0)],
  [8, N.ofOne(24, 0)],
  [9, N.ofOne(25, 0)],
  [10, N.ofOne(24, 2)],
  [11, N.ofOne(25, 2)],
  [12, U | N.ofOne(25, 2)],
]);

const NOTHING = 32;
/** For each byte, which one of the two operands goes there */
const order = (size: int, lane: (k: int) => int): int[] =>
  Array.from({ length: 16 }, (_, n): int => (lane(n >> size) < 0 ? NOTHING : (lane(n >> size) << size) + (n & ((1 << size) - 1))));
const zipped = (size: int, half: int): int[] => order(size, k => (k >> 1) + (half * 8 + (k & 1) * 16 >> size));

class Move {
  constructor(
    readonly code: int,
    readonly order: int[],
  ) {}
}
const OF_ONE: Move[] = [];
const OF_TWO: Move[] = [];
for (let size = 3; size >= 0; size--) {
  for (let k = 0; k < 16 >> size; k++) OF_ONE.push(new Move(N.REPEAT_LANE | N.laneAt(size, k), order(size, () => k)));
  for (let whole = size + 1; whole <= 3; whole++)
    OF_ONE.push(new Move(N.ofOne(whole === 1 ? 1 : 0, size) | (whole === 2 ? U : 0), order(size, k => k ^ ((1 << (whole - size)) - 1))));
  for (const half of [0, 1]) {
    if (size < 3) OF_ONE.push(new Move(U | N.extending(size) | (half * Q), order(size, k => ((k & 1) === 1 ? -1 : (k >> 1) + (half * 8 >> size)))));
    OF_TWO.push(new Move(N.zipping(size, half), zipped(size, half)));
    OF_TWO.push(new Move(N.unzipping(size, half), order(size, k => k * 2 + half)));
    OF_TWO.push(new Move(N.mixing(2 + half * 4, size), order(size, k => (k & ~1) + half + (k & 1) * (16 >> size))));
  }
}
for (let by = 1; by < 16; by++) OF_TWO.push(new Move(N.SLIDE | (by << 11), order(0, k => k + by)));
const MOVES = new Map<int, Move>();
for (const it of [...OF_ONE, ...OF_TWO]) MOVES.set(it.code, it);
const moved = (v: Ins): Move | null => (N.codeOf(v) !== 0 && v.a.ty === Ty.V128 && (v.n < 2 || v.b.ty === Ty.V128) ? (MOVES.get(v.x) ?? null) : null);

const bytesOf = (fn: Fn, v: Ins): int[] => order(0, k => int(((k < 8 || v.x === 0 ? v.imm : fn.uppers[v.x]) >> i64((k & 7) * 8)) & 255n));

/** If it does nothing but move bytes */
function orderOf(fn: Fn, i: Ins): int[] | null {
  const [code, imm] = [i.x & 0xfff, int(i.imm & 255n)];
  const two = (k: int): int => (imm >> (k * 2)) & 3;
  if ((i.y & Shape.Shift) !== 0) {
    if (code !== 0x573 || (i.imm & 0x100n) === 0n) return null;
    return order(0, k => ((i.imm & 0x400n) !== 0n ? k - imm : k + imm < 16 ? k + imm : -1));
  }
  if ((code & ~0xa) === 0x560 || code === 0x561 || code === 0x569) return zipped(code & 3, (code >> 3) & 1);
  switch (code) {
    case 0x514:
    case 0x515:
    case 0x56c:
    case 0x56d:
      return zipped(3, code & 1);
    case 0xd12:
      return order(3, () => 0);
    case 0x570:
      return order(2, two);
    case 0xd70:
      return order(1, k => (k < 4 ? two(k) : k));
    case 0x1c6:
      return order(2, k => two(k) + (k & 2) * 2);
    case 0x5c6:
      return order(3, k => ((imm >> k) & 1) + k * 2);
    case 0x70c:
      return order(2, k => k + ((imm >> k) & 1) * 4);
    case 0x70e:
      return order(1, k => k + ((imm >> k) & 1) * 8);
    case 0x70f:
      return order(0, k => (k + imm < 32 ? (k + imm) ^ 16 : -1));
    case 0x721:
      return order(2, k => (((imm >> k) & 1) === 1 ? -1 : k === two(2) ? 4 + two(3) : k));
    case 0x600:
      return i.b.op !== Op.FConst ? null : bytesOf(fn, i.b).map(it => (it > 127 ? NOTHING : it & 15));
  }
  return null;
}

class Translation {
  private at: Ins;

  constructor(
    private readonly world: World,
    private readonly fn: Fn,
    private readonly patterns: Patterns,
  ) {
    this.at = fn.entry.end;
  }

  private put(it: Ins, code: int, shape: int): Ins {
    [it.x, it.y] = [code, shape | Shape.Native];
    return insertBefore(this.at, it);
  }

  private made(code: int, n: Ins, m: Ins | null = null, ty: Ty = Ty.V128): Ins {
    return this.put(m === null ? this.fn.make1(Op.Lanes, ty, n) : this.fn.make2(Op.Lanes, ty, n, m), code, 0);
  }

  /** It changes what `was`. */
  private onto(code: int, was: Ins, n: Ins, m: Ins | null = null, ty: Ty = Ty.V128): Ins {
    return this.put(m === null ? this.fn.make2(Op.Lanes, ty, was, n) : this.fn.make3(Op.Lanes, ty, was, n, m), code, Shape.Tied);
  }

  private all(bits: i64): Ins {
    return this.fn.float(Op.FConst, Ty.V128, 0, bits);
  }

  private bytes(all: int[]): Ins {
    const half = (at: int): i64 => all.slice(at, at + 8).reduce<i64>((sum, it, k) => sum | wrapI64(i64(it) << i64(k * 8)), 0n);
    return this.fn.vector(half(0), half(8));
  }

  /** `orElse`: if it takes more than one instruction */
  private move(a: Ins, b: Ins, wanted: int[], orElse: Ins | null = null): Ins {
    const [zero, both] = [this.all(0n), [a, b]];
    const want = wanted.map(it => (it === NOTHING || both[it >> 4] === zero ? NOTHING : a === b ? it & 15 : it));
    const used = both.filter((v, k) => want.some(it => it >> 4 === k));
    const byteOf = (v: Ins, n: int): int => (v === zero ? NOTHING : (n & 15) + both.indexOf(v) * 16);
    const fits = (it: Move, x: Ins, y: Ins): boolean => it.order.every((n, k) => want[k] === byteOf(n === NOTHING ? zero : n < 16 ? x : y, n));
    const some = want.includes(NOTHING) ? [...used, zero] : used;
    for (const it of some) if (want.every((n, k) => n === byteOf(it, k))) return it;
    for (const it of used.length === 1 ? OF_ONE : []) if (fits(it, used[0], zero)) return this.made(it.code, used[0]);
    for (const x of some.length > 2 ? [] : some) for (const y of some) for (const it of OF_TWO) if (fits(it, x, y)) return this.made(it.code, x, y);
    if (orElse !== null) return orElse;
    for (const kept of some)
      for (let size = 3; size >= 0; size--)
        for (let at = 0; at < 16; at += 1 << size) {
          const isLane = (want[at] & ((1 << size) - 1)) === 0 && want[at] !== NOTHING;
          if (isLane && want.every((n, k) => n === (k >> size === at >> size ? want[at] + k - at : byteOf(kept, k))))
            return this.onto(N.INSERT_LANE | N.laneAt(size, at >> size) | ((want[at] & 15) << 11), kept, both[want[at] >> 4]);
        }
    if (want.every((n, k) => (n & 15) === k && n !== NOTHING)) return this.onto(N.CHOOSE, this.bytes(want.map(n => (n >> 4) * 255)), b, a);
    const picks = (k: int): Ins => this.bytes(want.map(n => (n >> 4 === k ? n & 15 : 255)));
    const first = this.made(N.LOOK_UP, used[0], picks(both.indexOf(used[0])));
    return used.length < 2 ? first : this.onto(N.LOOK_UP | N.OR_KEEP, first, b, picks(1));
  }

  /** What has been moved before may be had from where it was. */
  private shortened(i: Ins): Ins {
    for (let most = moved(i) !== null && (moved(i.a) !== null || (i.n > 1 && moved(i.b) !== null)) ? 4 : 0; most > 1; most--) {
      const sources: Ins[] = [];
      const wanted = order(0, k => {
        let [v, at] = [i, k];
        for (let [steps, by] = [0, moved(v)]; steps < most && by !== null; steps++, by = moved(v)) {
          if (by.order[at] === NOTHING) return -1;
          [v, at] = [by.order[at] < 16 ? v.a : v.b, by.order[at] & 15];
        }
        if (!sources.includes(v)) sources.push(v);
        return sources.indexOf(v) * 16 + at;
      });
      const it = sources.length === 1 || sources.length === 2 ? this.move(sources[0], sources[sources.length - 1], wanted, i) : i;
      if (it !== i) return it;
    }
    return i;
  }

  private isZeroAt(v: Ins, k: int): boolean {
    if (N.codeOf(v) === N.LOOK_UP) return v.b.op === Op.FConst && bytesOf(this.fn, v.b)[k] > 15;
    return N.codeOf(v) === (N.LOOK_UP | N.OR_KEEP) && v.c.op === Op.FConst && bytesOf(this.fn, v.c)[k] > 15 && this.isZeroAt(v.a, k);
  }

  /** Each byte comes from one of the two. */
  private merged(i: Ins): Ins {
    if (N.codeOf(i) !== N.OR || N.codeOf(i.b) !== N.LOOK_UP || i.b.b.op !== Op.FConst) return i;
    const more = bytesOf(this.fn, i.b.b);
    if (!more.every((it, k) => it > 15 || this.isZeroAt(i.a, k))) return i;
    if (N.codeOf(i.a) !== N.LOOK_UP) return this.onto(N.LOOK_UP | N.OR_KEEP, i.a, i.b.a, i.b.b);
    return this.move(i.a.a, i.b.a, bytesOf(this.fn, i.a.b).map((it, k) => (it < 16 ? it : more[k] < 16 ? 16 + more[k] : NOTHING)));
  }

  private shift(i: Ins): Ins {
    const [bits, by, how] = [8 << (i.x & 3), int(i.imm & 255n), int(i.imm >> 8n)];
    if (by === 0 || (by >= bits && how !== 4)) return by === 0 ? i.a : this.all(0n);
    return this.made(how === 6 ? N.left(bits, by) : (how === 2 ? U : 0) | N.right(bits, Math.min(by, bits)), i.a);
  }

  private extend(i: Ins): Ins {
    const which = i.x & 7;
    const [first, last] = which < 3 ? [0, which] : which < 5 ? [1, which - 2] : [2, 2];
    let v = i.a;
    for (let size = first; size <= last; size++) v = this.made(((i.x & 16) === 0 ? 0 : U) | N.extending(size), v);
    return v;
  }

  /** The lower halves of its lanes of 64 bits */
  private lowerHalves(v: Ins): Ins {
    if ((N.codeOf(v) | U) === (N.extending(2) | U)) return v.a;
    if ((N.codeOf(v) | U) === (N.extending(2) | U | Q)) return this.made(N.REPEAT_LANE | N.laneAt(3, 1), v.a);
    return v.op === Op.FConst && v.x === 0 ? this.all(inEachLane(32, v.imm)) : this.made(N.cutting(2), v);
  }

  private compare(i: Ins): Ins {
    const [size, how, a, b] = [(i.x >> 10) & 1, int(i.imm), i.a, i.b];
    if (how > 7) throw new Refused("such a comparison");
    const isNumber = (v: Ins): Ins => this.made(N.numbersEqual(size), v, v);
    const it =
      (how & 3) === 3
        ? this.made(N.AND, isNumber(a), isNumber(b))
        : (how & 3) === 0
          ? this.made(N.numbersEqual(size), a, b)
          : this.made((how & 3) === 1 ? N.numbersExceed(size) : N.numbersAtLeast(size), b, a);
    return how >= 3 && how < 7 ? this.made(N.NOT, it) : it;
  }

  private signs(i: Ins): Ins {
    const bits = this.made(N.AND, this.made(N.negative(0), i.a), this.all(N.ONE_IN_EACH));
    const pairs = this.made(N.zipping(0, 0), bits, this.made(N.SLIDE | (8 << 11), bits, bits));
    return insertBefore(this.at, this.fn.make1(Op.Bitcast, Ty.I32, this.made(N.SUM_OF_PAIRS, pairs, null, Ty.F32)));
  }

  private several(i: Ins): Ins {
    const [code, a, b] = [i.x & 0xfff, i.a, i.b];
    if (NARROWING.has(code)) return this.onto(Q | NARROWING.get(code)!, this.made(NARROWING.get(code)!, a), b);
    if ((code & 0xfe8) === 0x620) return this.extend(i);
    const product = (half: int): Ins => this.made(half | N.longProduct(1), a, b);
    switch (code) {
      case 0x15d:
      case 0x15f:
      case 0x55d:
      case 0x55f:
        return this.onto(N.CHOOSE, this.made(N.numbersExceed(code >> 10), (code & 2) === 0 ? b : a, (code & 2) === 0 ? a : b), a, b);
      case 0x1c2:
      case 0x5c2:
        return this.compare(i);
      case 0x56e:
        return this.made(C.FMOV_FROM_GPR | (a.ty === Ty.I64 ? 0x80400000 : 0), a);
      case 0x5d7:
        return this.signs(i);
      case 0x5e6:
        return this.made(N.limiting(2), this.made(N.toIntegers(1), a));
      case 0x9e6:
        return this.made(N.toNumbers(1), this.made(N.extending(2), a));
      case 0x5f4:
      case 0x628:
        return this.made(N.longProduct(2) | (code === 0x5f4 ? U : 0), this.lowerHalves(a), this.lowerHalves(b));
      case 0x5f5:
        return isAll(b, 0x0001000100010001n) ? this.made(N.addingPairs(1) ^ U, a) : this.made(N.ofTwo(23, 2), product(0), product(Q));
      case 0x5f6: {
        const apart = isAll(b, 0n) ? a : this.made(U | N.ofTwo(14, 0), a, b);
        return this.made(N.addingPairs(2), this.made(N.addingPairs(1), this.made(N.addingPairs(0), apart)));
      }
      case 0x60b: {
        const rounding = N.shifting(17, 32 - 15);
        return this.onto(Q | rounding, this.made(rounding, product(0)), product(Q));
      }
      case 0x610:
      case 0x614:
        return this.onto(N.CHOOSE, i.c, b, a);
      case 0x708:
      case 0x709:
        return this.made(ROUNDING.get(int(i.imm))! | ((code & 1) << 22), a);
    }
    throw new Refused(`lanes ${code}`);
  }

  private lanes(i: Ins): Ins {
    const size = (i.x & Code.Wide) !== 0 ? 3 : 2;
    if ((i.y & Shape.Repeats) !== 0) return this.made(N.REPEAT | N.laneAt((i.y >> SHIFT_OF_LANE) & 3, 0), i.a);
    if ((i.y & Shape.Extracts) !== 0) return this.made(N.extracting((i.x & 2) === 0 ? i.x & 1 : size, int(i.imm)), i.a, null, i.ty);
    if ((i.y & Shape.Inserts) !== 0)
      return this.onto(N.INSERT | N.laneAt((i.x & 255) === 0x20 ? 0 : (i.x & 255) === 0xc4 ? 1 : size, int(i.imm)), i.a, i.b);
    const moves = orderOf(this.fn, i);
    if (moves !== null) return this.move(i.a, i.n > 1 ? i.b : i.a, moves);
    if ((i.y & Shape.Shift) !== 0) return this.shift(i);
    const code = PLAIN.get(i.x & 0xfff);
    if (code === undefined) return this.several(i);
    if (i.n === 1) return this.made(code, i.a);
    const upper = (v: Ins): i64 => (v.x === 0 ? v.imm : this.fn.uppers[v.x]);
    if (code === N.AND && i.a.op === Op.FConst && i.b.op === Op.FConst) return this.fn.vector(i.a.imm & i.b.imm, upper(i.a) & upper(i.b));
    if ((code === N.XOR || code === N.AND) && (i.x & 0xbfc) === 0x154) {
      const sign = inEachLane(32 << (i.x >> 10 & 1), wrapI64(i64(1) << i64(31 + (i.x >> 10 & 1) * 32)));
      if (isAll(i.b, code === N.XOR ? sign : ~sign)) return this.made(N.magnitude(i.x >> 10 & 1) | (code === N.XOR ? U : 0), i.a);
    }
    return code === N.AND_NOT ? this.made(code, i.b, i.a) : this.made(code, i.a, i.b);
  }

  private native(i: Ins): Ins {
    return i.x === N.LOOK_UP && i.b.op === Op.FConst ? this.move(i.a, i.a, bytesOf(this.fn, i.b).map(it => (it > 15 ? NOTHING : it))) : i;
  }

  private pattern(i: Ins): Ins {
    const rows = i.ty === Ty.Void ? rowsOf(this.world, this.patterns, i) : 0;
    if (rows !== 0) {
      [i.op, i.n, i.x, i.y, i.fl] = [Op.Lanes, 1, rows, Shape.InMemory | Shape.Native, i.fl & (Fl.Reads | Fl.Writes)];
      i.a = i.args.shift()!;
      return i;
    }
    const it = i.isPure ? instructionOf(this.world, this.patterns, i.x, i.ty, i.args) : null;
    if (it === null) return i;
    return it.isTied ? this.onto(it.code, i.args[0], it.n, it.m, i.ty) : this.made(it.code, it.n, it.m, i.ty);
  }

  /** Whether two have a bit in common shows in one half. */
  private test(i: Ins): void {
    const a = i.op === Op.Cmp ? i.a : i;
    if (a.op !== Op.Lanes || (a.y & Shape.Overlaps) === 0 || (a !== i && (i.x > Cc.Ne || !i.b.is(0n)))) return;
    const v = a.a === a.b ? a.a : this.made(N.AND, a.a, a.b);
    const half = this.made(N.extracting(3, 0), this.made(U | N.ofTwo(20, 2), v, v), null, Ty.I64);
    i.to = insertBefore(i, this.fn.compare(a === i ? Cc.Ne : i.x, half, this.fn.const(Ty.I64, 0n)));
  }

  run(): boolean {
    let did = false;
    const each = (visit: (i: Ins) => void): void => {
      for (const b of this.fn.blocks) for (let i = b.first; i !== null; i = i.next) visit((this.at = i));
    };
    each(i => void (did ||= i.op === Op.Lanes || (i.op === Op.Insn && (i.ty > Ty.I64 || i.ty === Ty.Void || i.args.some(v => v.ty > Ty.I64)))));
    if (!did) return false;
    each(i => (i.op === Op.Cmp ? this.test(i) : undefined));
    each(i => (i.op === Op.Lanes ? this.test(i) : undefined));
    sweep(this.fn);
    each(i => {
      const usesUp = i.n === 2 && i.a.uses === 1 && i.b.uses === 1;
      mapOperands(i, resolved);
      let it = this.shortened(i.op === Op.Insn ? this.pattern(i) : i.op !== Op.Lanes ? i : (i.y & Shape.Native) === 0 ? this.lanes(i) : this.native(i));
      if (usesUp) it = this.merged(it);
      if (it !== i) i.to = it.ty === i.ty ? it : insertBefore(i, this.fn.make1(Op.Bitcast, i.ty, it));
    });
    return true;
  }
}

export function toInstructions(world: World, fn: Fn, patterns: Patterns): void {
  if (!new Translation(world, fn, patterns).run()) return;
  sweep(fn);
  join(fn);
  sweep(fn);
  gatherTogether(fn);
  sweep(fn);
  spreadBits(fn);
  sweep(fn);
}
