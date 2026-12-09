// What comes from the registers for vectors, or goes there, is computed there, since the way between the two takes long.
import { i64, int, wrapI64 } from "dough";
import { FN_VEX } from "../all.ts";
import { isSum } from "./address.ts";
import { uses } from "./carries.ts";
import { splitEdge } from "./edges.ts";
import { Hole } from "./holes.ts";
import { Block, Cc, Fl, Fn, Ins, insertBefore, Op, Ty, unlink } from "./ir.ts";
import { Ahead, P, P38, P3A, Shape } from "./lanes.ts";
import { Code } from "./machine.ts";
import { order, sweep } from "./order.ts";

const LOW_HALF: i64 = 0xffffffffn;
const BELOW_TOP: i64 = 0xffffffffffffn;
const isBits = (v: Ins): boolean => v.op === Op.Bitcast && v.ty === Ty.I64 && v.a.ty === Ty.F64;

/** The integer that `c` finds to be the same as the number from which it has been cut. */
function wholeIn(c: Ins): Ins | null {
  if (c.op !== Op.Cmp || c.x !== Cc.Eq || !isBits(c.a) || !isBits(c.b)) return null;
  const [back, number] = c.a.a.op === Op.I2F ? [c.a.a, c.b.a] : [c.b.a, c.a.a];
  if (back.op !== Op.I2F || back.a.ty !== Ty.I32) return null;
  const cut = back.a.op === Op.Trunc ? back.a.a : back.a;
  return cut.op === Op.F2I && cut.x === 0 && cut.a === number ? back.a : null;
}

/** From which value on `c` holds, if only the highest 16 bits tell and it is in the upper half. Else zero. */
function leastOf(c: Ins): i64 {
  if (c.op !== Op.Cmp || (c.x !== Cc.A && c.x !== Cc.Ae) || c.a.ty !== Ty.I64 || !c.b.isConst) return 0n;
  const least = c.x === Cc.A ? wrapI64(c.b.imm + 1n) : c.b.imm;
  return least < 0n && (least & BELOW_TOP) === 0n ? least : 0n;
}

class Mover extends Ahead {
  private readonly made = new Map<Ins, Ins>();
  /** It only counts if it fits. */
  private whole: Ins | null = null;
  private readonly loaded = new Map<Ins, Ins>();
  private readonly asked = new Map<Ins, int>();
  isBeyond = false;

  constructor(
    fn: Fn,
    ahead: Ins,
    private readonly loads: boolean,
  ) {
    super(fn, ahead);
  }

  /** What else uses them gets the bits from there, for nothing is loaded twice. */
  giveUpLoads(): void {
    for (const [old, now] of this.loaded) {
      old.become(Op.Bitcast, now, null);
      old.x = old.y = old.fl = 0;
      old.imm = 0n;
    }
  }

  get leavesLoads(): boolean {
    return [...this.loaded.keys()].some(it => this.asked.get(it) !== it.uses);
  }

  /** In the lowest 64 bits, or 32. */
  within(v: Ins): Ins {
    this.asked.set(v, (this.asked.get(v) ?? 0) + 1);
    let it = this.made.get(v);
    if (it === undefined) this.made.set(v, (it = this.anew(v)));
    return it;
  }

  private anew(v: Ins): Ins {
    if (v.isConst) return this.same(64, v.imm);
    if (v === this.whole) return this.one(P | 0xe6, this.as(Ty.V128, (v.op === Op.Trunc ? v.a : v).a));
    if (v.op === Op.Trunc) return this.within(v.a);
    if (isBits(v) && v.a.op === Op.I2F && v.a.a.ty === Ty.I32 && v.a.uses === 1)
      return this.one(Code.Sse | Code.X0f | Code.Pf3 | 0xe6, this.within(v.a.a), Shape.InRegister);
    if (isBits(v)) return this.as(Ty.V128, v.a);
    if (v.op === Op.Load && v.x === Ty.I64 && this.loads && !v.writes && (v.fl & Fl.Once) === 0) {
      const now = insertBefore(v, this.fn.load(Ty.F64, v.a, v.imm, v.y));
      now.fl = v.fl;
      this.loaded.set(v, now);
      return this.as(Ty.V128, now);
    }
    if (isSum(v) && v.a.op === Op.Zext && v.b.isConst && (v.b.imm & LOW_HALF) === 0n)
      return this.two(P3A | 0x0c, this.within(v.a.a), this.within(v.b), Shape.Imm8, 2);
    if (isSum(v) && v.ty === Ty.I64 && v.b.isConst) return this.integers(Op.Add, 64, this.within(v.a), this.within(v.b));
    if (v.op === Op.Select && v.ty === Ty.I64 && v.a.uses === 1) return this.choice(v);
    this.isBeyond ||= v.ty !== Ty.I64;
    return this.as(Ty.V128, this.as(Ty.F64, v));
  }

  private choice(v: Ins): Ins {
    const [c, no] = [v.a, this.within(v.c)];
    this.whole = wholeIn(c);
    this.isBeyond ||= this.whole === null ? leastOf(c) === 0n : this.whole.uses !== 2;
    const mask =
      this.whole !== null
        ? this.compare(Cc.Eq, 64, this.within(c.a), this.within(c.b))
        : this.two(P | 0xd9, this.within(c.a), this.same(64, leastOf(c) & 0x7fffffffffffffffn));
    const it = this.put(this.fn.make3(Op.Lanes, Ty.V128, no, this.within(v.b), mask));
    it.x = P38 | 0x15;
    this.whole = null;
    return it;
  }
}

/** `root` stores it, or takes it for a floating point number, or is it. */
function move(fn: Fn, root: Ins, v: Ins, loads: boolean): void {
  const mover = new Mover(fn, root, loads);
  const number = mover.as(Ty.F64, mover.within(v));
  if (mover.isBeyond) return;
  if (mover.leavesLoads && !fn.isStencil) return move(fn, root, v, false);
  mover.giveUpLoads();
  if (root.op === Op.Store) [root.b, root.x] = [number, Ty.F64];
  else root.become(Op.Bitcast, number, null);
}

/** What it is the sum of, each with how far it is shifted. Returns the part that is known. */
function addUp(v: Ins, shift: int, terms: number[]): i64 {
  if (v.isConst) return wrapI64(v.imm << i64(shift));
  if (v.op === Op.Add && v.ty === Ty.I64) return wrapI64(addUp(v.a, shift, terms) + addUp(v.b, shift, terms));
  if (v.op === Op.Shl && v.ty === Ty.I64 && v.b.isConst && shift === 0 && v.b.imm <= 3n) return addUp(v.a, int(v.b.imm), terms);
  const isUnit = v.op === Op.Hole && v.ty === Ty.I64 && v.x < Hole.Listed && (v.x & Hole.Which) < Hole.Place && v.imm === 0n && v.y === 0;
  terms.push(isUnit ? -1 - (v.x + shift * Hole.Shifted) : v.id * 4 + shift);
  return 0n;
}

/** How far `q` writes beyond `p`, or 0 */
function distance(p: Ins, q: Ins): i64 {
  const [from, to] = [[] as number[], [] as number[]];
  const it = wrapI64(q.imm + addUp(q.a, 0, to) - p.imm - addUp(p.a, 0, from));
  return from.length === to.length && from.every(n => to.includes(n)) && to.every(n => from.includes(n)) && new Set(from).size === from.length ? it : 0n;
}

const isMoved = (v: Ins): boolean => isSum(v) && v.ty === Ty.I64 && isBits(v.a) && v.b.isConst;

/** The integer in the lower half if it is the same as the number, else the bits of that and some more */
function isEither(v: Ins): boolean {
  const whole = v.op === Op.Select ? wholeIn(v.a) : null;
  if (whole === null || !isMoved(v.c) || !isSum(v.b) || v.b.a.op !== Op.Zext || v.b.a.a !== whole || !v.b.b.isConst) return false;
  return (v.b.b.imm & LOW_HALF) === 0n && (whole.op === Op.Trunc ? whole.a : whole).a === v.c.a.a;
}

/** `last` is one of them, and nothing touches memory between the two. */
function storeBoth(fn: Fn, lower: Ins, upper: Ins, last: Ins): boolean {
  const [p, q] = [lower.b, upper.b], chooses = isEither(p) && isEither(q) && p.b.b.imm === q.b.b.imm, [x, y] = chooses ? [p.c, q.c] : [p, q];
  if (!(chooses || (isMoved(p) && isMoved(q))) || x.b.imm !== y.b.imm) return false;
  const m = new Ahead(fn, last);
  const both = m.two(P | 0x14, m.as(Ty.V128, x.a.a), m.as(Ty.V128, y.a.a));
  let all = m.integers(Op.Add, 64, both, m.same(64, x.b.imm));
  if (chooses) {
    const whole = m.one(P | 0xe6, both), back = m.one(Code.Sse | Code.X0f | Code.Pf3 | 0xe6, whole, Shape.InRegister);
    all = m.put(fn.make3(Op.Lanes, Ty.V128, all, m.two(P | 0x62, whole, m.same(32, (p.b.b.imm >> 32n) & LOW_HALF)), m.compare(Cc.Eq, 64, back, both)));
    all.x = P38 | 0x15;
  }
  unlink(last === lower ? upper : lower);
  [last.a, last.imm, last.b, last.x, last.y] = [lower.a, lower.imm, all, Ty.V128, lower.y === upper.y ? lower.y : 0];
  return true;
}

function storeInPairs(fn: Fn, b: Block): boolean {
  let [did, before] = [false, null as Ins | null];
  for (let i = b.first; i !== null; i = i.next) {
    const isPlain = i.op === Op.Store && i.x === Ty.I64 && (i.fl & ~(Fl.Missed | Fl.GivenUp)) === Fl.Writes;
    const apart: i64 = isPlain && before !== null ? distance(before, i) : i64(0);
    const isDone = (apart === 8n && storeBoth(fn, before!, i, i)) || (apart === -8n && storeBoth(fn, i, before!, i));
    did ||= isDone;
    if (isPlain && !isDone) before = i;
    else if ((i.fl & (Fl.Reads | Fl.Writes | Fl.Stays | Fl.Volatile)) !== 0 || i.op === Op.Call) before = null;
  }
  return did;
}

function isUsedIn(fn: Fn, v: Ins, isFine: (user: Ins, at: Block) => boolean): boolean {
  for (const b of fn.blocks) {
    for (const phi of b.phis) if (phi.args.some((it, k) => it === v && !isFine(phi, b.pred[k]))) return false;
    for (let i = b.first; i !== null; i = i.next) if (uses(i, v) && !isFine(i, b)) return false;
  }
  return true;
}

/** What is not below such a limit is no number. So the comparison is only needed if the bits are none. */
function testAsNumber(fn: Fn, b: Block): boolean {
  const c = b.end.op === Op.Branch ? b.end.a : b.end;
  if (c.op !== Op.Cmp || c.x < Cc.B || c.x > Cc.A || c.uses > 1 || c.block !== b || c.a.ty !== Ty.I64 || !c.b.isConst) return false;
  const [sum, load, limit] = [c.a, c.a.a, c.x === Cc.A || c.x === Cc.Be ? wrapI64(c.b.imm + 1n) : c.b.imm];
  const [yes, no] = c.x === Cc.B || c.x === Cc.Be ? [b.succ[0], b.succ[1]] : [b.succ[1], b.succ[0]];
  if (limit >= 0n || limit <= -0x10000000000000n || !no.isCold || yes.isCold || yes.pred.length > 1 || no.pred.length > 1) return false;
  if (sum.op !== Op.Add || !sum.b.isConst || sum.block !== b || load.op !== Op.Load || load.x !== Ty.I64) return false;
  if (load.writes || (load.fl & Fl.Once) !== 0) return false;
  const casts: Ins[] = [];
  const isCast = (i: Ins): boolean => i.op === Op.Bitcast && i.ty === Ty.F64 && yes.dominates(i.block) && casts.push(i) > 0;
  if (!isUsedIn(fn, sum, (i, at) => i === c || no.dominates(at) || isCast(i)) || casts.length === 0) return false;
  if (!isUsedIn(fn, load, (i, at) => i === sum || no.dominates(at))) return false;
  const mover = new Mover(fn, b.end, true);
  const number = mover.as(Ty.F64, mover.within(sum));
  for (const i of casts) i.a = number;
  load.become(Op.Sub, sum, sum.b);
  sum.become(Op.Bitcast, number, null);
  load.x = load.y = load.fl = sum.fl = 0;
  load.imm = 0n;
  const exact = splitEdge(fn, b, no);
  const branch = exact.end;
  [branch.op, branch.n, branch.a] = [Op.Branch, 1, c];
  for (const i of [sum, load, c]) {
    unlink(i);
    insertBefore(branch, i);
  }
  exact.succ = b.succ[0] === yes ? [yes, no] : [no, yes];
  [exact.chance, exact.frequency] = [b.chance, no.frequency];
  yes.pred.push(exact);
  for (const phi of yes.phis) phi.args.push(phi.args[0]);
  b.end.a = mover.put(fn.compare(b.succ[0] === yes ? Cc.Ord : Cc.Unord, number, number));
  order(fn);
  return true;
}

/** `readsWords`: what is stored is going to be read as an integer, which takes no time if it has been stored as one. */
export function stayWithVectors(fn: Fn, readsWords: boolean): void {
  if ((fn.flags & FN_VEX) === 0) return;
  let [did, calls] = [false, false];
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) calls ||= i.op === Op.Call;
  for (const b of fn.blocks.slice()) {
    if (!readsWords && (fn.isStencil || !b.isCold) && storeInPairs(fn, b)) sweep(fn), (did = true);
    for (let i = b.isCold && !fn.isStencil ? null : b.first; i !== null; i = i.next) {
      const stores = i.op === Op.Store && i.x === Ty.I64 && (i.fl & (Fl.Once | Fl.Volatile)) === 0 && !readsWords;
      const v = stores ? i.b : i.op === Op.Bitcast && i.ty === Ty.F64 ? i.a : i;
      const suits = v.op === Op.Select || (stores && isSum(v) && isBits(v.a) && v.b.isConst);
      if (!suits || v.ty !== Ty.I64 || v === i || v.uses > 1 || v.block !== b) continue;
      move(fn, i, v, true);
      did = true;
    }
    for (let i = b.isCold && !fn.isStencil ? null : b.first; i !== null; i = i.next) {
      if (i.op !== Op.Select || i.ty !== Ty.I64 || i.a.uses > 1 || wholeIn(i.a) === null) continue;
      move(fn, i, i, false);
      did = true;
    }
    if (fn.isStencil && !calls && !readsWords && !b.isCold && testAsNumber(fn, b)) did = true;
  }
  if (did) sweep(fn);
}
