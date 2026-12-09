// Integers that are put together from parts of others.
import { i64, int, u64, wrapI64, wrapU64 } from "dough";
import { Ins, Op, Ty } from "./ir.ts";
import { bitsIn, maskOf, unsigned } from "./known.ts";
import type { Pass } from "./pass.ts";

/** Some of the bits of a value, moved to the left, or to the right if `by` is negative. */
export class Part {
  constructor(
    readonly of: Ins,
    public by: int,
    public mask: u64,
  ) {}
}

export function partIn(v: Ins, depth: int = 6): Part {
  const moves = (v.op === Op.Shl || v.op === Op.Shr) && v.b.isConst;
  if (depth === 0 || !(moves || v.op === Op.Zext || v.op === Op.Trunc || (v.op === Op.And && v.b.isConst)))
    return new Part(v, 0, maskOf(v.ty));
  const it = partIn(v.a, depth - 1);
  const by = moves ? int(v.b.imm & i64(bitsIn(v.ty) - 1)) : 0;
  it.by += v.op === Op.Shl ? by : -by;
  it.mask = (v.op === Op.Shl ? wrapU64(it.mask << u64(by)) : it.mask >> u64(by)) & maskOf(v.ty);
  if (v.op === Op.And) it.mask &= unsigned(v.ty, v.b.imm);
  return it;
}

/** What has been taken apart and is put together again. */
export function rejoined(p: Pass, i: Ins): Ins {
  const join = (a: Ins, b: Ins): Ins | null => {
    const [x, y] = [partIn(a), partIn(b)];
    if (x.of !== y.of || x.by !== y.by || Math.abs(x.by) >= 64 || x.of === a || y.of === b) return null;
    const wide = x.of.ty === i.ty || i.ty === Ty.I32 ? x.of : p.un(Op.Zext, i.ty, x.of);
    if (Math.abs(x.by) >= bitsIn(wide.ty)) return null;
    const moved = p.bin(x.by < 0 ? Op.Shr : Op.Shl, wide, p.fn.int(Math.abs(x.by)));
    return p.binK(Op.And, moved.ty === i.ty ? moved : p.un(Op.Trunc, i.ty, moved), wrapI64(x.mask | y.mask));
  };
  const whole = join(i.a, i.b);
  if (whole !== null) return whole;
  for (const [some, other] of [
    [i.a, i.b],
    [i.b, i.a],
  ]) {
    if (some.op !== Op.Or || some.uses > 1) continue;
    const [first, second] = [join(some.a, other), join(some.b, other)];
    if (first !== null || second !== null) return p.change(i, Op.Or, first ?? second!, first === null ? some.a : some.b);
  }
  return i;
}
