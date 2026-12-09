// Fewer blocks and fewer branches.
import { wrapU64 } from "dough";
import { forgetEdge, goOnly, link, retarget, splitEdge } from "./edges.ts";
import { Block, Cases, Cc, drop, eachOperand, Fl, Fn, Ins, insertBefore, Loop, Op, replace, resolvedSoFar, Ty, unlink } from "./ir.ts";
import { takeExtreme } from "./extremes.ts";
import { anyOf, between, compared, inferWith, Known, knownOf, leastOf, mostOf, unsigned } from "./known.ts";
import { order, RARELY, sweep } from "./order.ts";
import { weightOf } from "./thread.ts";

function joinWithNext(b: Block): boolean {
  const next = b.succ[0];
  if (next.pred.length !== 1 || next === b) return false;
  if (next.phis.some(phi => phi.op === Op.Phi && resolvedSoFar(phi.args[0]).block === next)) return false;
  unlink(b.end);
  for (const phi of next.phis) {
    if (phi.op !== Op.Phi) continue;
    replace(phi, resolvedSoFar(phi.args[0]));
    // Until it is swept away, it tells where it has got to.
    b.append(phi);
  }
  for (let i = next.first; i !== null;) {
    const behind: Ins | null = i.next;
    b.append(i);
    i = behind;
  }
  const succ = next.succ;
  next.succ = [];
  b.succ = succ;
  for (const s of b.succ) s.pred[s.pred.indexOf(next)] = b;
  b.chance = next.chance;
  b.isChanceTold = next.isChanceTold;
  next.pred.length = next.phis.length = 0;
  return true;
}

export const bringsSame = (to: Block, a: Block, b: Block): boolean => {
  const [m, n] = [to.pred.indexOf(a), to.pred.indexOf(b)];
  return to.phis.every(phi => phi.op !== Op.Phi || resolvedSoFar(phi.args[m]) === resolvedSoFar(phi.args[n]));
};

/** One more way to `to`, which brings what that from `like` does. */
function enterLike(from: Block, to: Block, like: Block): void {
  const n = to.pred.indexOf(like);
  for (const phi of to.phis) phi.list?.push(phi.args[n]);
  to.pred.push(from);
}

/** It does nothing but jump. */
function bypass(fn: Fn, b: Block): boolean {
  const to = b.succ[0];
  if (to === b || b.phis.length > 0 || (to.headsLoop && b.headsLoop)) return false;
  let did = false;
  for (const from of b.pred.slice()) {
    if (!from.succ.includes(to)) {
      retarget(fn, from, b, to);
      enterLike(from, to, b);
    } else if (!bringsSame(to, from, b)) continue;
    else if (from.end.op === Op.Branch) {
      goOnly(from, to);
      did = true;
      continue;
    } else {
      retarget(fn, from, b, to);
      from.succ.splice(from.succ.lastIndexOf(to), 1);
    }
    forgetEdge(from, b);
    did = true;
  }
  if (b.pred.length > 0) return did;
  forgetEdge(b, to);
  b.succ.length = 0;
  return true;
}

/** What a block does nothing but gather for the next, that can gather itself. Needs the uses. */
export function passOn(fn: Fn): boolean {
  let did = false;
  for (const b of fn.blocks.toReversed()) {
    if (b.phis.length === 0 || b.first !== b.last || b.end.op !== Op.Jump || b.headsLoop || b.succ[0].headsLoop) continue;
    const to = b.succ[0];
    const n = to.pred.indexOf(b);
    if (b.pred.some(from => from.succ.includes(to))) continue;
    if (b.phis.some(phi => phi.uses !== to.phis.filter(it => it.args[n] === phi).length)) continue;
    b.pred.forEach((from, k) => {
      for (const phi of to.phis) {
        const v = phi.args[n].block === b ? phi.args[n].args[k] : phi.args[n];
        v.uses++;
        phi.args.push(v);
      }
      retarget(fn, from, b, to);
      to.pred.push(from);
    });
    for (const phi of b.phis) drop(phi);
    forgetEdge(b, to);
    b.pred.length = b.succ.length = b.phis.length = 0;
    did = true;
  }
  if (did) order(fn);
  return did;
}

export const canRunAnyway = (i: Ins): boolean =>
  (i.isPure && !i.mayTrap) || (i.op === Op.Load && (i.fl & (Fl.Safe | Fl.Volatile)) === Fl.Safe);

/** It now runs also where the program does not run it. */
export function forgetPromises(i: Ins): void {
  const isApart = i.op === Op.Or && i.b.isConst && (unsigned(i.ty, i.b.imm) & wrapU64(~(i.a.known?.zeros ?? 0n))) === 0n;
  i.known = null;
  if (!isApart) i.fl &= ~(Fl.Fits | Fl.Bool);
}

/** What it costs to do what is in the block in any case, or a lot. */
function priceOfSide(side: Block, from: Block, join: Block): int {
  if (side === join) return 0;
  if (side.pred.length !== 1 || side.succ.length !== 1 || side.succ[0] !== join || side === from) return 100;
  let price = 0;
  for (let i = side.first; i !== null && i !== side.last; i = i.next) {
    if (!canRunAnyway(i) || (i.op >= Op.Div && i.op <= Op.UMod) || i.op === Op.Sqrt) return 100;
    price += i.op === Op.Zext ? 0 : weightOf(i);
  }
  return price;
}

export function hoistAll(side: Block, to: Block): void {
  for (let i = side.first; i !== null && i !== side.last; i = side.first) {
    unlink(i);
    forgetPromises(insertBefore(to.end, i));
  }
}

/** The comparison can yield a mask for floating point numbers of the type. */
export const masks = (c: Ins, ty: Ty): boolean => c.op === Op.Cmp && c.a.ty === ty && ty <= Ty.F64;

/** By value: it is the address of an object from which a loop loads. A guess gets there sooner than a choice that waits for a load. */
function findLeads(fn: Fn): Uint8Array {
  const leads = new Uint8Array(fn.values);
  const work: Ins[] = [];
  for (const b of fn.blocks) for (let i = b.depth > 0 ? b.first : null; i !== null; i = i.next) if (i.op === Op.Load) work.push(i.a);
  while (work.length > 0) {
    const v = resolvedSoFar(work.pop()!);
    if (v.op !== Op.Phi || leads[v.id] === 1) continue;
    leads[v.id] = 1;
    work.push(...v.args);
  }
  return leads;
}

/** How many loads follow each other from `from` to `v` in a turn of the loop, or -1 if it does not come from there. */
function loadsBetween(loop: Loop, from: Ins, it: Ins, steps: int = 12, seen: Map<Ins, int> = new Map<Ins, int>()): int {
  const v = resolvedSoFar(it);
  if (v === from) return 0;
  const ends = v.op === Op.Phi ? v.block.headsLoop || v.args.length > 3 : !v.isPure && v.op !== Op.Load;
  if (steps === 0 || ends || v.floats || !loop.has(v.block)) return -1;
  const found = seen.get(v) ?? 0;
  if (found >> 8 >= steps) return (found & 255) - 1;
  let most = -1;
  eachOperand(v, o => void (most = Math.max(most, loadsBetween(loop, from, o, steps - 1, seen))));
  if (most >= 0 && v.op === Op.Load) most++;
  seen.set(v, (steps << 8) | (most + 1));
  return most;
}

/** The test follows an address that is loaded from where `chosen` of the turn before leads, while `x` and `y` are at hand. */
export function waitsLong(b: Block, c: Ins, chosen: Ins, x: Ins, y: Ins): boolean {
  const loop = b.loop;
  const isLoaded = (v: Ins): boolean => v.op === Op.Load || (v.n === 1 && v.isPure && resolvedSoFar(v.a).op === Op.Load);
  if (loop === null || c.op !== Op.Cmp || !(isLoaded(resolvedSoFar(c.a)) || isLoaded(resolvedSoFar(c.b)))) return false;
  return loop.head.phis.some(
    phi =>
      phi.args.some(next => loadsBetween(loop, chosen, next, 6) === 0) &&
      loadsBetween(loop, phi, c) - Math.max(loadsBetween(loop, phi, x), loadsBetween(loop, phi, y), 0) >= 2,
  );
}

/** A choice between values in place of one between ways. */
/** Both ways from `b` are empty. */
export function meetAgain(b: Block, join: Block, values: Ins[]): void {
  for (const side of b.succ) {
    forgetEdge(side === join ? b : side, join);
    if (side !== join) side.pred.length = side.succ.length = 0;
  }
  b.succ = [];
  goOnly(b, join);
  join.pred.push(b);
  join.phis.forEach((phi, k) => void phi.list?.push(values[k]));
}

function choose(fn: Fn, b: Block, leads: Uint8Array): boolean {
  const [yes, no, c] = [b.succ[0], b.succ[1], resolvedSoFar(b.end.a)];
  if (Math.abs(b.chance - 0.5) > (b.isChanceTold ? 0.4 : 0.49)) return false;
  const join = yes.succ.length === 1 && (yes.succ[0] === no || (no.succ.length === 1 && yes.succ[0] === no.succ[0])) ? yes.succ[0] : yes;
  if (join === b || priceOfSide(yes, b, join) + priceOfSide(no, b, join) > 4) return false;
  const [m, n] = [join.pred.indexOf(yes === join ? b : yes), join.pred.indexOf(no === join ? b : no)];
  const isLate = b.depth > 0 && c.op === Op.Cmp && (resolvedSoFar(c.a).op === Op.Load || resolvedSoFar(c.b).op === Op.Load);
  let choices = 0;
  for (const phi of join.phis) {
    if (phi.op !== Op.Phi) continue;
    const [x, y] = [resolvedSoFar(phi.args[m]), resolvedSoFar(phi.args[n])];
    if (x !== y) choices += (phi.isInt ? !(isLate && leads[phi.id] === 1) && !waitsLong(b, c, phi, x, y) : masks(c, phi.ty)) ? 1 : 100;
  }
  if (choices > 3) return false;
  if (yes !== join) hoistAll(yes, b);
  if (no !== join) hoistAll(no, b);
  const values = join.phis.map(phi => {
    if (phi.op !== Op.Phi) return phi;
    const [x, y] = [resolvedSoFar(phi.args[m]), resolvedSoFar(phi.args[n])];
    return x === y ? x : insertBefore(b.end, fn.make3(Op.Select, phi.ty, c, x, y));
  });
  fn.hasLimits ||= values.some(v => v.op === Op.Select && !v.isInt);
  meetAgain(b, join, values);
  return true;
}

const isSmall = (v: i64): boolean => v > -0x40000000n && v < 0x40000000n;
const isRange = (c: Ins): boolean =>
  (c.x === Cc.B || c.x === Cc.A) && c.b.imm > 0n && (isSmall(c.b.imm) || (c.b.ty === Ty.I64 && c.b.imm >> 62n === 0n));

/** What a test against a constant is about. */
function testedBy(c: Ins): Ins {
  let v = resolvedSoFar(c.a);
  if (isRange(c) && v.op === Op.Add && v.b.isConst && isSmall(v.b.imm) && !v.hasCopies) v = resolvedSoFar(v.a);
  return !v.hasCopies && (v.op === Op.Sext || (v.op === Op.Zext && c.b.imm >= 0n)) && isSmall(c.b.imm) ? resolvedSoFar(v.a) : v;
}

/** The values for which it holds, as pairs of the least and the greatest. */
function rangesOf(c: Ins, holds: boolean): i64[] {
  const [v, a, k] = [testedBy(c), resolvedSoFar(c.a), c.b.imm];
  const [least, most] = [leastOf(v.ty), mostOf(v.ty)];
  let [low, high, isInside] = [k, k, c.x === Cc.Eq];
  if (isRange(c)) {
    low = a !== v && a.op === Op.Add ? -a.b.imm : 0n;
    high = low + (c.x === Cc.B ? k - 1n : k);
    if (low < 0n && a.op === Op.Add && resolvedSoFar(a.a).op === Op.Zext) low = 0n;
    isInside = c.x === Cc.B;
  } else if (c.x > Cc.Ne) {
    if (c.x === Cc.Lt || c.x === Cc.Ge ? k === least : false) return [];
    low = a.op === Op.Zext && a !== v ? 0n : least;
    high = c.x === Cc.Lt || c.x === Cc.Ge ? k - 1n : k;
    isInside = c.x === Cc.Lt || c.x === Cc.Le;
  }
  if (low > high) return [];
  if (isInside === holds) return [low, high];
  const all: i64[] = low === least ? [] : [least, low - 1n];
  if (high !== most) all.push(high + 1n, most);
  return all;
}

/** The values with which the end of `b` goes to `to`. Empty if that cannot be told. */
function leadingTo(fn: Fn, b: Block, to: Block): i64[] {
  if (b.end.op === Op.Branch) return rangesOf(resolvedSoFar(b.end.a), b.succ[0] === to);
  const cases = fn.switches[b.end.y];
  const all: i64[] = [];
  for (let k = 0; cases.otherwise !== to && k < cases.to.length; k++) if (cases.to[k] === to) all.push(cases.low[k], cases.high[k]);
  if (cases.otherwise !== to || cases.to.length !== 1 || cases.to[0] === to || b.end.x !== 0) return all;
  if (cases.low[0] > leastOf(b.end.a.ty)) all.push(leastOf(b.end.a.ty), cases.low[0] - 1n);
  if (cases.high[0] < mostOf(b.end.a.ty)) all.push(cases.high[0] + 1n, mostOf(b.end.a.ty));
  return all;
}

function subjectOf(b: Block): Ins | null {
  const v = resolvedSoFar(b.end.a);
  if (b.end.op === Op.Switch) return b.succ.length === 2 ? v : null;
  return b.end.op === Op.Branch && v.op === Op.Cmp && !v.hasCopies && v.b.isConst && (v.x < Cc.B || isRange(v)) ? testedBy(v) : null;
}

/** It does nothing but test. */
function isBare(b: Block): boolean {
  for (let last = b.end; last !== b.first; last = last.prev!)
    if (resolvedSoFar(last.a) !== last.prev || last.prev!.uses !== 1 || !last.prev!.isPure) return false;
  return true;
}

const LEAST_IN_CHAIN = 7;

/** Of a block that does nothing but choose by `v`, if none is among the ranges. */
function casesBehind(fn: Fn, b: Block, v: Ins, ranges: [i64, i64, i32][]): Cases | null {
  if (b.first !== b.end || b.end.op !== Op.Switch || b.end.x !== 0 || resolvedSoFar(b.end.a) !== v) return null;
  const cases = fn.switches[b.end.y];
  const areNew = cases.low.every((low, k) => ranges.every(it => it[1] < low || cases.high[k] < it[0]));
  return areNew && b.pred.length === 1 && b.phis.length === 0 ? cases : null;
}

/** Tests of one value, each of which is only made if those ahead have failed, become a choice among cases. Needs to know what is cold. */
export function gatherTests(fn: Fn, b: Block, least: int = LEAST_IN_CHAIN, counts: (from: Block, to: Block) => boolean = () => true): void {
  const v = subjectOf(b);
  if (v === null) return;
  const goesOn = (it: Block): boolean => it.pred.length === 1 && it.phis.length === 0 && it !== b && subjectOf(it) === v && isBare(it);
  const [chain, ranges]: [Block[], [i64, i64, i32][]] = [[], []];
  let otherwise = b;
  for (let isLast = false; !isLast;) {
    const at = otherwise;
    const way = goesOn(at.succ[1]) || (!goesOn(at.succ[0]) && leadingTo(fn, at, at.succ[0]).every(isSmall)) ? 0 : 1;
    const all = leadingTo(fn, at, at.succ[way]);
    let isNew = all.length > 0 && all.every(isSmall);
    for (let k = 0; k < all.length; k += 2) isNew &&= ranges.every(it => it[1] < all[k] || all[k + 1] < it[0]);
    if (!isNew) break;
    for (let k = 0; k < all.length; k += 2) ranges.push([all[k], all[k + 1], chain.length]);
    chain.push(at);
    otherwise = at.succ[1 - way];
    isLast = !goesOn(otherwise);
  }
  const wayOut = (it: Block, k: int): int => (it.succ[1] === (chain.at(k + 1) ?? otherwise) ? 0 : 1);
  const counted = chain.filter((it, k) => counts(it, it.succ[wayOut(it, k)])).length;
  const isTold = chain.every(it => it.isChanceTold);
  const more = chain.length > 2 && least === LEAST_IN_CHAIN ? casesBehind(fn, otherwise, v, ranges) : null;
  if (more === null && (counted < least || counted * 4 < chain.length * 3)) return;
  const [targets, chances]: [Block[], number[]] = [[], []];
  let left: number = 1.0;
  chain.forEach((it, k) => {
    const way = wayOut(it, k);
    targets.push(splitEdge(fn, it, it.succ[way]));
    const isRare = it.succ[way].succ[0].isCold;
    const share = 1 / (chain.length + 1 + (more?.to.length ?? 0));
    chances.push(isRare ? 1e-6 : isTold ? left * (way === 0 ? it.chance : 1 - it.chance) : share);
    left -= chances[k];
  });
  const cases = new Cases(more?.otherwise ?? splitEdge(fn, chain[chain.length - 1], otherwise));
  const ways = [...targets, ...(more === null ? [cases.otherwise] : otherwise.succ.slice())];
  more?.to.forEach((to, k) => {
    ranges.push([more.low[k], more.high[k], targets.push(to) - 1]);
    chances.push(left * (more.chances.at(k) ?? 1 / (more.to.length + 1)));
  });
  ranges.sort((x, y) => (x[0] < y[0] ? -1 : 1));
  for (const [low, high, k] of ranges) {
    cases.low.push(low);
    cases.high.push(high);
    cases.to.push(targets[k]);
    cases.chances.push(chances[k] / ranges.filter(it => it[2] === k).length);
  }
  for (const to of ways) to.pred[more === null ? 0 : Math.max(to.pred.indexOf(otherwise), 0)] = b;
  for (const it of more === null ? chain : [...chain, otherwise]) if (it !== b) it.pred.length = it.succ.length = 0;
  b.succ = ways;
  b.end.become(Op.Switch, v, null);
  b.end.x = 0;
  b.end.y = fn.switches.push(cases) - 1;
}

/** With the values in the lists of ranges to `common`, and with the rest to `other`. Null if that takes many tests. */
function casesFor(v: Ins, lists: i64[][], common: Block, other: Block): Cases | null {
  const pairs: [i64, i64][] = [];
  for (const list of lists) for (let n = 0; n < list.length; n += 2) pairs.push([list[n], list[n + 1]]);
  pairs.sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const cases = new Cases(other);
  for (const [low, high] of pairs) {
    const last = cases.to.length - 1;
    if (last < 0 || (cases.high[last] < low && cases.high[last] + 1n < low)) {
      cases.low.push(low);
      cases.high.push(high);
      cases.to.push(common);
    } else if (high > cases.high[last]) cases.high[last] = high;
  }
  const last = cases.to.length - 1;
  const isOuter = last === 1 && cases.low[0] === leastOf(v.ty) && cases.high[1] === mostOf(v.ty);
  if (last < 0) return null;
  if (last > 0 && !isOuter && (cases.low[0] < -0x40000000n || cases.high[last] > 0x40000000n || cases.high[last] - cases.low[0] > 127n))
    return null;
  if (isOuter) {
    [cases.low, cases.high] = [[cases.high[0] + 1n], [cases.low[1] - 1n]];
    cases.to = [other];
    cases.otherwise = common;
  }
  return cases;
}

/** Guesses do not add up to a certainty. */
function testOnce(fn: Fn, b: Block, v: Ins, cases: Cases, common: Block, other: Block, chance: number): void {
  b.succ = [common, other];
  b.chance = common.isCold || other.isCold || fn.entered > 0 ? chance : Math.min(Math.max(chance, 1 / 32), 31 / 32);
  b.isChanceTold = true;
  b.end.become(Op.Switch, v, null);
  b.end.y = fn.switches.push(cases) - 1;
}

export const chanceTo = (from: Block, to: Block): number => (from.succ[0] === to ? from.chance : 1 - from.chance);

function inBoth(one: i64[], other: i64[]): i64[] {
  const all: i64[] = [];
  for (let m = 0; m < one.length; m += 2)
    for (let n = 0; n < other.length; n += 2) {
      const [low, high] = [one[m] > other[n] ? one[m] : other[n], one[m + 1] < other[n + 1] ? one[m + 1] : other[n + 1]];
      if (low <= high) all.push(low, high);
    }
  return all;
}

/** Whichever way the test goes, another one of the value follows, and these lead to the same two places. */
function joinBothWays(fn: Fn, b: Block, v: Ins): boolean {
  const [yes, no] = [b.succ[0], b.succ[1]];
  if (!yes.succ.every(to => no.succ.includes(to) && !to.isCold && bringsSame(to, yes, no))) return false;
  for (const common of yes.succ) {
    const ways = [leadingTo(fn, b, yes), leadingTo(fn, yes, common), leadingTo(fn, b, no), leadingTo(fn, no, common)];
    const other = yes.succ[yes.succ[0] === common ? 1 : 0];
    const cases = ways.some(it => it.length === 0)
      ? null
      : casesFor(v, [inBoth(ways[0], ways[1]), inBoth(ways[2], ways[3])], common, other);
    if (cases === null) continue;
    const chance = b.chance * chanceTo(yes, common) + (1 - b.chance) * chanceTo(no, common);
    for (const to of [common, other]) {
      forgetEdge(no, to);
      to.pred[to.pred.indexOf(yes)] = b;
    }
    yes.pred.length = yes.succ.length = no.pred.length = no.succ.length = 0;
    testOnce(fn, b, v, cases, common, other, chance);
    return true;
  }
  return false;
}

/** Tests of one value that lead to the same place. */
function joinTests(fn: Fn, b: Block): boolean {
  const v = subjectOf(b);
  if (v === null) return false;
  const goesOn = (next: Block): boolean => next.pred.length === 1 && next !== b && subjectOf(next) === v && isBare(next);
  for (let k = 0; k < 2; k++) {
    const [next, common] = [b.succ[k], b.succ[1 - k]];
    if (!next.succ.includes(common) || !goesOn(next) || !bringsSame(common, b, next)) continue;
    const other = next.succ[next.succ[0] === common ? 1 : 0];
    const [first, second] = [leadingTo(fn, b, common), leadingTo(fn, next, common)];
    const cases = first.length === 0 || second.length === 0 ? null : casesFor(v, [first, second], common, other);
    if (cases === null) continue;
    const chance = 1 - chanceTo(b, next) * chanceTo(next, other);
    other.pred[other.pred.indexOf(next)] = b;
    forgetEdge(next, common);
    next.pred.length = next.succ.length = 0;
    testOnce(fn, b, v, cases, common, other, chance);
    return true;
  }
  return b.succ.every(goesOn) && joinBothWays(fn, b, v);
}

function knownIf(v: Ins, given: Known, of: Ins, depth: int): Known {
  const it = resolvedSoFar(of);
  if (it === v) return given;
  if (it.isConst) return knownOf(it, it.block);
  if (depth === 0 || !it.isPure || it.hasCopies || it.n === 0 || it.n > 2) return anyOf(it.ty);
  return inferWith(it, o => knownIf(v, given, o, depth - 1));
}

/** What passes the next test would pass this one, and what fails goes to the same place. */
function leaveToNext(fn: Fn, b: Block): boolean {
  const c = resolvedSoFar(b.end.a);
  if (b.end.op !== Op.Branch || c.op !== Op.Cmp || !c.a.isInt || c.hasCopies) return false;
  for (let k = 0; k < 2; k++) {
    const [next, common] = [b.succ[k], b.succ[1 - k]];
    const v = next.pred.length === 1 && next !== b && next.succ.includes(common) ? subjectOf(next) : null;
    if (v === null || v.hasCopies || !isBare(next) || !bringsSame(common, b, next)) continue;
    const other = next.succ[next.succ[0] === common ? 1 : 0];
    const passing = leadingTo(fn, next, other);
    if (passing.length !== 2 || other === common) continue;
    const given = between(v.ty, passing[0], passing[1]);
    if (compared(c.x, knownIf(v, given, c.a, 3), knownIf(v, given, c.b, 3)) !== 1 - k) continue;
    const passes = chanceTo(b, next) * chanceTo(next, other);
    if (next.end.op === Op.Branch) next.chance = next.succ[0] === other ? passes : 1 - passes;
    hoistAll(next, b);
    goOnly(b, next);
    return true;
  }
  return false;
}

/** What ends the program in the same way is there once. */
function shareEnd(fn: Fn, b: Block, known: Map<string, Block>): boolean {
  const i = b.first!;
  if (
    b.phis.length > 0 ||
    (i.op === Op.Call &&
      !((i.fl & Fl.Direct) !== 0 && i.next === b.last && i.args.every(v => resolvedSoFar(v).floats && !resolvedSoFar(v).hasCopies)))
  )
    return false;
  const key = i.op === Op.Call ? i.x + ":" + i.args.map(v => resolvedSoFar(v).id).join() : "" + i.op;
  const same = known.get(key);
  if (same === undefined) return (void known.set(key, b), false);
  for (const from of b.pred.slice()) {
    if (from.succ.includes(same)) continue;
    retarget(fn, from, b, same);
    forgetEdge(from, b);
    same.pred.push(from);
  }
  return b.pred.length === 0;
}

/** Nothing gets to what leads to where nothing gets. */
function cutBack(b: Block): boolean {
  let did = false;
  for (let i = b.end.prev; i !== null && (i.isIdle || i.op === Op.Store) && (i.fl & Fl.Volatile) === 0 && i.uses === 0; i = b.end.prev) {
    drop(i);
    did = true;
  }
  if (b.first !== b.last) return did;
  for (const from of b.pred.slice()) {
    if (from.end.op !== Op.Jump) continue;
    forgetEdge(from, b);
    from.succ.length = 0;
    from.end.op = Op.Unreachable;
    did = true;
  }
  return did;
}

/** Needs the uses. */
export function merge(fn: Fn, chooses: boolean): boolean {
  let did = false;
  const ends = new Map<string, Block>();
  const leads = chooses ? findLeads(fn) : new Uint8Array(0);
  for (let k = fn.blocks.length - 1; k >= 0; k--) {
    const b = fn.blocks[k];
    if (b.pred.length === 0 && k > 0) continue;
    if (b.end.op === Op.Unreachable && cutBack(b)) did = true;
    if (b.succ.length === 0 && k > 0 && (b.first!.op === Op.Trap || (b.first!.fl & Fl.NoReturn) !== 0) && shareEnd(fn, b, ends)) did = true;
  }
  for (let k = fn.blocks.length - 1; k >= 0; k--) {
    const b = fn.blocks[k];
    if (b.pred.length === 0 && k > 0) continue;
    for (let again = true; again; did ||= again) {
      if (b.end.op === Op.Jump) again = b.succ.length === 1 && joinWithNext(b);
      else if (b.end.op === Op.Branch && takeExtreme(fn, b)) fn.hasLimits = true;
      else
        again =
          b.succ.length === 2 && (joinTests(fn, b) || leaveToNext(fn, b) || (chooses && b.end.op === Op.Branch && choose(fn, b, leads)));
    }
    if (b.first === b.last && b.end.op === Op.Jump && k > 0 && bypass(fn, b)) did = true;
  }
  return did;
}

/** Leaves the uses and the order as they should be. */
export function tidy(fn: Fn, chooses: boolean): boolean {
  if (!merge(fn, chooses)) return false;
  order(fn);
  sweep(fn);
  return true;
}

/** So that there is a place for what has to happen on the way. */
export function isCritical(from: Block, to: Block): boolean {
  return from.succ.length > 1 && to.pred.length > 1;
}

export function branchAt(fn: Fn, b: Block, c: Ins, yes: Block, no: Block, isRare: boolean): void {
  b.append(fn.make1(Op.Branch, Ty.Void, c));
  link(b, yes);
  link(b, no);
  b.chance = isRare ? RARELY : 0.5;
  b.isChanceTold = isRare;
}
