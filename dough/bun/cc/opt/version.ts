// A loop gets a faster one ahead of it, for the turns that are sure to come. It makes several at once, and leaves out the tests that are
// sure to pass.
import { ctz64, i64, int, wrapU64 } from "dough";
import { Detours } from "./detours.ts";
import { FN_TWICE, FN_VEX } from "../all.ts";
import { Aliases, findEscapes } from "./alias.ts";
import { branchAt, forgetPromises } from "./flow.ts";
import { Exit, exitAt, exitOf, forkAt, IRREGULAR, strideOf } from "./induction.ts";
import { forgetEdge, goOnly, link } from "./edges.ts";
import { Block, Cc, eachOperand, Fn, Ins, insertBefore, Loop, mapOperands, Op, sizeOf, Ty, unlink } from "./ir.ts";
import { bitsIn, leastOf, mostOf } from "./known.ts";
import { stepOf, Turn, usedOutside, weightOfLoop } from "./loops.ts";
import { jumpAt, RARELY } from "./order.ts";
import { MOST_BLOCKS } from "./survey.ts";
import { Repair, weightOfBlock } from "./thread.ts";
import { expectedTurns, seemsShort, Vectorizer } from "./vectorize.ts";
import type { World } from "./world.ts";

/** From so many turns on a loop is longer than it has seemed. */
const LONGER = 8;

const widens = (v: Ins): boolean => v.op === Op.Zext || v.op === Op.Sext;

export class Version {
  /** Where what has to be known ahead is computed. It has its end. */
  at: Block;
  /** What leads to the loop as it has been. */
  private readonly rest: Block;
  private readonly first = new Map<Ins, Ins>();
  private readonly dispelled = new Set<Ins>();
  private readonly hasRun = new Set<Block>();
  /** From where it is left out if there is one turn, and if there are fewer than `least` */
  private readonly short: Block[] = [];
  private least = 0;
  /** How many turns there are at most, and how many the faster loop makes. */
  private all: Ins;
  turns: Ins;

  constructor(
    readonly fn: Fn,
    readonly loop: Loop,
  ) {
    this.at = loop.head.pred[0];
    this.rest = fn.newBlock();
    this.all = this.turns = fn.const(Ty.I64, 0n);
    for (const phi of loop.head.phis) this.first.set(phi, phi.args[0]);
  }

  add(i: Ins): Ins {
    return insertBefore(this.at.end, i);
  }

  bin(op: Op, a: Ins, b: Ins): Ins {
    return this.add(this.fn.make2(op, a.ty, a, b));
  }

  /** What it is in the first turn. It has to depend on nothing but phis of the head. */
  atFirst(v: Ins): Ins {
    if (!this.loop.has(v.block)) return v;
    if (!this.first.has(v)) {
      const twin = this.fn.cloneForWay(v);
      mapOperands(twin, it => this.atFirst(it));
      this.first.set(v, this.add(twin));
    }
    return this.first.get(v)!;
  }

  /** Or else the loop runs as it has been. */
  require(c: Ins, chance: number): void {
    const [fn, from, next] = [this.fn, this.at, this.fn.newBlock()];
    this.add(c);
    from.end.become(Op.Branch, c, null);
    from.succ = [];
    link(from, next);
    link(from, this.rest);
    from.chance = chance;
    from.isChanceTold = true;
    for (const phi of this.rest.phis) phi.args.push(phi.args[0]);
    next.append(fn.make(Op.Jump, Ty.Void));
    this.at = next;
  }

  /** How often in a row the test passes, given that it does at first. */
  private passes(it: Exit): Ins {
    const [fn, tested, limit, ty] = [this.fn, this.atFirst(it.tested), this.atFirst(it.limit), it.tested.ty];
    const goesUp = it.stride > 0n;
    const toZero = !goesUp && it.cc === Cc.B;
    let distance = toZero ? tested : goesUp ? this.bin(Op.Sub, limit, tested) : this.bin(Op.Sub, tested, limit);
    const isStrict = !toZero && (it.cc === Cc.Lt || it.cc === Cc.B || it.cc === Cc.Gt || it.cc === Cc.A);
    if (isStrict) distance = this.bin(Op.Add, distance, fn.const(ty, -1n));
    distance = this.bin(Op.UDiv, distance, fn.const(ty, goesUp ? it.stride : -it.stride));
    if (ty === Ty.I32) distance = this.add(fn.make1(Op.Zext, Ty.I64, distance));
    return it.cc === Cc.Ne ? distance : this.bin(Op.Add, distance, fn.const(Ty.I64, 1n));
  }

  /** It fails the next time, unless it steps over the limit or wraps around. */
  private requireEnd(it: Exit): void {
    const [fn, limit, ty, cc] = [this.fn, this.atFirst(it.limit), it.tested.ty, it.cc];
    const by = it.stride > 0n ? it.stride : -it.stride;
    if (cc === Cc.Ne) {
      if (by === 1n) return;
      const tested = this.atFirst(it.tested);
      const distance = it.stride > 0n ? this.bin(Op.Sub, limit, tested) : this.bin(Op.Sub, tested, limit);
      return this.require(fn.compare(Cc.Eq, this.bin(Op.UMod, distance, fn.const(ty, by)), fn.const(ty, 0n)), 1 - RARELY);
    }
    const beyond = cc === Cc.Lt || cc === Cc.B || cc === Cc.Gt || cc === Cc.A ? by - 1n : by;
    if (beyond === 0n) return;
    if (it.stride > 0n || cc === Cc.B)
      this.require(fn.compare(cc < Cc.B ? Cc.Le : Cc.Be, limit, fn.const(ty, (cc < Cc.B ? mostOf(ty) : -1n) - beyond)), 1 - RARELY);
    else this.require(fn.compare(cc < Cc.B ? Cc.Ge : Cc.Ae, limit, fn.const(ty, (cc < Cc.B ? leastOf(ty) : 0n) + beyond)), 1 - RARELY);
  }

  /** The last of the exits is that at the end. */
  count(exits: Exit[], atOnce: int, leavesOne: boolean, least: int = 0, orRather: Ins | null = null): void {
    const [fn, head] = [this.fn, this.loop.head];
    const start = head.phis.map(phi => phi.args[0]);
    head.phis.forEach((phi, k) => void (phi.args[0] = fn.phi(this.rest, phi.ty)).args.push(start[k]));
    jumpAt(fn, this.rest, head);
    head.pred.pop();
    head.pred[0] = this.rest;
    const last = exits[exits.length - 1];
    const passFirst = (it: Exit): void => this.require(fn.compare(it.cc, this.atFirst(it.tested), this.atFirst(it.limit)), 1 - RARELY);
    // What a test loads may only be there if those ahead of it pass.
    const isInOrder = exits.some(it => it.doubts.some(v => v.op === Op.Load));
    if (isInOrder) exits.slice(0, -1).forEach(passFirst);
    if (last.cc !== Cc.Ne) this.short.push(this.at);
    if (last.cc !== Cc.Ne) this.require(fn.compare(last.cc, this.atFirst(last.tested), this.atFirst(last.limit)), 0.9);
    if (!leavesOne) this.requireEnd(last);
    this.all = this.turns = this.bin(Op.Add, this.passes(last), fn.const(Ty.I64, leavesOne ? 0n : 1n));
    this.least = Math.max(atOnce, least);
    if (!this.loop.isShort && this.least > 1) this.short.push(this.at);
    if (this.loop.isShort) this.require(fn.compare(Cc.Ae, this.all, fn.const(Ty.I64, i64(Math.max(atOnce, LONGER)))), 0.1);
    else if (atOnce > 1 || leavesOne || least > 1)
      this.require(fn.compare(Cc.Ae, this.all, orRather ?? fn.const(Ty.I64, i64(Math.max(atOnce, least)))), 0.8);
    for (const it of exits.slice(0, -1)) {
      if (!isInOrder && (it.cc !== Cc.Ne || it.stride === 0n)) passFirst(it);
      if (it.stride === 0n) continue;
      const most = this.passes(it);
      this.turns = this.add(fn.make3(Op.Select, Ty.I64, this.add(fn.compare(Cc.B, most, this.turns)), most, this.turns));
    }
    this.turns = this.bin(Op.And, this.turns, fn.const(Ty.I64, i64(-atOnce)));
    if (exits.length > 1 || this.rest.pred.length === 0) this.require(fn.compare(Cc.Ne, this.turns, fn.const(Ty.I64, 0n)), 1 - RARELY);
    // The first input has been there ahead of the first predecessor.
    for (const phi of this.rest.phis) phi.args.pop();
    for (const it of exits) this.dispel(it.doubts);
  }

  /** What these make wider must not wrap around. */
  dispel(doubts: Ins[]): void {
    const fn = this.fn;
    for (const v of doubts.filter(it => widens(it) && !this.dispelled.has(it))) {
      if (this.dispelled.size === 0) this.require(fn.compare(Cc.Be, this.turns, fn.const(Ty.I64, 0xffffffffn)), 0.99);
      this.dispelled.add(v);
      const last = this.bin(Op.Add, this.atFirst(v), this.bin(Op.Mul, this.turns, fn.const(Ty.I64, strideOf(this.loop, v.a, [], true))));
      const above = v.op === Op.Zext ? last : this.bin(Op.Add, last, fn.const(Ty.I64, 0x80000000n));
      this.require(fn.compare(Cc.Be, above, fn.const(Ty.I64, 0xffffffffn)), 0.99);
    }
  }

  /** What the counter is when the faster loop is over. */
  endOf(phi: Ins): Ins {
    const turns = phi.ty === Ty.I64 ? this.turns : this.add(this.fn.make1(Op.Trunc, Ty.I32, this.turns));
    return this.bin(Op.Add, this.first.get(phi)!, this.bin(Op.Mul, turns, this.fn.const(phi.ty, stepOf(phi))));
  }

  /**
   * The faster loop begins at `head`, and ends at `latch`, which has no end, where the counter has become `next`. Returns the block
   * behind it, which has an end.
   */
  close(head: Block, latch: Block, next: Ins, end: Ins): Block {
    const behind = this.fn.newBlock();
    link(this.at, head);
    branchAt(this.fn, latch, latch.append(this.fn.compare(Cc.Ne, next, end)), head, behind, false);
    behind.append(this.fn.make(Op.Jump, Ty.Void));
    return behind;
  }

  /** From `b`, which has an end, on to the loop as it has been. */
  giveUp(b: Block, values: Ins[]): void {
    link(b, this.rest);
    this.hasRun.add(b);
    this.rest.phis.forEach((phi, k) => void phi.args.push(values[k]));
  }

  /** What is too little for the one ahead of it need not be looked at again. Both have to be complete. */
  passBy(before: Version): void {
    const head = this.loop.head;
    const starts = head.phis.map(phi => this.first.get(phi)!);
    for (const b of before.short.slice(0, before.least <= this.least ? 2 : before.short.length - 1)) {
      const at = before.rest.pred.indexOf(b);
      this.rest.phis.slice(0, starts.length).forEach((phi, k) => void phi.args.push(starts[k].args[at]));
      forgetEdge(b, before.rest);
      b.succ[1] = this.rest;
      this.rest.pred.push(b);
    }
  }

  /** One number if the faster loop has run, or else the other. It has to be complete. */
  byWay(behind: int, past: int): Ins {
    const phi = this.fn.phi(this.rest, Ty.I64);
    for (const b of this.rest.pred) phi.args.push(this.fn.const(Ty.I64, i64(this.hasRun.has(b) ? behind : past)));
    return phi;
  }

  /** From `b` on to what is left. `values`: those of the phis of the head. With `exit`, `b` is a predecessor of it already. */
  goOn(b: Block, values: Ins[], exit: Block | null, atOnce: int): void {
    if (exit !== null) {
      b.end.become(Op.Branch, insertBefore(b.end, this.fn.compare(Cc.Eq, this.turns, this.all)), null);
      b.succ.push(exit);
      b.chance = atOnce === 1 ? 1 - RARELY : 1 / atOnce;
      b.isChanceTold = true;
    }
    this.giveUp(b, values);
    if (this.loop.isShort) return;
    const latch = this.loop.head.pred[1];
    latch.chance = latch.succ[0] === this.loop.head ? 1 - 2 / (atOnce + 1) : 2 / (atOnce + 1);
    latch.isChanceTold = true;
  }
}

/** Of the counters. What a test of them passes in a row is not enough for this one to come round. */
export function lastToRepeat(phis: Ins[]): int {
  const bits = phis.map((phi): int => (stepOf(phi) === 0n ? 0 : bitsIn(phi.ty) - ctz64(wrapU64(stepOf(phi)))));
  let best = 0;
  for (let k = 1; k < bits.length; k++) if (bits[k] > bits[best]) best = k;
  return best;
}

/** Fewer do not pay for what is asked ahead. */
const FEW_TURNS = 4;

/** Returns the last block of the faster loop. */
function unroll(fn: Fn, loop: Loop, exits: Exit[], atOnce: int, used: Uint8Array, repair: Repair): Block {
  const [it, exit] = [new Version(fn, loop), exitOf(exits[exits.length - 1])];
  const phis = loop.head.phis;
  it.count(exits, atOnce, false, FEW_TURNS);
  const counter = lastToRepeat(phis);
  const end = it.endOf(phis[counter]);
  const head = fn.newBlock();
  const own = phis.map(phi => fn.phi(head, phi.ty));
  let [values, at] = [own.slice(), head];
  for (let k = 0; k < atOnce; k++) {
    const turn = new Turn(fn, loop, values, used, repair);
    jumpAt(fn, at, turn.head);
    for (const e of exits.slice(0, -1)) goOnly(turn.copyOf(e.block), turn.copyOf(e.inside));
    values = phis.map(phi => turn.of(phi.args[1]));
    if (k < atOnce - 1) forgetEdge(turn.latch, exit);
    at = fn.newBlock();
    turn.latch.succ = [];
    turn.latch.end.op = Op.Jump;
    turn.latch.end.n = 0;
    link(turn.latch, at);
  }
  const behind = it.close(head, at, values[counter], end);
  own.forEach((phi, k) => void phi.args.push(it.atFirst(phis[k]), values[k]));
  exit.pred[exit.pred.indexOf(at.pred[0])] = behind;
  it.goOn(behind, values, exit, atOnce);
  return at;
}

/** If more can be counted, that pays even so. */
const MANY_TESTS = 2;
/** It may well end before the counters have got there. */
const searches = (loop: Loop, exits: Exit[]): boolean =>
  loop.blocks.some(b => !b.isCold && b.succ.some(s => !s.isCold && !loop.has(s)) && !exits.some(it => it.block === b));
const isLong = (loop: Loop, it: Exit): boolean =>
  it.limit.isConst && loop.head.phis.every(phi => stepOf(phi) === 0n || phi.args[0].isConst);

/** How many turns to make at once, or zero. */
function howMany(loop: Loop, exits: Exit[]): int {
  let [branches, hasVectors, aside] = [0, false, 0];
  for (const b of loop.blocks) {
    if (b.isCold) aside += weightOfBlock(b, 9);
    if (b.isCold) continue;
    if (b.succ.filter(s => !s.isCold && loop.has(s)).length > 1) branches++;
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op === Op.Call) return 0;
      hasVectors ||= i.op === Op.Lanes;
    }
  }
  const weight = weightOfLoop(loop) - 2 * exits.length;
  if (searches(loop, exits) && !hasVectors && !isLong(loop, exits[exits.length - 1]))
    return exits.length > MANY_TESTS && weight <= 40 ? 1 : 0;
  if (branches === 0 && weight <= 24 && aside <= 3) return weight <= 10 ? 4 : 2;
  return exits.length > 1 && weight <= 40 * (exits.length - 1) && weight <= Math.max(160, 24 * exits.length) ? 1 : 0;
}

/** The last is that at the end. */
function exitsOf(loop: Loop, isAll: boolean): Gc<Exit[]> {
  const exits: Gc<Exit[]> = [];
  const latch = loop.head.pred[1];
  const last = exitAt(loop, latch);
  if (last === null || last.stride === 0n) return exits;
  for (const b of loop.blocks) {
    const it = b === latch || !b.dominates(latch) ? null : exitAt(loop, b, true);
    if (it !== null && (isAll || exitOf(it).isCold || it.stride !== 0n)) exits.push(it);
  }
  exits.push(last);
  return exits;
}

/** What is the same in all turns and is used behind the loop does not need the last turn. */
function makeAhead(fn: Fn, used: Uint8Array): void {
  for (const loop of fn.loops) {
    if (loop.inner.length > 0 || loop.isIrregular) continue;
    for (let [i, next] = [loop.head.first, loop.head.first]; i !== null; i = next) {
      let isSteady = used[i.id] === 1 && i.isPure && !i.mayTrap;
      eachOperand(i, v => void (isSteady &&= v.floats || !loop.has(v.block)));
      next = i.next;
      if (!isSteady) continue;
      unlink(i);
      insertBefore(loop.head.pred[0].end, i);
    }
  }
}

/** An address that is made on several ways through a turn is made once. */
function shareAddresses(loop: Loop): void {
  const [head, found] = [loop.head, new Map<string, Ins>()];
  const isAtHand = (v: Ins): boolean => v.block === head || !loop.has(v.block);
  const shared = (v: Ins): Ins => {
    if (isAtHand(v) || (v.op !== Op.Add && v.op !== Op.Shl)) return v;
    mapOperands(v, shared);
    const key = `${v.op} ${v.ty} ${v.a.id} ${v.b.id}`;
    if (!isAtHand(v.a) || !isAtHand(v.b)) return v;
    if (!found.has(key)) {
      unlink(v);
      forgetPromises(insertBefore(head.end, v));
      found.set(key, v);
    }
    v.uses--;
    found.get(key)!.uses++;
    return found.get(key)!;
  };
  for (const b of loop.blocks) for (let i = b.first; i !== null; i = i.next) if (i.op === Op.Load || i.op === Op.Store) i.a = shared(i.a);
}

/** Tells the loops whose few turns had better be made side by side than one behind the other. */
export function judgeOfLanes(world: World, fn: Fn): (loop: Loop, turns: int) => boolean {
  findEscapes(world, fn);
  const used: Gc<Uint8Array> = usedOutside(fn);
  makeAhead(fn, used);
  const aliases = new Aliases(world, fn);
  return (loop, turns) => {
    const exits = exitsOf(loop, true);
    if (turns < 4 || exits.length === 0) return false;
    const it = new Vectorizer(fn, loop, exits, aliases, used);
    return it.howMany(128, turns) * 2 >= turns && (turns >= 16 || it.risks.length === 0);
  };
}

const PRICE_OF_ASKING = 10;

/** How long a list is depends on who has made it, so what has been counted only says what to try first. */
function mayGain(fn: Fn, loop: Loop): boolean {
  if (loop.inner.length > 0 || loop.isIrregular || loop.head.isCold) return false;
  return fn.entered > 0 || !seemsShort(loop);
}

/** Needs the shape, and to know how often blocks run. */
export function versionLoops(world: World, fn: Fn): boolean {
  if (fn.loops.length === 0) return false;
  findEscapes(world, fn);
  const used: Gc<Uint8Array> = usedOutside(fn);
  makeAhead(fn, used);
  const [repair, aliases] = [new Repair(fn), new Aliases(world, fn)];
  const answer = (fn.flags & (FN_VEX | FN_TWICE)) === 0 ? world.answer : 0;
  let did = false;
  for (const loop of fn.loops.filter(it => mayGain(fn, it))) {
    const [exits, expected] = [exitsOf(loop, false), expectedTurns(fn, loop)];
    if (exits.length === 0) continue;
    loop.isShort = seemsShort(loop);
    if (loop.blocks.length <= MOST_BLOCKS && !loop.isShort) shareAddresses(loop);
    const detours = new Detours(loop);
    const judge = (answer: u32): Vectorizer => new Vectorizer(fn, loop, exitsOf(loop, true), aliases, used, answer, detours.all.slice());
    const inLanes = (it: Vectorizer, above: int, turns: number, before: Version): int => {
      const atOnce = loop.isShort ? 0 : it.howMany(above, turns);
      if (atOnce > 0) it.build(repair, before);
      return atOnce;
    };
    const leftBy = (atOnce: int): number => (Number.isInteger(expected) ? expected % atOnce : atOnce / 2 + 0.5);
    const [usual, wide] = [judge(0), judge(expected < 16 ? 0 : answer)];
    let atOnce = usual.howMany(128, expected);
    const widely = wide.answer === 0 ? 0 : wide.howMany(128, expected);
    if (widely > 0 && (atOnce === 0 || wide.least + (Number.isInteger(expected) ? PRICE_OF_ASKING : 0) < usual.least * 0.85)) {
      const made = wide.build(repair, null);
      const isWhole = leftBy(widely) < 4;
      atOnce = atOnce === 0 ? 0 : inLanes(judge(0), isWhole ? 128 : widely, isWhole ? expected : leftBy(widely), made);
      if (atOnce === 0 && widely >= 16 && leftBy(widely) >= 8) inLanes(judge(answer), widely, leftBy(widely), made);
      atOnce = widely;
    } else if (atOnce > 0) {
      const made = usual.build(repair, null);
      if (atOnce >= 16 && leftBy(atOnce) >= 8) inLanes(judge(0), atOnce, leftBy(atOnce), made);
    }
    detours.reopen();
    const inTurn = atOnce > 0 ? 0 : howMany(loop, exits);
    if (inTurn > 0) unroll(fn, loop, exits, inTurn, used, repair);
    did ||= atOnce + inTurn > 0;
  }
  if (did) repair.finish();
  return did;
}

const MOST_WITH_FORKS = 600;

/** What a turn does as long as all goes the usual way. */
class Usual {
  /** Those that all such turns make. The last is that at the end. */
  readonly tests: Exit[] = [];
  /** How many ways lead there */
  readonly reached = new Map<Block, int>();
  private readonly isAllCounted: boolean;

  /** `trusts`: that only what is left out changes what the tests are about. */
  constructor(
    readonly loop: Loop,
    trusts: boolean,
  ) {
    const latch = loop.head.pred[1];
    let open = 0;
    this.reached.set(loop.head, 0);
    for (const b of loop.blocks.filter(it => it !== latch)) {
      if (!this.reached.has(b)) continue;
      open -= this.reached.get(b)!;
      trusts &&= !b.calls;
      const it = open > 0 ? null : (exitAt(loop, b, true, trusts) ?? forkAt(loop, b, trusts));
      if (it !== null) this.tests.push(it);
      trusts &&= it !== null || b.succ.every(s => loop.has(s));
      for (const s of it === null ? b.succ.filter(to => loop.has(to)) : [it.inside]) {
        this.reached.set(s, (this.reached.get(s) ?? 0) + 1);
        open++;
      }
    }
    this.isAllCounted = trusts && !latch.calls;
    const last = exitAt(loop, latch, true, this.isAllCounted);
    if (last === null || last.stride === 0n || last.doubts.some(widens)) this.tests.length = 0;
    else this.tests.push(last);
  }

  private comesRound(v: Ins, phi: Ins): boolean {
    const b = v.block;
    if (v === phi || v.op !== Op.Phi || b === this.loop.head || !this.loop.has(b)) return v === phi;
    const isTaken = (p: Block): boolean => this.reached.has(p) && !this.tests.some(it => it.block === p && it.inside !== b);
    return v.args.every((it, n) => !isTaken(b.pred[n]) || this.comesRound(it, phi));
  }

  private stays(v: Ins, aliases: Aliases): boolean {
    if (v.op !== Op.Load) return v.op !== Op.Phi || this.comesRound(v.args[1], v);
    for (const b of this.reached.keys())
      for (let i = b.first; i !== null; i = i.next) if (i.writes && aliases.mayChange(i, v.a, v.imm, sizeOf(v.x), v.y)) return false;
    return true;
  }

  /** An address hangs on a load that only the tests keep in the loop. */
  private freesReads(aliases: Aliases): boolean {
    if (!this.isAllCounted || this.tests.length < 2) return false;
    for (const b of this.reached.keys())
      for (let i = b.first; i !== null; i = i.next) {
        const doubts: Ins[] = [];
        const stride: i64 = i.op === Op.Load || i.op === Op.Store ? strideOf(this.loop, i.a, doubts, true) : 0n;
        if (stride !== 0n && stride !== IRREGULAR && !doubts.every(widens) && doubts.every(v => this.stays(v, aliases))) return true;
      }
    return false;
  }

  isWorthIt(aliases: Aliases): boolean {
    const loop = this.loop;
    const isInTheWay = (b: Block): boolean =>
      b.calls || (this.tests.length <= MANY_TESTS && b.succ.some(s => !s.isCold && !loop.has(s)) && !this.tests.some(it => it.block === b));
    if (!(this.tests.some(it => loop.has(exitOf(it))) || this.freesReads(aliases))) return false;
    if ([...this.reached.keys()].some(b => !b.isCold && isInTheWay(b))) return false;
    return this.tests.every(it => it.doubts.every(v => this.stays(v, aliases)));
  }
}

/** The faster loop goes the usual way where it is sure to. Needs the shape, and to know how often blocks run. */
export function dropForks(world: World, fn: Fn): boolean {
  const all = fn.loops
    .filter(it => mayGain(fn, it) && !seemsShort(it) && it.blocks.length > 1 && weightOfLoop(it) <= MOST_WITH_FORKS)
    .map(it => new Usual(it, true))
    .filter(it => it.tests.length > 1);
  if (all.length === 0) return false;
  findEscapes(world, fn);
  const used: Gc<Uint8Array> = usedOutside(fn);
  const [repair, aliases] = [new Repair(fn), new Aliases(world, fn)];
  let did = false;
  for (const trusting of all) {
    const loop = trusting.loop;
    const usual = [trusting, new Usual(loop, false)].find(it => it.isWorthIt(aliases));
    if (usual === undefined) continue;
    const latch = loop.head.pred[1];
    const [chance, isTold] = [latch.chance, latch.isChanceTold];
    const end = unroll(fn, loop, usual.tests, 1, used, repair);
    [end.chance, end.isChanceTold] = [latch.succ[0] === loop.head ? chance : 1 - chance, isTold];
    [latch.chance, latch.isChanceTold] = [chance, isTold];
    did = true;
  }
  if (did) repair.finish();
  return did;
}
