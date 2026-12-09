// The order within a block.
import { isNumber } from "./holes.ts";
import { Block, BY_REGISTER, eachOperand, Fl, Fn, Ins, insertBefore, mapOperands, Op, Ty, unlink } from "./ir.ts";
import { sweep } from "./order.ts";
import { isSlow } from "./place.ts";
import { Feature } from "./world.ts";

function canWait(i: Ins): boolean {
  if (i.op === Op.Load) return !i.writes && (i.a.floats || i.a.uses > 1);
  if (!i.isPure || i.mayTrap || i.ty === Ty.Void || isSlow(i)) return false;
  let dying = 0;
  // What can read from memory stays at the load.
  eachOperand(
    i,
    v => void (dying += v.floats || v.uses > 1 ? 0 : i.op === Op.Lanes && v.op === Op.Load && (v.fl & Fl.Fixed) === 0 ? 2 : 1),
  );
  return dying < 2;
}

/** What is computed from it takes its place. */
function isSteppedOn(phi: Ins, b: Block): boolean {
  if (b.end.op !== Op.Jump || b.succ[0] !== phi.block) return false;
  const next = phi.args[phi.block.pred.indexOf(b)];
  return next.block === b && next.op === Op.Add && next.a === phi;
}

/** It may come to be one instruction with what uses `v`. */
function takesIn(i: Ins, v: Ins, depth: int): boolean {
  let found = i === v;
  if (depth > 0 && i.uses === 1 && i.op !== Op.Phi) eachOperand(i, o => void (found ||= takesIn(o, v, depth - 1)));
  return found;
}

/** A step that is all that happens behind the test for the end comes ahead of it, so that the loop ends with the test. */
export function stepAhead(fn: Fn): void {
  const isUsedBehind = new Set<Ins>();
  const note = (v: Ins, at: Block): void => void (v.op === Op.Phi && v.block.headsLoop && !v.block.loop!.has(at) && isUsedBehind.add(v));
  for (const b of fn.blocks) {
    for (const phi of b.phis) for (const v of phi.args) note(v, b);
    for (let i = b.first; i !== null; i = i.next) eachOperand(i, v => note(v, b));
  }
  for (const b of fn.blocks) {
    const [from, head] = [b.pred.at(0), b.succ.at(0)];
    if (b.end.op !== Op.Jump || b.pred.length !== 1 || b.isCold || !head!.headsLoop || head!.loop !== b.loop || from === head!.idom)
      continue;
    const test = from!.end.a;
    if (from!.end.op !== Op.Branch || test !== from!.end.prev || from!.succ.some(to => to !== b && (to.isCold || b.loop!.has(to))))
      continue;
    const steps: Ins[] = [];
    for (let i = b.first!; i !== b.end; i = i.next!) steps.push(i);
    const isStep = (i: Ins): boolean =>
      i.op === Op.Add && i.a.op === Op.Phi && i.b.isConst && isSteppedOn(i.a, b) && !isUsedBehind.has(i.a) && !takesIn(test, i.a, 3);
    if (steps.length > 2 || !steps.every(isStep)) continue;
    for (const it of steps) unlink(it);
    for (const it of steps) insertBefore(test, it);
  }
}

const isShift = (i: Ins): boolean => i.op >= Op.Shl && i.op <= Op.Sar;
const overwrites = (i: Ins): boolean =>
  i.ty <= Ty.I64 && ((i.op >= Op.And && i.op <= Op.Xor) || i.op === Op.Sub || (isShift(i) && i.b.isConst));

/** What comes of a product and is multiplied in the next turn of the loop, which waits long enough for that */
function factorsOf(fn: Fn): Set<Ins> {
  const factors = new Set<Ins>();
  for (const b of fn.blocks) {
    for (let product = b.loop === null ? null : b.first; product !== null; product = product.next) {
      if (product.op !== Op.Mul) continue;
      const after = new Set<Ins>([product]);
      for (let [i, n] = [product.next, 0]; i !== null && n < 48; i = i.next, n++) {
        const user = i;
        eachOperand(i, v => void (after.has(v) && after.add(user)));
      }
      eachOperand(product, v => {
        const phi = v.op === Op.Trunc ? v.a : v;
        if (phi.op === Op.Phi) for (const it of phi.args) if (after.has(it)) factors.add(it);
      });
    }
  }
  return factors;
}

/** Within a block, what holds no more registers by it is put off until it is used. */
export function putOff(fn: Fn): void {
  const waits = ++fn.epoch;
  const [waiting, loads]: [Ins[], Ins[]] = [[], []];
  const factors = factorsOf(fn);
  const spares = (i: Ins): boolean =>
    i.op === Op.Ext || (isShift(i) && !i.b.isConst && i.b.mark !== waits && (fn.features & Feature.Bmi2) !== 0);
  /** The only other use of what `i` overwrites saves a copy by coming first. */
  const comesBefore = (i: Ins): Ins | null => {
    if (!overwrites(i)) return null;
    const v = i.a.op === Op.Trunc && i.a.uses === 1 ? i.a.a : i.a;
    for (let k = waiting.length - 1; v.uses === 2 && k >= 0 && k >= waiting.length - 12; k--)
      if (waiting[k].mark === waits && waiting[k] !== i && waiting[k].a === v && spares(waiting[k])) return waiting[k];
    return null;
  };
  const release = (v: Ins, ahead: Ins): void => {
    const work = [v];
    while (work.length > 0) {
      const i = work[work.length - 1];
      const before = work.length;
      if (i.mark === waits) eachOperand(i, o => void (o.mark === waits && work.push(o)));
      const first = i.mark === waits ? comesBefore(i) : null;
      if (first !== null) work.push(first);
      if (work.length > before) continue;
      work.pop();
      if (i.mark === waits) insertBefore(ahead, i).mark = 0;
    }
  };
  const [tested, follows, wider] = [new Set<Ins>(), new Set<Ins>(), new Map<Ins, Ins>()];
  const tellsSign = (v: Ins): boolean => v.isInt && (v.op === Op.Add || v.op === Op.Sub || (v.op >= Op.And && v.op <= Op.Xor));
  for (const b of fn.blocks) {
    // It tells by itself what a test that follows it would.
    for (let [i, next] = [b.depth > 0 && (fn.features & Feature.Arm64) === 0 ? b.first : null, b.first]; i !== null; i = next) {
      const [test, v] = [i.a, i.a.a];
      next = i.next;
      if ((i.op !== Op.Select && i.op !== Op.Branch) || test.op !== Op.Cmp || test.uses > 1 || test.block !== b) continue;
      if (!test.b.is(0n) || v.block !== b || v.uses > 2 || !tellsSign(v)) continue;
      if (i.op === Op.Branch || ![i.b, i.c].every(it => it === v || it.floats || it.block !== b)) tested.add(v);
      else {
        for (const it of [i, test]) unlink(it);
        for (const it of [i, test]) insertBefore(v.next!, it);
        follows.add(i);
      }
    }
    for (let i = b.first; i !== null;) {
      const [now, next]: [Ins, Ins | null] = [i, i.next];
      if ((canWait(now) && !follows.has(now) && !factors.has(now)) || tested.has(now)) {
        if (now.op === Op.Load) loads.push(now);
        if ((now.op === Op.Sext || now.op === Op.Zext) && now.a.op === Op.Load && now.a.uses === 1) wider.set(now.a, now);
        unlink(now);
        now.mark = waits;
        waiting.push(now);
      } else {
        for (; now.changes && loads.length > 0; loads.shift()) release(wider.get(loads[0]) ?? loads[0], now);
        // What the end tests comes last.
        // A step can then be made in place.
        if (now.op === Op.Jump) for (const it of loads) if (it.mark === waits) release(it, now);
        if (next === null)
          for (const it of waiting)
            if (it.mark === waits && it !== now.a && !(it.uses === 1 && (it === now.a.a || it === now.a.b))) release(it, now);
        const first = comesBefore(now);
        if (first !== null) release(first, now);
        // One comparison does for all that choose by it.
        const alike = now.op === Op.Select && factors.has(now) ? waiting.filter(it => it.op === Op.Select && it.a === now.a) : [];
        for (const it of alike) if (it.mark === waits) eachOperand(it, v => void (v.mark === waits && v !== now.a && release(v, now)));
        for (const it of alike) release(it, now);
        eachOperand(now, v => void (v.mark === waits && release(v, now)));
      }
      i = next;
    }
    for (const it of waiting) if (it.mark === waits) release(it, b.end);
    waiting.length = loads.length = 0;
  }
}

/** Soon, on the usual way */
function isUsedAfter(v: Ins, i: Ins, b: Block): boolean {
  let at = i.next;
  for (let n = 0; n < 24 && at !== null; n++) {
    let isUsed = false;
    eachOperand(at, o => void (isUsed ||= o === v || (o.op === Op.Trunc && o.a === v)));
    if (isUsed) return true;
    if (at.next !== null) at = at.next;
    else {
      const usual = b.succ.filter(it => !it.isCold && it.frequency * 2 > b.frequency);
      if (usual.length !== 1 || usual[0].pred.length !== 1) return false;
      b = usual[0];
      at = b.first;
    }
  }
  return false;
}

/** What needs a copy of what `i` shifts, only because it comes first */
function copiesAhead(i: Ins): Ins | null {
  for (let [at, n] = [i.prev, 0]; n < 6 && at !== null; at = at.prev, n++)
    if (at.op === Op.And && at.b.isConst && (at.a === i.a || (at.a.op === Op.Trunc && at.a.a === i.a))) return at;
  return null;
}

/** Shifts that would need a copy take the count from a register, if several in a loop share it. */
export function shareCounts(fn: Fn): void {
  for (const loop of (fn.features & Feature.Bmi2) === 0 ? [] : fn.loops) {
    const byCount = new Map<Ins, Ins[]>();
    for (const b of loop.blocks) {
      for (let i = b.loop !== loop || b.isCold ? null : b.first; i !== null; i = i.next) {
        if (!isShift(i) || !i.b.isConst || i.ty > Ty.I64 || (i.op === Op.Shl && i.b.imm <= 3n) || i.a.uses < 2) continue;
        if (isUsedAfter(i.a, i, b) || copiesAhead(i) !== null) byCount.set(i.b, [...(byCount.get(i.b) ?? []), i]);
      }
    }
    for (const all of byCount.values()) {
      for (const i of all.length >= 3 ? all.slice() : []) {
        const first = copiesAhead(i);
        i.x = BY_REGISTER;
        if (first === null) continue;
        unlink(i);
        insertBefore(first, i);
      }
    }
  }
}

/** A number of 32 bits that arrives with something else in the upper half, or that is wanted with its sign there, is not kept twice. */
export function clearAtOnce(fn: Fn): void {
  const narrow = new Map<Ins, Ins>();
  const arrives = (v: Ins): boolean => v.op === Op.Param || v.op === Op.Result || v.op === Op.Call;
  for (const b of fn.isStencil ? [] : fn.blocks) {
    for (let [i, next] = [b.first, b.first]; i !== null; i = next) {
      next = i.next;
      const isLoaded = i.op === Op.Sext && i.a.op === Op.Load && i.a.x === Ty.I32 && !i.a.writes;
      if (!(isLoaded || (i.op === Op.Zext && arrives(i.a))) || i.a.uses < 2 || narrow.has(i.a) || b.frequency * 2 < i.a.block.frequency)
        continue;
      let behind = i.a.next!;
      while (behind.op === Op.Param || behind.op === Op.Result) behind = behind.next!;
      if (behind !== i) {
        unlink(i);
        insertBefore(behind, i);
      }
      narrow.set(i.a, insertBefore(i.next!, fn.make1(Op.Trunc, Ty.I32, i)));
      narrow.get(i.a)!.known = i.a.known;
    }
  }
  if (narrow.size === 0) return;
  const change = (user: Ins): void => mapOperands(user, v => (narrow.has(v) && narrow.get(v)!.a !== user ? narrow.get(v)! : v));
  for (const b of fn.blocks) {
    b.phis.forEach(change);
    for (let i = b.first; i !== null; i = i.next) change(i);
  }
  for (const [v, it] of narrow) {
    [it.uses, v.uses] = [v.uses - 1, 1];
    it.a.uses++;
  }
}

/** Both halves of a product come from one instruction. The lower is `c` of the upper. */
export function pairProducts(fn: Fn): void {
  for (const b of fn.blocks) {
    for (let high = b.first; high !== null; high = high.next) {
      if (high.op !== Op.MulHi && high.op !== Op.UMulHi) continue;
      const isLow = (i: Ins, of: Ins): boolean => i.op === Op.Mul && i.a === of.a && i.b === of.b;
      let [up, down] = [high.prev, high.next];
      for (let steps = 0; steps < 24 && up !== null && !isLow(up, high); steps++) up = up.prev;
      for (let steps = 0; steps < 24 && down !== null && !isLow(down, high); steps++) down = down.next;
      const low = up !== null && isLow(up, high) ? up : down !== null && isLow(down, high) ? down : null;
      if (low === null) continue;
      if (low === up) {
        unlink(high);
        insertBefore(low, high);
      }
      unlink(low);
      low.a.uses--;
      low.b.uses--;
      high.c = low;
    }
  }
}

/** Each of the ways to a result has tested whether it overflows, which yields it for nothing. */
export function bringResults(fn: Fn): void {
  let did = false;
  for (const b of fn.blocks) {
    if (b.pred.length < 2 || b.headsLoop) continue;
    const ends = b.pred.map(it => (it.first === it.last && it.pred.length === 1 && it.succ.length === 1 ? it.pred[0] : it).end);
    const c = ends[0].a;
    const isAlike = (t: Ins): boolean => t.op === Op.Overflows && t.x === c.x && t.a === c.a && t.b === c.b && t.uses === 1;
    if (!ends.every(it => it.op === Op.Branch && isAlike(it.a) && it.a.block === it.block)) continue;
    let result = b.first;
    while (result !== null && !(result.op === c.x && result.a === c.a && result.b === c.b)) result = result.next;
    if (result === null) continue;
    const phi = fn.phi(b, result.ty);
    for (const from of b.pred) phi.args.push(insertBefore(from.end, fn.make2(result.op, result.ty, c.a, c.b)));
    phi.known = result.known;
    result.to = phi;
    did = true;
  }
  if (did) sweep(fn);
}

/** The test for an overflow and the result come from one instruction, which is `c` of the test. */
export function pairOverflows(fn: Fn): void {
  const tests = new Map<Ins, Ins[]>();
  for (const b of fn.blocks) {
    const c = b.end.a;
    if (b.end.op !== Op.Branch || c.op !== Op.Overflows || c.block !== b || c.uses > 1) continue;
    if (!tests.has(c.a)) tests.set(c.a, []);
    tests.get(c.a)!.push(c);
  }
  if (tests.size === 0) return;
  const isAlike = (x: Ins, y: Ins): boolean => x === y || (isNumber(x) && isNumber(y) && x.x === y.x && x.imm === y.imm && x.ty === y.ty);
  const isUsedBehind = (i: Ins): boolean => {
    let found = false;
    for (let k = i.next; k !== null && !found; k = k.next) {
      const user = k;
      eachOperand(user, v => void (found ||= v === i && (user.op !== Op.Zext || isUsedBehind(user))));
    }
    return found;
  };
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null;) {
      const [now, next]: [Ins, Ins | null] = [i, i.next];
      i = next;
      if (now.op < Op.Add || now.op > Op.Mul || !now.isInt) continue;
      const test = tests
        .get(now.a)
        ?.find(c => c.x === now.op && isAlike(c.b, now.b) && c.c === c && c.block.dominates(b) && (c.block !== b || !isUsedBehind(now)));
      if (test === undefined) continue;
      unlink(now);
      now.a.uses--;
      now.b.uses--;
      now.block = test.block;
      test.c = now;
    }
  }
}
