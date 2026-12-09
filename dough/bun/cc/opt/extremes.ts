// Tests of floating point numbers that come to taking the greater or the lesser.
import { i64, int } from "dough";
import { forgetEdge, goOnly } from "./edges.ts";
import { bringsSame, chanceTo, hoistAll, meetAgain } from "./flow.ts";
import { Block, Cc, Fn, Ins, insertBefore, Op, resolvedSoFar, Ty } from "./ir.ts";
import { numberIn } from "./spans.ts";
import { Feature } from "./world.ts";

/** What the steps make of the whole number `x`, each of what the one ahead has made. The last is an integer. */
function outcomeOf(steps: Ins[], x: number): i64 | null {
  let n: i64 | null = null;
  for (const i of steps) {
    if (i.op === Op.FMin || i.op === Op.FMax) {
      const by = numberIn(i.a.op === Op.FConst ? i.a : i.b);
      x = i.op === Op.FMin ? Math.min(x, by) : Math.max(x, by);
    } else if (i.op === Op.F2I) n = Math.floor(x) === x && Math.abs(x) < 2147483648 ? i64(0 + Math.trunc(x)) : null;
    else if (i.op !== Op.Trunc) return null;
  }
  return n;
}

/** Beyond a limit, a number is taken for what the limit itself would come to. */
function limit(fn: Fn, b: Block): boolean {
  const c = resolvedSoFar(b.end.a);
  if (c.op !== Op.Cmp || c.b.op !== Op.FConst || c.a.ty > Ty.F64 || (c.x & 15) < Cc.Lt || (c.x & 15) > Cc.Gt) return false;
  const isEmpty = (it: Block): boolean => it.first === it.last && it.pred.length === 1 && it.succ.length === 1;
  const way = b.succ[0].first !== b.succ[0].last && b.succ[0].pred.length === 1 ? 0 : 1;
  const [side, other] = [b.succ[way], b.succ[1 - way]];
  const join = side.succ.length === 1 ? side.succ[0] : b;
  if (join === b || side.pred.length > 1 || (other !== join && !(isEmpty(other) && other.succ[0] === join))) return false;
  const [m, n] = [join.pred.indexOf(side), join.pred.indexOf(other === join ? b : other)];
  const differ = join.phis.filter(phi => phi.op === Op.Phi && resolvedSoFar(phi.args[m]) !== resolvedSoFar(phi.args[n]));
  const steps: Ins[] = [];
  let last = resolvedSoFar(c.a);
  for (let i = side.first!; i !== side.end; i = i.next!) {
    if (i.op === Op.Cmp && i.uses === 0) continue;
    const [x, y] = [resolvedSoFar(i.a), i.n > 1 ? resolvedSoFar(i.b) : null];
    if (i.to !== i || i.n === 0 || !(x === last ? y === null || y.op === Op.FConst : y === last && x.op === Op.FConst)) return false;
    steps.push((last = i));
  }
  if (differ.length !== 1 || resolvedSoFar(differ[0].args[m]) !== last || !resolvedSoFar(differ[0].args[n]).isConst) return false;
  if (outcomeOf(steps, numberIn(c.b)) !== resolvedSoFar(differ[0].args[n]).imm) return false;
  // How it compares on the way through `side`
  const cc = way === 0 ? c.x : c.x ^ Cc.Neg;
  const op = cc === Cc.Gt || cc === Cc.Ge || cc === Cc.NotLt || cc === Cc.NotLe ? Op.FMax : Op.FMin;
  const within = insertBefore(b.end, cc < Cc.Neg ? fn.make2(op, c.a.ty, c.a, c.b) : fn.make2(op, c.a.ty, c.b, c.a));
  if (resolvedSoFar(steps[0].a) === resolvedSoFar(c.a)) steps[0].a = within;
  else steps[0].b = within;
  hoistAll(side, b);
  const values = join.phis.map(phi => (phi.op === Op.Phi ? phi.args[m] : phi));
  meetAgain(b, join, values);
  return true;
}

const testIn = (b: Block): Ins => resolvedSoFar(b.end.a);
const isAbout = (c: Ins, a: Ins, b: Ins): boolean => c.op === Op.Cmp && resolvedSoFar(c.a) === a && resolvedSoFar(c.b) === b;
const lengthOf = (b: Block): int => (b.first === b.last ? 1 : b.first!.next === b.last ? 2 : b.first!.next!.next === b.last ? 3 : 4);

/** The tests right ahead have shown that it is not NaN. */
function isOrdered(v: Ins, at: Block): boolean {
  if (v.op === Op.I2F || (v.op === Op.FConst && numberIn(v) === numberIn(v))) return true;
  for (let [b, left] = [at, 3]; left > 0 && b.pred.length === 1; b = b.pred[0], left--) {
    const [from, c] = [b.pred[0], testIn(b.pred[0])];
    if (from.end.op !== Op.Branch || c.op !== Op.Cmp || c.x !== (from.succ[0] === b ? Cc.Ord : Cc.Unord)) return false;
    if (resolvedSoFar(c.a) === v || resolvedSoFar(c.b) === v) return true;
  }
  return false;
}

/** Where it goes if the numbers compare so, and if not. Nowhere if that is not what it asks. */
function waysIf(b: Block, cc: Cc): Block[] {
  const c = testIn(b);
  if (b.end.op !== Op.Branch || c.op !== Op.Cmp || c.a.isInt || c.block !== b) return [];
  return c.x === cc ? b.succ.slice() : c.x === (cc === Cc.Eq || cc === Cc.Unord ? cc ^ 1 : cc ^ Cc.Neg) ? [b.succ[1], b.succ[0]] : [];
}

const passesOn = (b: Block): boolean => b.first === b.last && b.phis.length === 0 && b.succ.length === 1;

/** `x > y || (x == y && 1 / x > 0) ? x : y`, and the same for the lesser: zeros have a sign. */
function withSign(fn: Fn, b: Block, cc: Cc): boolean {
  const first = waysIf(b, cc);
  if (first.length === 0 || testIn(b).a.ty > Ty.F64) return false;
  const [x, y, same] = [resolvedSoFar(testIn(b).a), resolvedSoFar(testIn(b).b), first[1]];
  const second = waysIf(same, Cc.Eq);
  if (second.length === 0 || same.pred.length > 1 || lengthOf(same) !== 2 || !isAbout(testIn(same), x, y)) return false;
  const sign = second[0];
  const [third, inverse, test] = [waysIf(sign, cc), sign.first!, testIn(sign)];
  if (third.length === 0 || sign.pred.length > 1 || lengthOf(sign) !== 3 || !isOrdered(x, b) || !isOrdered(y, b)) return false;
  if (inverse.op !== Op.Div || inverse.a.op !== Op.FConst || numberIn(inverse.a) !== 1 || resolvedSoFar(inverse.b) !== x) return false;
  if (test.a !== inverse || test.b.op !== Op.FConst || numberIn(test.b) !== 0) return false;
  const [from, to] = [
    [b, sign, same, sign],
    [first[0], third[0], second[1], third[1]],
  ];
  const join = passesOn(to[0]) ? to[0].succ[0] : to[0];
  if (!to.every(it => it === join || (passesOn(it) && it.succ[0] === join))) return false;
  const places = to.map((it, k) => join.pred.indexOf(it === join ? from[k] : it));
  const brought = (phi: Ins): Ins[] => places.map(n => resolvedSoFar(phi.args[n]));
  const differ = join.phis.filter(phi => phi.op === Op.Phi && brought(phi).some(v => v !== brought(phi)[0]));
  if (differ.length !== 1 || brought(differ[0]).some((v, k) => v !== (k < 2 ? x : y))) return false;
  const put = (i: Ins): Ins => insertBefore(b.end, i);
  const found = (one: Ins, other: Ins): Ins =>
    put(fn.make1(Op.Bitcast, x.ty - 2, put(fn.make2(cc === Cc.Gt ? Op.FMax : Op.FMin, x.ty, one, other))));
  const it = put(fn.make1(Op.Bitcast, x.ty, put(fn.make2(cc === Cc.Gt ? Op.And : Op.Or, x.ty - 2, found(x, y), found(y, x)))));
  const values = join.phis.map(phi => (phi === differ[0] ? it : phi.op === Op.Phi ? phi.args[places[0]] : phi));
  to.forEach((way, k) => {
    forgetEdge(from[k], way);
    if (way === join || way.pred.length > 0) return;
    forgetEdge(way, join);
    way.succ.length = 0;
  });
  for (const gone of [same, sign]) gone.pred.length = gone.succ.length = 0;
  b.succ = [];
  goOnly(b, join);
  join.pred.push(b);
  join.phis.forEach((phi, k) => void phi.list?.push(values[k]));
  return true;
}

/** One test tells whether one of two is NaN. */
function bothOrdered(fn: Fn, b: Block): boolean {
  const isAlone = (c: Ins): boolean => resolvedSoFar(c.a) === resolvedSoFar(c.b);
  const first = waysIf(b, Cc.Unord);
  if (first.length === 0 || !isAlone(testIn(b))) return false;
  const [common, next] = [first[0], first[1]];
  const second = waysIf(next, Cc.Unord);
  if (second.length === 0 || second[0] !== common || second[1] === common || next.pred.length > 1 || lengthOf(next) !== 2) return false;
  if (!isAlone(testIn(next)) || testIn(next).a.ty !== testIn(b).a.ty || !bringsSame(common, b, next)) return false;
  b.end.a = insertBefore(b.end, fn.compare(testIn(b).x, testIn(b).a, testIn(next).a));
  hoistAll(next, b);
  forgetEdge(next, common);
  second[1].pred[second[1].pred.indexOf(next)] = b;
  b.succ[b.succ.indexOf(next)] = second[1];
  next.pred.length = next.succ.length = 0;
  return true;
}

/** `x == 0 || x != x`, for which x64 has one flag. */
function sameOrNaN(fn: Fn, b: Block, cc: Cc): boolean {
  const first = waysIf(b, cc);
  if (first.length === 0 || testIn(b).a.ty > Ty.F64 || (fn.features & Feature.Arm64) !== 0) return false;
  const [common, next] = [first[0], first[1]];
  const second = waysIf(next, cc === Cc.Eq ? Cc.Unord : Cc.Eq);
  if (second.length === 0 || second[0] !== common || second[1] === common || next.pred.length > 1 || lengthOf(next) !== 2) return false;
  const [same, doubt] = cc === Cc.Eq ? [testIn(b), testIn(next)] : [testIn(next), testIn(b)];
  const [x, y] = [resolvedSoFar(same.a), resolvedSoFar(same.b)];
  const asks = isAbout(doubt, x, y) || isAbout(doubt, y, x) || (isAbout(doubt, x, x) && isOrdered(y, b));
  if (!asks || !bringsSame(common, b, next)) return false;
  const passes = (b.isChanceTold || !next.isChanceTold ? chanceTo(b, next) : 1) * chanceTo(next, second[1]);
  [b.chance, b.isChanceTold] = [b.succ[0] === common ? 1 - passes : passes, b.isChanceTold || next.isChanceTold];
  b.end.a = insertBefore(b.end, fn.compare(b.succ[0] === common ? Cc.Alike : Cc.Apart, x, y));
  hoistAll(next, b);
  forgetEdge(next, common);
  second[1].pred[second[1].pred.indexOf(next)] = b;
  b.succ[b.succ.indexOf(next)] = second[1];
  next.pred.length = next.succ.length = 0;
  return true;
}

/** `b` ends in a branch. */
export const takeExtreme = (fn: Fn, b: Block): boolean =>
  !testIn(b).a.isInt &&
  (limit(fn, b) ||
    withSign(fn, b, Cc.Gt) ||
    withSign(fn, b, Cc.Lt) ||
    bothOrdered(fn, b) ||
    sameOrNaN(fn, b, Cc.Eq) ||
    sameOrNaN(fn, b, Cc.Unord));
