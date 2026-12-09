// An address that goes along with a loop takes the place of its counter. An access with one register is faster on some processors.
import { i64, wrapI64 } from "dough";
import { isSum } from "./address.ts";
import { isInRows } from "./arm64/neon.ts";
import { Block, Cc, eachOperand, fits32, Fl, Fn, Ins, insertBefore, Loop, mapOperands, Op, sizeOf, Ty } from "./ir.ts";
import { knownOf } from "./known.ts";
import { stepOf } from "./loops.ts";
import { sweep } from "./order.ts";
import { Feature } from "./world.ts";

const SMALL: i64 = 0x1000000000n;
const isWithin = (v: Ins, at: Block, low: i64, high: i64): boolean => knownOf(v, at).low >= low && knownOf(v, at).high < high;

/** At most so many bits, and one for the sign */
function widthOf(v: Ins, at: Block, depth: int = 5): int {
  if (v.ty !== Ty.I64 || v.op === Op.Sext || v.op === Op.Zext || isWithin(v, at, -0x100000000n, 0x100000000n)) return 32;
  const widest = (a: Ins, b: Ins): int => Math.max(widthOf(a, at, depth - 1), widthOf(b, at, depth - 1));
  if (depth === 0) return 64;
  if (v.op === Op.Add || v.op === Op.Sub) return widest(v.a, v.b) + 1;
  if (v.op === Op.Shl && v.b.isConst && v.b.imm <= 3n) return widthOf(v.a, at, depth - 1) + 3;
  return v.op === Op.And ? widest(v.a, v.b) : v.op === Op.Select ? widest(v.b, v.c) : 64;
}

/** `(root << shift) + plus`, where the root is the counter or what it is going to be */
class Term {
  constructor(
    readonly walk: Walk,
    readonly isAhead: boolean,
    readonly shift: i64,
    readonly plus: i64,
    readonly isNarrow: boolean = false,
  ) {}
}

class Use {
  constructor(
    readonly user: Ins,
    readonly value: Ins,
    readonly term: Term,
    /** What it needs goes in front of that. */
    readonly at: Ins,
  ) {}

  get other(): Ins {
    return this.user.a === this.value ? this.user.b : this.user.a;
  }
}

const keyOfLimit = (it: Use): string => `${it.other.id} ${it.term.plus}`;

/** The sums in which the counter is multiplied by the same number */
class Pace {
  readonly sums: Use[] = [];
  /** By what stays the same */
  readonly gains = new Map<Ins, int>();
  base: Ins | null = null;
  goesBack = false;
  /** From the sum to what is accessed, or null if an index will not do for all */
  distance: i64 | null | undefined = undefined;
  /** An access can make the step. */
  isCarried = false;

  /** `only`: the one that they all add */
  constructor(
    readonly shift: i64,
    readonly only: Ins | null,
  ) {}

  get gain(): int {
    return this.base === null ? 0 : this.gains.get(this.base)!;
  }

  choose(): void {
    for (const [v, gain] of this.gains) if (this.base === null || gain > this.gain) this.base = v;
  }
}

const REGISTERS = 9;
const MUCH = 6;

class Walk {
  readonly paces: Pace[] = [];
  readonly tests: Use[] = [];
  readonly seldom: Use[] = [];
  readonly otherUses = new Map<Ins, int>();
  /** The counter is needed for something else. */
  remains = false;
  /** There is an access in each turn. */
  isSteady = false;

  constructor(
    readonly loop: Loop,
    readonly phi: Ins,
    /** An access has no room for a distance beside its index, but it can move its base along. */
    readonly isArm64: boolean,
  ) {}

  stays(v: Ins): boolean {
    return v.floats ? v.op === Op.Const || v.op === Op.Global : !this.loop.has(v.block);
  }

  isHot(b: Block): boolean {
    return this.loop.has(b) && !b.isCold;
  }

  paceOf({ term, other }: Use): Pace {
    const only = this.isArm64 ? other : null;
    return this.paces.find(it => it.shift === term.shift && it.only === only) ?? this.paces[this.paces.push(new Pace(term.shift, only)) - 1];
  }

  /** What `i` makes of it, if that is a term again */
  private follow(i: Ins, t: Term): Term | null {
    if (t.isNarrow || !this.isHot(i.block)) return null;
    if (i.op === Op.Trunc) return t.shift === 0n && (i.fl & Fl.Fits) !== 0 ? new Term(this, t.isAhead, 0n, t.plus, true) : null;
    if (i.ty !== Ty.I64 || i.n !== 2 || !i.b.isConst || !fits32(i.b.imm) || !fits32(t.plus)) return null;
    if (isSum(i)) return i === this.phi.args[1] ? new Term(this, true, 0n, 0n) : new Term(this, t.isAhead, t.shift, t.plus + i.b.imm);
    return i.op === Op.Shl && t.shift === 0n && i.b.imm <= i64(this.isArm64 ? 6 : 3) ? new Term(this, t.isAhead, i.b.imm, t.plus << i.b.imm) : null;
  }

  note(user: Ins, value: Ins, t: Term, at: Ins, terms: Map<Ins, Term>): void {
    const [more, use] = [user.op === Op.Phi ? null : this.follow(user, t), new Use(user, value, t, at)];
    if (more !== null) terms.set(user, more);
    else if (!this.isHot(at.block)) this.seldom.push(use);
    else if (user.n !== 2 || !this.stays(use.other)) this.remains = true;
    else if (user.op === Op.Cmp && !(use.other.floats && !use.other.isConst)) this.tests.push(use);
    else if (user.op === Op.Add && !t.isNarrow && !use.other.isConst && (use.other.fl & Fl.Loose) === 0) this.paceOf(use).sums.push(use);
    else this.remains = true;
  }

  /** It cannot get so far that something is shifted out. */
  private get mayShift(): boolean {
    const { phi } = this;
    return isWithin(phi, phi.block, -SMALL, SMALL) || (this.isSteady && widthOf(phi.args[0], phi.block.pred[0]) < 48);
  }

  /** The order of two small numbers is that of the addresses. */
  private mayTest({ user, value, term, other }: Use, shift: i64): boolean {
    const at = user.block;
    const least: i64 = user.x >= Cc.B ? 0n : -SMALL;
    if (term.shift !== 0n) return false;
    if (user.x <= Cc.Ne && shift === 0n && !term.isNarrow) return true;
    if (user.x <= Cc.Ne && this.mayShift && widthOf(other, at) < 48) return true;
    return isWithin(this.phi, this.phi.block, -SMALL, SMALL) && isWithin(value, at, least, SMALL) && isWithin(other, at, least, SMALL);
  }

  /** Whether they do with `more`, if these uses are gone */
  private haveRoom(more: int, gone: Use[], kept: Use[]): boolean {
    const needed = new Set<Ins>([...this.otherUses.keys(), ...kept.map(it => it.other)].filter(v => v.isInt && !v.floats));
    for (const v of new Set<Ins>(gone.map(it => it.other))) if (!v.floats && !needed.has(v)) more--;
    return more <= 0 || needed.size + this.phi.block.phis.filter(phi => phi.isInt).length + more <= (this.isArm64 ? 2 * REGISTERS : REGISTERS);
  }

  private isCheaperWithout(atZero: int): boolean {
    const sum = (price: (it: Pace) => int): int => this.paces.reduce<int>((all, it) => all + price(it), 0);
    const walking = (it: Pace): int => (it.isCarried ? 0 : 1);
    return sum(it => it.gain) > 0 && sum(walking) + atZero <= 1 + sum(it => (it.distance !== null ? 0 : Math.min(walking(it), it.gain)));
  }

  /** The distance is added ahead of the loop. */
  private moveBase(fn: Fn, pace: Pace): void {
    const moved = insertBefore(this.phi.block.pred[0].end, fn.make2(Op.Add, Ty.I64, pace.base!, fn.const(Ty.I64, pace.distance!)));
    for (const { user, term } of pace.sums) {
      const index = term.shift === 0n ? this.phi : insertBefore(user, fn.make2(Op.Shl, Ty.I64, this.phi, fn.const(Ty.I64, term.shift)));
      user.to = insertBefore(user, fn.make2(Op.Add, Ty.I64, moved, index));
      for (const b of this.loop.blocks) for (let i = b.first; i !== null; i = i.next) if (isAccess(i) && i.a === user) i.imm = 0n;
    }
  }

  private mayGo(): boolean {
    const { paces, tests } = this;
    const [shift, sums] = [paces[0].shift, paces.flatMap(it => it.sums.slice())];
    if (this.remains || !tests.every(it => this.mayTest(it, shift))) return false;
    if (shift > 0n && this.seldom.length > 0 && !this.mayShift) return false;
    const gain = paces.reduce<int>((all, it) => all + it.gain, 0);
    // Counting tells by itself whether zero has been reached.
    const atZero = tests.filter(it => it.other.is(0n)).length;
    if (this.isArm64 ? !this.isCheaperWithout(atZero) : gain < 2 * paces.length - 1 + 2 * atZero) return false;
    const more = new Set<string>(tests.map(keyOfLimit)).size + paces.reduce<int>((all, it) => all + it.gains.size, 0) - 1;
    // A limit can be in memory.
    return this.haveRoom(gain >= MUCH && tests.length > 0 ? more - 1 : more, [...sums, ...tests], []);
  }

  apply(fn: Fn): boolean {
    const { phi, paces } = this;
    if (paces.length === 0) return false;
    const collects = this.loop.blocks.some(mayCollect);
    // The collector finds the object by the address for as long as there is something left to access.
    if (collects && (stepOf(phi) < 0n || !isWithin(phi, phi.block, 0n, SMALL) || paces.some(it => it.goesBack))) return false;
    if (this.mayGo() && !(collects && paces.some(it => it.gains.size > 1))) {
      paces.forEach((it, k) => this.walk(fn, it, it.sums, k === 0));
      return true;
    }
    if (this.isArm64) {
      const some = paces.filter(it => it.gain > 0);
      if (!this.haveRoom(some.length, some.flatMap(it => it.sums.slice()), this.tests)) return false;
      for (const it of some) it.distance === null ? this.walk(fn, it, it.sums, false) : this.moveBase(fn, it);
      return some.length > 0;
    }
    const best = paces.reduce<Pace>((a, b) => (b.gain > a.gain ? b : a), paces[0]);
    const gone = best.sums.filter(it => it.other === best.base);
    const kept = [...paces.flatMap(it => it.sums.slice()), ...this.tests].filter(it => !gone.includes(it));
    if (best.gain < 2 || !this.haveRoom(1, gone, kept)) return false;
    this.walk(fn, best, gone, false);
    return true;
  }

  private walk(fn: Fn, pace: Pace, sums: Use[], counts: boolean): void {
    const [phi, base, shift] = [this.phi, pace.base!, pace.shift];
    const [way, next] = [phi.block.pred[0].end, phi.args[1]];
    const make = (at: Ins, op: Op, a: Ins, b: Ins): Ins => insertBefore(at, fn.make2(op, Ty.I64, a, b));
    const plus = (at: Ins, v: Ins, by: i64): Ins => (by === 0n ? v : make(at, Op.Add, v, fn.const(Ty.I64, by)));
    const shifted = (at: Ins, op: Op, v: Ins, by: i64): Ins => (by === 0n ? v : make(at, op, v, fn.const(Ty.I64, by)));
    const addressOf = (v: Ins): Ins =>
      v.isConst ? plus(way, base, wrapI64(v.imm << shift)) : make(way, Op.Add, base, shifted(way, Op.Shl, v, shift));
    const here = fn.phi(phi.block, Ty.I64);
    const ahead = plus(next, here, stepOf(phi) << shift);
    here.args.push(addressOf(phi.args[0]), ahead);
    const made = new Map<string, Ins>();
    const once = (key: string, what: () => Ins): Ins => made.get(key) ?? made.set(key, what()).get(key)!;
    for (const { user, term, other } of sums) {
      const root = term.isAhead ? ahead : here;
      const sum = other === base ? root : make(user, Op.Add, once(`${other.id}`, () => make(way, Op.Sub, other, base)), root);
      if (sum !== root) sum.fl = Fl.Loose;
      user.to = plus(user, sum, term.plus);
    }
    for (const use of counts ? this.tests : []) {
      const { user, value, term, other } = use;
      const wide = (): Ins => (other.ty === Ty.I64 || other.isConst ? other : insertBefore(way, fn.make1(Op.Sext, Ty.I64, other)));
      const limit = once(keyOfLimit(use), () => plus(way, addressOf(wide()), wrapI64(-term.plus << shift)));
      const root = term.isAhead ? ahead : here;
      [user.a, user.b] = user.a === value ? [root, limit] : [limit, root];
      if (user.x >= Cc.B) user.x -= 4;
    }
    for (const { user, value, term, at } of counts ? this.seldom : []) {
      const counted = shifted(at, Op.Sar, make(at, Op.Sub, term.isAhead ? ahead : here, base), shift);
      const whole = plus(at, shifted(at, Op.Shl, counted, term.shift), term.plus);
      const again = term.isNarrow ? insertBefore(at, fn.make1(Op.Trunc, Ty.I32, whole)) : whole;
      if (user.op !== Op.Phi) mapOperands(user, v => (v === value ? again : v));
      else user.args[user.block.pred.indexOf(at.block)] = again;
    }
  }
}

const isAccess = (i: Ins): boolean => i.op === Op.Load || i.op === Op.Store || i.op === Op.Prefetch || isInRows(i);

function mayCollect(b: Block): boolean {
  for (let i = b.first; i !== null; i = i.next) if (i.op === Op.Call || (i.op === Op.Insn && i.writes)) return true;
  return false;
}

function candidates(fn: Fn): Walk[] {
  const all: Walk[] = [];
  for (const loop of fn.loops) {
    const { head } = loop, ways = head.pred;
    if (loop.isIrregular || loop.isShort || loop.inner.length > 0 || head.isCold || ways.length !== 2 || loop.has(ways[0])) continue;
    if (head.frequency < ways[0].frequency * 4) continue;
    for (const phi of head.phis) if (phi.ty === Ty.I64 && stepOf(phi) !== 0n && fits32(stepOf(phi))) all.push(new Walk(loop, phi, (fn.features & Feature.Arm64) !== 0));
  }
  return all;
}

/** What it saves if `access` needs no index */
function gainOf(access: Ins): int {
  return access.op === Op.Store || (access.op === Op.Load && access.ty >= Ty.V128 && access.uses === 1) ? 1 : 0;
}

const suits = (access: Ins, { shift }: Term): boolean => isInRows(access) ? false : shift === 0n || i64(1) << shift === i64(sizeOf(access.x));
const stepsTo = (access: Ins, t: Term): int => (access.imm + t.plus !== 0n || !suits(access, t) ? 1 : 0);

function weigh(walk: Walk): void {
  const [sums, accessed] = [new Map<Ins, Use>(), new Map<Ins, int>()];
  for (const use of walk.paces.flatMap(it => it.sums.slice())) sums.set(use.user, use);
  for (const b of walk.loop.blocks)
    for (let i = b.first; i !== null; i = i.next) if (isAccess(i)) accessed.set(i.a, (accessed.get(i.a) ?? 0) + 1);
  for (const sum of [...sums.keys()]) if (accessed.get(sum) !== sum.uses) walk.remains = sums.delete(sum);
  const tests = new Set<Ins>(walk.tests.map(it => it.user));
  const count = (v: Ins): void => void (walk.stays(v) && walk.otherUses.set(v, (walk.otherUses.get(v) ?? 0) + 1));
  for (const b of walk.loop.blocks) {
    for (const phi of b === walk.loop.head || b.isCold ? [] : b.phis) phi.args.forEach(count);
    for (let i = b.first; i !== null; i = i.next) {
      if (!b.isCold && !sums.has(i) && !tests.has(i)) eachOperand(i, count);
      const use = isAccess(i) ? sums.get(i.a) : undefined;
      if (use === undefined) continue;
      const pace = walk.paceOf(use);
      pace.goesBack ||= i.imm + use.term.plus < 0n;
      const distance = i.imm + use.term.plus;
      pace.distance = suits(i, use.term) && !use.term.isAhead && (pace.distance ?? distance) === distance && pace.distance !== null ? distance : null;
      pace.isCarried ||= b === walk.phi.args[1].block;
      walk.isSteady ||= i.op !== Op.Prefetch && b.dominates(walk.loop.head.pred[1]);
      pace.gains.set(use.other, (pace.gains.get(use.other) ?? 0) + (b.isCold ? 0 : walk.isArm64 ? stepsTo(i, use.term) : gainOf(i)));
    }
  }
  for (const pace of walk.paces.splice(0)) {
    const kept = pace.sums.splice(0).filter(it => sums.has(it.user));
    pace.sums.push(...kept);
    pace.choose();
    if (kept.length > 0) walk.paces.push(pace);
  }
}

/** After `place` */
export function walkAlong(fn: Fn): void {
  const walks = candidates(fn);
  if (walks.length === 0) return;
  const terms = new Map<Ins, Term>();
  for (const walk of walks) terms.set(walk.phi, new Term(walk, false, 0n, 0n));
  const note = (user: Ins, v: Ins, at: Ins): void => {
    const term = terms.get(v);
    if (term !== undefined && user !== term.walk.phi) term.walk.note(user, v, term, at, terms);
  };
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) eachOperand(i, v => note(i!, v, i!));
  for (const b of fn.blocks) for (const phi of b.phis) phi.args.forEach((v, k) => note(phi, v, b.pred[k].end));
  let did = false;
  for (const walk of walks) {
    if (walk.paces.length === 0) continue;
    weigh(walk);
    did = walk.apply(fn) || did;
  }
  if (did) sweep(fn);
}
