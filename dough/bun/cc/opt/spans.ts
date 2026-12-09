// Between which bounds floating point numbers lie. Rounding keeps the order.
import { floatOf, floatOf32, i64, int, wrapU64 } from "dough";
import { Block, Cc, Ins, Op, Ty } from "./ir.ts";
import { between, Known, knownOf, MOST_FACTS } from "./known.ts";

export const numberIn = (v: Ins): number => (v.ty === Ty.F32 ? floatOf32(int(v.imm & 0xffffffffn)) : floatOf(wrapU64(v.imm)));

export class Span {
  constructor(
    readonly low: number,
    readonly high: number,
    readonly mayBeNaN: boolean,
  ) {}

  get isFinite(): boolean {
    return this.low > -Infinity && this.high < Infinity;
  }
}

const ANY = new Span(-Infinity, Infinity, true);

/** Of what `op` makes of finite numbers, if it goes only up or only down with each. */
function corners(a: Span, b: Span, op: (x: number, y: number) => number): Span {
  if (!a.isFinite || !b.isFinite) return ANY;
  const all = [op(a.low, b.low), op(a.low, b.high), op(a.high, b.low), op(a.high, b.high)];
  return new Span(Math.min(all[0], all[1], all[2], all[3]), Math.max(all[0], all[1], all[2], all[3]), a.mayBeNaN || b.mayBeNaN);
}

const either = (a: Span, b: Span): Span => new Span(Math.min(a.low, b.low), Math.max(a.high, b.high), a.mayBeNaN || b.mayBeNaN);

function made(v: Ins, at: Block, depth: int): Span {
  if (v.op === Op.I2F) return new Span(Number(knownOf(v.a, at).low), Number(knownOf(v.a, at).high), false);
  if (v.op === Op.U2F) return new Span(Number(knownOf(v.a, at).lowU), Number(knownOf(v.a, at).highU), false);
  if (depth === 0) return ANY;
  const of = (it: Ins): Span => spanOf(it, at, depth - 1);
  if (v.op === Op.Select) return either(of(v.b), of(v.c));
  if (v.op === Op.F2F) return of(v.a);
  if ((v.op < Op.Add || v.op > Op.Div) && v.op !== Op.Neg && v.op !== Op.FAbs && v.op !== Op.Sqrt && v.op !== Op.FMin && v.op !== Op.FMax)
    return ANY;
  const a = of(v.a);
  if (v.op === Op.Neg) return new Span(-a.high, -a.low, a.mayBeNaN);
  if (v.op === Op.FAbs) return new Span(Math.max(a.low, -a.high, 0), Math.max(a.high, -a.low), a.mayBeNaN);
  if (v.op === Op.Sqrt) return new Span(Math.sqrt(Math.max(a.low, 0)), Math.sqrt(Math.max(a.high, 0)), a.mayBeNaN || a.low < 0);
  const b = of(v.b);
  // These take the second if one is NaN.
  if (v.op === Op.FMin) return new Span(Math.min(a.low, b.low), a.mayBeNaN ? b.high : Math.min(a.high, b.high), b.mayBeNaN);
  if (v.op === Op.FMax) return new Span(a.mayBeNaN ? b.low : Math.max(a.low, b.low), Math.max(a.high, b.high), b.mayBeNaN);
  if (v.op === Op.Add) return corners(a, b, (x, y) => x + y);
  if (v.op === Op.Sub) return corners(a, b, (x, y) => x - y);
  if (v.op === Op.Mul) return v.a === v.b && a.low < 0 ? squared(a) : corners(a, b, (x, y) => x * y);
  return v.op === Op.Div && (b.low > 0 || b.high < 0) ? corners(a, b, (x, y) => x / y) : ANY;
}

const squared = (a: Span): Span => new Span(0, Math.max(a.low * a.low, a.high * a.high), a.mayBeNaN);

/** Twice rounded, an integer may be one off. */
const single = (x: number, way: number): number => Math.fround(x + way * Math.abs(x) * 2 ** -22);

export function spanOf(v: Ins, at: Block, depth: int = 6): Span {
  if (v.ty !== Ty.F32 && v.ty !== Ty.F64) return ANY;
  if (v.op === Op.FConst) return numberIn(v) === numberIn(v) ? new Span(numberIn(v), numberIn(v), false) : ANY;
  const it = made(v, at, depth);
  const isRounded = v.ty === Ty.F32 && it.isFinite;
  let [low, high, mayBeNaN] = [isRounded ? single(it.low, -1) : it.low, isRounded ? single(it.high, 1) : it.high, it.mayBeNaN];
  let left = MOST_FACTS;
  for (let f = v.facts; f !== null && left-- > 0; f = f.next) {
    if (!f.holdsAt(at, null)) continue;
    const [limit, cc] = [f.cc === Cc.Ord ? 0 : numberIn(f.other), f.cc];
    if (cc === Cc.Eq || cc === Cc.Alike || cc === Cc.Lt || cc === Cc.Le || cc === Cc.NotGe || cc === Cc.NotGt) high = Math.min(high, limit);
    if (cc === Cc.Eq || cc === Cc.Alike || cc === Cc.Gt || cc === Cc.Ge || cc === Cc.NotLt || cc === Cc.NotLe) low = Math.max(low, limit);
    mayBeNaN &&= cc === Cc.Ne || cc === Cc.Alike || cc >= Cc.Neg;
  }
  return low <= high ? new Span(low, high, mayBeNaN) : ANY;
}

/** Of a number that is made an integer, in whichever way. */
export function ofInteger(i: Ins, at: Block): Known | null {
  const [it, most] = [spanOf(i.a, at), i.ty === Ty.I32 ? 2147483647 : 2 ** 53];
  if (it.low < -most || it.high > most) return null;
  const [low, high] = i.x === 0 ? [Math.trunc(it.low), Math.trunc(it.high)] : [Math.floor(it.low), Math.ceil(it.high)];
  return it.mayBeNaN ? null : between(i.ty, i64(0 + low), i64(0 + high));
}
