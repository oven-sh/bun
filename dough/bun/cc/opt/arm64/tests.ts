// A comparison can depend on how the one before has turned out, so that one jump does for both.
import { forgetEdge } from "../edges.ts";
import { bringsSame, canRunAnyway, chanceTo, forgetPromises } from "../flow.ts";
import { Block, Cc, eachOperand, Fn, insertBefore, Ins, Op, Ty, unlink } from "../ir.ts";
import { oppositeOf } from "../pass.ts";

const MOST_STEPS = 2;
const LONGEST = 4;

/** How many comparisons it joins, or zero if it is anything else. */
export function lengthOf(v: Ins, most: int = LONGEST): int {
  if (v.op === Op.Cmp) return 1;
  if (most < 2 || (v.op !== Op.And && v.op !== Op.Or) || v.ty !== Ty.I32) return 0;
  const [a, b] = [lengthOf(v.a, most - 1), lengthOf(v.b, most - 1)];
  return a > 0 && b > 0 && Math.min(a, b) === 1 && a + b <= most ? a + b : 0;
}

/** Whether a chain holds, or not */
export const asksChain = (c: Ins): boolean => c.op === Op.Cmp && c.x <= Cc.Ne && c.b.is(0n) && c.a.uses === 1 && lengthOf(c.a) > 1;

export const canFollow = (c: Ins): boolean =>
  !asksChain(c) && c.a.op !== Op.StackPointer && c.b.op !== Op.StackPointer && (!c.b.isConst || (c.b.imm > -32n && c.b.imm < 32n));

/** The jump tests by itself. */
const isShort = (c: Ins): boolean =>
  c.op === Op.Cmp && c.a.isInt && (c.b.is(0n) ? c.x <= Cc.Ge : c.b.is(-1n) && (c.x === Cc.Le || c.x === Cc.Gt));

function stepsIn(b: Block, v: Ins): int {
  if (v.floats || v.block !== b || v.op === Op.Phi) return 0;
  let steps = v.op >= Op.Div && v.op <= Op.UMod ? 100 : v.op === Op.Trunc || v.op === Op.Cmp ? 0 : 1;
  if (steps < 100) eachOperand(v, it => void (steps += stepsIn(b, it)));
  return steps;
}

function isHarmless(b: Block): boolean {
  let count = 0;
  for (let i = b.first!; i !== b.end; i = i.next!) if (!canRunAnyway(i) || ++count > 8) return false;
  return b.phis.length === 0;
}

function chain(fn: Fn, b: Block): boolean {
  const p = b.end.a;
  if (b.end.op !== Op.Branch || p.uses > 1 || lengthOf(p, LONGEST - 1) === 0) return false;
  for (const [next, common] of [b.succ.slice(), b.succ.toReversed()]) {
    const q = next.end.a;
    if (next.pred.length > 1 || next === b || next.end.op !== Op.Branch || !next.succ.includes(common) || next.loop !== b.loop) continue;
    if (q.op !== Op.Cmp || q.uses > 1 || q.block !== next || next.isCold !== b.isCold || !isHarmless(next) || !bringsSame(common, b, next)) continue;
    const other = next.succ[next.succ[0] === common ? 1 : 0];
    const isForeseen = b.isChanceTold || next.isChanceTold || [common, other].some(it => it.isCold || it.loop !== b.loop);
    const steps = stepsIn(next, q);
    const gains = !isShort(p) && !isShort(q) && (steps === 0 || chanceTo(b, next) > 0.9);
    if (!(canFollow(q) || (p.op === Op.Cmp && canFollow(p))) || steps > MOST_STEPS || (isForeseen && !gains)) continue;
    const isEither = b.succ[0] === common;
    const goesOn = chanceTo(b, next) * chanceTo(next, other);
    if (next.succ[0] !== (isEither ? common : other)) q.x = oppositeOf(q);
    for (let i = next.first!; i !== next.end; i = next.first!) {
      unlink(i);
      forgetPromises(insertBefore(b.end, i));
    }
    b.end.a = insertBefore(b.end, fn.make2(isEither ? Op.Or : Op.And, Ty.I32, p, q));
    b.end.a.uses++;
    p.uses--;
    q.uses--;
    b.succ = isEither ? [common, other] : [other, common];
    b.chance = isEither ? 1 - goesOn : goesOn;
    b.isChanceTold ||= next.isChanceTold;
    other.pred[other.pred.indexOf(next)] = b;
    forgetEdge(next, common);
    next.pred.length = next.succ.length = 0;
    return true;
  }
  return false;
}

/** One of the two is true or false, and the other has been tested. */
function withoutChoice(i: Ins): void {
  const [fixed, other] = i.b.isConst ? [i.b, i.c] : [i.c, i.b];
  if (i.ty !== Ty.I32 || !(fixed.is(0n) || fixed.is(1n)) || lengthOf(i.a) === 0 || lengthOf(other) === 0 || i.a.uses > 1) return;
  if (fixed.is(1n) !== (fixed === i.b)) {
    if (i.a.op !== Op.Cmp) return;
    i.a.x = oppositeOf(i.a);
  }
  i.become(fixed.is(1n) ? Op.Or : Op.And, i.a, other);
  i.x = 0;
}

export function chainTests(fn: Fn): boolean {
  let did = false;
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) if (i.op === Op.Select) withoutChoice(i);
  for (const b of fn.blocks) while (b.succ.length === 2 && chain(fn, b)) did = true;
  return did;
}
