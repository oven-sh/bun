// One bit from each byte of several vectors is gathered in one go, if it has to be at all.
import { i64, int, u64, wrapI64, wrapU64 } from "dough";
import { Block, Cc, eachOperand, Fn, Ins, insertBefore, narrowed, Op, Ty } from "../ir.ts";
import { unsigned } from "../known.ts";
import { Shape } from "../lanes.ts";
import * as N from "./neon.ts";
import { gathered } from "./nibbles.ts";

const ADD_PAIRS = N.ofTwo(23, 0);
const SUM_OF_BYTES = N.across(27, 0);
const FIRST_BYTE_WITH_SIGN = 0x0e012c00;

class Gathering {
  /** For each sixteen bits */
  private readonly parts: (Ins | null)[] = [null, null, null, null];
  readonly some: Ins[] = [];
  readonly inner: Ins[] = [];
  flipped: u64 = 0n;
  readonly covered: u64;

  constructor(
    private readonly fn: Fn,
    private readonly at: Ins,
    root: Ins,
  ) {
    this.covered = this.find(root, 0, true);
  }

  /** The bits that it may have, or none if it is something else */
  private find(v: Ins, by: int, isRoot: boolean): u64 {
    if (v.floats || v.op === Op.Phi || (!isRoot && v.uses > 1) || v.block.depth < this.at.block.depth) return 0n;
    this.inner.push(v);
    const bytes = gathered(v);
    if (bytes !== null) {
      if ((by & ~48) !== 0 || this.parts[by >> 4] !== null) return 0n;
      this.some.push((this.parts[by >> 4] = bytes));
      return wrapU64(u64(0xffff) << u64(by));
    }
    if (v.op === Op.Zext) return this.find(v.a, by, false);
    if (v.op === Op.Shl) {
      const bits = v.b.isConst && v.b.imm > 0n && v.b.imm <= 48n ? this.find(v.a, by + int(v.b.imm & 63n), false) : u64(0);
      return v.ty === Ty.I64 || bits >> u64(by & 63) <= 0xffffffffn ? bits : u64(0);
    }
    if (v.op !== Op.Or && v.op !== Op.Xor && v.op !== Op.Add) return 0n;
    const a = this.find(v.a, by, false);
    if (v.op !== Op.Xor || !v.b.isConst) {
      const b = a === 0n ? a : this.find(v.b, by, false);
      return b === 0n ? b : a | b;
    }
    const number = unsigned(v.ty, v.b.imm);
    this.flipped ^= wrapU64(number << u64(by & 63));
    return (number & (a >> u64(by & 63))) === number ? a : u64(0);
  }

  private made(code: int, a: Ins, b: Ins | null = null, ty: Ty = Ty.V128): Ins {
    const it = b === null ? this.fn.make1(Op.Lanes, ty, a) : this.fn.make2(Op.Lanes, ty, a, b);
    [it.x, it.y] = [code, Shape.Native];
    return insertBefore(this.at, it);
  }

  private joined(code: int): Ins {
    return this.some.slice(1).reduce<Ins>((all, it) => this.made(code, all, it), this.some[0]);
  }

  /** Whether none is set, or whether all are */
  compared(cc: Cc, isAboutAll: boolean): Ins {
    const half = this.made(N.shifting(16, 16 - 4), this.joined(isAboutAll ? N.AND : N.OR), null, Ty.F64);
    const word = insertBefore(this.at, this.fn.make1(Op.Bitcast, Ty.I64, half));
    return insertBefore(this.at, this.fn.compare(cc, word, this.fn.const(Ty.I64, i64(isAboutAll ? -1 : 0))));
  }

  counted(): Ins {
    const sum = this.made(FIRST_BYTE_WITH_SIGN, this.made(SUM_OF_BYTES, this.joined(N.adding(0))), null, Ty.I32);
    return insertBefore(this.at, this.fn.make1(Op.Neg, Ty.I32, sum));
  }

  whole(ty: Ty): Ins {
    const fn = this.fn;
    const [a, b, c, d] = this.parts.map(it =>
      it === null ? fn.float(Op.FConst, Ty.V128, 0, 0n) : this.made(N.AND, it, fn.float(Op.FConst, Ty.V128, 0, N.ONE_IN_EACH)),
    );
    const [isLong, lower] = [this.covered > 0xffffffffn, this.made(ADD_PAIRS, a, b)];
    const fours = this.made(ADD_PAIRS, lower, isLong ? this.made(ADD_PAIRS, c, d) : lower);
    let it = this.made(N.extracting(isLong ? 3 : 2, 0), this.made(ADD_PAIRS, fours, fours), null, isLong ? Ty.I64 : Ty.I32);
    if (it.ty !== ty) it = insertBefore(this.at, fn.make1(Op.Zext, ty, it));
    return this.flipped === 0n ? it : insertBefore(this.at, fn.make2(Op.Xor, ty, it, fn.const(ty, narrowed(ty, wrapI64(this.flipped)))));
  }
}

function usesIn(b: Block, v: Ins): int {
  let count = 0;
  for (let i = b.first; i !== null; i = i.next) eachOperand(i, it => void (count += it !== v ? 0 : i!.op === Op.Zext ? usesIn(b, i!) : 1));
  return count;
}

/** In place of `i`, or for it */
function tested(fn: Fn, i: Ins, cc: Cc, number: i64): Ins | null {
  const it = new Gathering(fn, i, i.a);
  const unflipped = unsigned(i.a.ty, number) ^ it.flipped;
  if (it.covered === 0n || it.some.length < 2 || (unflipped !== 0n && unflipped !== it.covered) || usesIn(i.block, i.a) > 1) return null;
  i.a.uses--;
  return it.compared(cc, unflipped !== 0n);
}

/** A sweep has to follow. */
export function gatherTogether(fn: Fn): void {
  const done = new Set<Ins>();
  for (const b of fn.blocks.toReversed())
    for (let i: Ins | null = b.end; i !== null; i = i.prev) {
      if (i.op === Op.Branch) i.a = tested(fn, i, Cc.Ne, 0n) ?? i.a;
      if (i.uses === 0 || done.has(i)) continue;
      if (i.op === Op.Cmp && i.x <= Cc.Ne && i.b.isConst) i.to = tested(fn, i, i.x, i.b.imm) ?? i;
      if (i.op !== Op.Or && i.op !== Op.Add && i.op !== Op.Xor && (i.op !== Op.Popcnt || i.a.uses > 1)) continue;
      const it = new Gathering(fn, i, i.op === Op.Popcnt ? i.a : i);
      if (it.covered === 0n || (i.op === Op.Popcnt ? it.flipped !== 0n : it.some.length < 2)) continue;
      i.to = i.op === Op.Popcnt ? it.counted() : it.whole(i.ty);
      for (const v of it.inner) done.add(v);
    }
}
