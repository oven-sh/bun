// What has been computed on the usual way is not computed again where the ways meet.
import { int } from "dough";
import { forgetPromises } from "./flow.ts";
import { commutes } from "./fold.ts";
import { Block, Fl, Ins, insertBefore, Op, resolved, Ty } from "./ir.ts";
import { Pass } from "./pass.ts";

const MOST_WAYS = 4;
const MOST_LOOKED_AT = 24;

const isPartOfAddress = (i: Ins): boolean =>
  i.ty === Ty.I64 && (i.op === Op.Add ? (i.fl & Fl.Counts) === 0 : i.op === Op.Shl && i.b.isConst && i.b.imm <= 3n);

/** The same operation on `x` and `y`, between where the ways part and the end of `from`. */
function foundOn(p: Pass, i: Ins, from: Block, x: Ins, y: Ins | null): Ins | null {
  if (x.floats ? y === null || y.floats : x.uses < 2) return null;
  let left = MOST_LOOKED_AT;
  for (let b = from; b !== i.block.idom && left > 0; b = b.idom)
    for (let o = b.last; o !== null && left-- > 0; o = o.prev) {
      if (o.op !== i.op || o.ty !== i.ty || o.x !== i.x || o.imm !== i.imm || o.to !== o) continue;
      if ((o.a === x && (y === null || o.b === y)) || (y !== null && commutes(i.op) && o.a === y && o.b === x)) return o;
    }
  const above = p.existing(i.op, i.ty, x, y, i.x);
  return above !== null && above.block !== i.block ? above : null;
}

/** A new phi, or itself. */
export function takeFromWays(p: Pass, i: Ins): Ins {
  const b = i.block;
  if (b.pred.length < 2 || b.pred.length > MOST_WAYS || b.isCold || i.n === 0 || i.n > 2 || i.list !== null || i.imm !== 0n) return i;
  const isMet = (v: Ins): boolean => v.op === Op.Phi && v.block === b;
  if (!isMet(i.a) && !(i.n === 2 && isMet(i.b))) return i;
  if (!i.isPure || i.mayTrap || i.op === Op.Cmp || i.op === Op.Overflows || i.ty > Ty.F64 || isPartOfAddress(i)) return i;
  const isAtHand = (v: Ins): boolean => isMet(v) || v.floats || v.block !== b;
  if (!isAtHand(i.a) || (i.n === 2 && !isAtHand(i.b)) || b.pred.some(it => it.order >= b.order)) return i;
  const on = (v: Ins, k: int): Ins => (isMet(v) ? resolved(v.args[k]) : v);
  const found = b.pred.map((from, k) => foundOn(p, i, from, on(i.a, k), i.n === 2 ? on(i.b, k) : null));
  let [spared, made]: [number, number] = [0.0, 0.0];
  b.pred.forEach((from, k) => {
    if (found[k] !== null) spared += from.frequency;
    else made += from.succ.length === 1 ? from.frequency : Infinity;
  });
  if (spared <= made * 2) return i;
  const it = p.fn.phi(b, i.ty);
  b.pred.forEach((from, k) => {
    let v = found[k];
    if (v === null) {
      v = insertBefore(from.end, p.fn.clone(i));
      (v.a = on(i.a, k)).uses++;
      if (i.n === 2) (v.b = on(i.b, k)).uses++;
    } else if ((v.fl & ~i.fl & (Fl.Fits | Fl.Loose | Fl.Bool)) !== 0) {
      forgetPromises(v);
      v.fl &= i.fl | ~Fl.Loose;
    }
    v.uses++;
    it.args.push(v);
  });
  return it;
}
