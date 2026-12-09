// The carry that a comparison asks for is there when the sum has just been made.
import { Cc, eachOperand, fits32, Fn, Ins, insertBefore, Op, unlink } from "./ir.ts";

/** In `y` of a test for an overflow: it is without sign, the opposite is asked, the answer is wanted in a register. */
export const enum Carry {
  Set = 1,
  Clear,
  AsNumber = 4,
}

const MOST_STEPS = 32;

/** The comparison that it is the result of leaves it in the carry. */
export function carryIn(v: Ins): Ins | null {
  const c = v.op === Op.Zext && v.uses === 1 ? v.a : v;
  if (c.uses !== 1) return null;
  if (c.op === Op.Overflows) return c.y === Carry.Set ? c : null;
  return c.op === Op.Cmp && c.a.isInt && (c.b.isConst ? c.x === Cc.B && fits32(c.b.imm) : c.x === Cc.B || c.x === Cc.A) ? c : null;
}

export function uses(user: Ins, v: Ins): boolean {
  let found = false;
  eachOperand(user, it => void (found ||= it === v));
  return found;
}

function behind(from: Ins, isIt: (i: Ins) => boolean, most: int = MOST_STEPS): Ins | null {
  let i = from.next;
  for (let left = most; i !== null && left > 0; i = i.next, left--) if (isIt(i)) return i;
  return null;
}

function move(i: Ins, ahead: Ins): void {
  unlink(i);
  insertBefore(ahead, i);
}

/** The sum or difference that is made ahead of the question whether `less` is below `more`. */
function madeFor(c: Ins, less: Ins, more: Ins): Ins | null {
  if (less.op === Op.Add && (less.a === more || less.b === more))
    return less.block === c.block && (!less.b.isConst || fits32(less.b.imm)) && behind(less, i => i === c) !== null ? less : null;
  const isIt = (i: Ins): boolean => i.op === Op.Sub && i.a === less && i.b === more;
  let up = c.prev;
  for (let left = MOST_STEPS; up !== null && left > 0; up = up.prev, left--) if (isIt(up)) return up;
  return behind(c, isIt);
}

/** What looks at the flags themselves, or else the comparison, which makes a number of them. */
function readerOf(c: Ins, user: Ins): Ins {
  if (user.op === Op.Branch || (user.op === Op.Select && user.a === c)) return user;
  const sum = user.op === Op.Zext ? behind(user, i => uses(i, user)) : user;
  if (sum === null) return c;
  return (sum.op === Op.Add ? (carryIn(sum.b) ?? carryIn(sum.a)) : sum.op === Op.Sub ? carryIn(sum.b) : null) === c ? sum : c;
}

class Pairing {
  /** What has been paired stays as it is. */
  private readonly settled = new Set<Ins>();
  /** By sum: from where on it is there. */
  private readonly madeBy = new Map<Ins, Ins>();

  /** With what it needs, unless that `waits` or has been written in between. */
  private raise(i: Ins, ahead: Ins, waits: (i: Ins) => boolean, depth: int): boolean {
    const place = this.madeBy.get(i) ?? i;
    let writes = ahead.writes;
    if (waits(i) || place === ahead) return false;
    if (i.block !== ahead.block || behind(ahead, k => ((writes ||= k.writes), k === place), 4 * MOST_STEPS) === null) return true;
    if (depth === 0 || this.settled.has(i) || i.mayTrap || !(i.isPure || (i.op === Op.Load && !writes))) return false;
    let can = true;
    eachOperand(i, v => void (can &&= this.raise(v, ahead, waits, depth - 1)));
    if (can) move(i, ahead);
    return can;
  }

  /** Nothing ahead of it needs the sum, but for what it does itself. */
  private comeFirst(reader: Ins, user: Ins, c: Ins, sum: Ins): boolean {
    const isPart = (i: Ins): boolean => i.op === reader.op && i.op <= Op.Sub && i.uses === 1 && i.block === c.block && uses(reader, i);
    const waits = (i: Ins): boolean => uses(i, sum) && i !== c && i !== reader && (!isPart(i) || this.settled.has(i));
    const first = behind(sum, i => i === reader || waits(i), 4 * MOST_STEPS);
    if (first === null || (first !== reader && !this.raise(reader, first, waits, 4))) return false;
    if (user !== reader) move(user, reader);
    move(c, user);
    for (const part of [reader.a, reader.b].filter(v => isPart(v) && !this.settled.has(v))) {
      move(part, reader);
      this.settled.add(part);
    }
    return true;
  }

  pair(c: Ins): void {
    const swaps = c.x === Cc.A || c.x === Cc.Be;
    const how = c.x === Cc.B || c.x === Cc.A ? Carry.Set : Carry.Clear;
    const user = behind(c, i => uses(i, c));
    if (user === null || (user.op === Op.Select && (!user.isInt || user.b.op === Op.Trunc))) return;
    const [sum, reader] = [madeFor(c, swaps ? c.b : c.a, swaps ? c.a : c.b), readerOf(c, user)];
    if (sum === null || sum === reader || this.settled.has(sum) || this.settled.has(reader)) return;
    if (behind(sum, i => i === c) === null) move(sum, c);
    if (reader === c) move(c, sum);
    else if (!this.comeFirst(reader, user, c, sum)) return;
    this.settled.add(sum).add(c).add(reader);
    this.madeBy.set(sum, reader);
    c.a.uses--;
    c.b.uses--;
    unlink(sum);
    sum.next = null;
    [c.op, c.x, c.y] = [Op.Overflows, sum.op, reader === c ? how | Carry.AsNumber : how];
    [c.a, c.b, c.c] = [sum.a, sum.b, sum];
  }
}

/** As for an overflow with sign, the result is `c` of the test. */
export function pairCarries(fn: Fn): void {
  const pairing = new Pairing();
  for (const b of fn.blocks) {
    const all: Ins[] = [];
    for (let i = b.first; i !== null; i = i.next)
      if (i.op === Op.Cmp && i.x >= Cc.B && i.x <= Cc.A && i.uses === 1 && i.a.isInt) all.push(i);
    for (const c of all) pairing.pair(c);
  }
}

/** Whether there is one less than nothing, after one has been taken away */
function askAhead(c: Ins): void {
  const less = c.a;
  for (let i = less.next!; i !== c; i = i.next!) if (uses(i, less)) return;
  unlink(less);
  less.uses--;
  c.b.uses--;
  [less.block, less.next] = [c.block, null];
  [c.op, c.y, c.x] = [Op.Overflows, c.x === Cc.Ne ? Carry.Set : Carry.Clear, Op.Add];
  [c.a, c.b, c.c] = [less.a, less.b, less];
}

/** To take one away tells whether there has been nothing. */
export function countDown(fn: Fn): void {
  for (const b of fn.blocks) {
    const c = b.end.op === Op.Branch ? b.end.a : b.end;
    if (c.op !== Op.Cmp || c.x > Cc.Ne || c.uses > 1 || c.block !== b || c.next !== b.end) continue;
    if (c.b.is(-1n) && c.a.op === Op.Add && c.a.b.is(-1n) && c.a.block === b) askAhead(c);
    if (c.op !== Op.Cmp || !c.b.is(0n) || !c.a.isInt || c.a.uses !== 2) continue;
    const some = b.succ[c.x === Cc.Ne ? 0 : 1];
    if (some.isCold || some.pred.length > 1 || some.loop !== b.loop) continue;
    let less = some.first;
    for (let left = MOST_STEPS; less !== null && !(less.op === Op.Add && less.a === c.a && less.b.is(-1n));)
      less = --left > 0 ? less.next : null;
    if (less === null || less.uses > 1 || behind(less, i => i.op === Op.Store && i.b === less) === null) continue;
    unlink(less);
    c.a.uses--;
    c.b.uses--;
    [less.block, less.next] = [b, null];
    [c.op, c.y, c.x] = [Op.Overflows, c.x === Cc.Ne ? Carry.Set : Carry.Clear, Op.Add];
    [c.b, c.c] = [less.b, less];
  }
}
