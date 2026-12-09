// A number that goes round a loop with some bits flipped, only to get them back, goes round as it is.
import { wrapI64 } from "dough";
import { eachIn, isGiven, takes } from "./floats.ts";
import { Cc, eachOperand, Fn, Ins, insertBefore, narrowed, Op, Ty } from "./ir.ts";
import { sweep } from "./order.ts";

/** Phis that hand a word round */
class Web {
  readonly phis: Ins[] = [];
  /** What is saved, in instructions, as often as they run */
  asIntegers: number = 0.0;
  asDoubles: number = 0.0;
  isGiven = false;

  constructor(readonly by: Ins) {}

  flips(v: Ins): boolean {
    return v.op === Op.Xor && v.b === this.by;
  }

  save(integers: number, doubles: number): void {
    this.asIntegers += integers;
    this.asDoubles += doubles;
  }

  /** It comes to the same, or to another constant. */
  isAllOneTo(i: Ins): boolean {
    if (i.op === Op.Cmp) return i.x <= Cc.Ne && i.b.isConst;
    if (i.op === Op.Trunc) return narrowed(i.ty, this.by.imm) === 0n;
    if (i.op === Op.Shl) return i.b.isConst && narrowed(i.ty, wrapI64(this.by.imm << (i.b.imm & 63n))) === 0n;
    return i.op === Op.And && i.b.isConst && (i.b.imm & this.by.imm) === 0n;
  }
}

class Webs {
  readonly of = new Map<Ins, Web>();

  /** With all that it gets from other phis */
  add(first: Ins, web: Web): void {
    for (const work = [first]; work.length > 0;) {
      const phi = work.pop()!;
      const other = this.of.get(phi);
      if (other === web || (other !== undefined && other.by !== web.by)) continue;
      for (const it of other?.phis.splice(0) ?? [phi]) {
        this.of.set(it, web);
        web.phis.push(it);
      }
      if (other === undefined) for (const v of phi.args) if (v.op === Op.Phi) work.push(v);
    }
  }

  weigh(fn: Fn): void {
    const [asWord, joined] = [new Map<Ins, number>(), new Map<Ins, i32>()];
    const want = (v: Ins, often: number): void => void (this.of.has(v) && asWord.set(v, (asWord.get(v) ?? 0) + often));
    for (const b of fn.blocks) {
      for (const phi of b.phis) {
        const web = this.of.get(phi);
        phi.args.forEach((v, k) => {
          const often = Math.min(b.frequency, b.pred[k].frequency);
          if (web !== undefined && this.of.get(v) === web) return;
          want(v, often);
          if (web === undefined || v.isConst) return;
          if (!web.flips(v)) return web.save(-often, -2 * often);
          web.isGiven = true;
          joined.set(v, (joined.get(v) ?? 0) + 1);
          const isGone = joined.get(v) === v.uses;
          web.save(isGone ? v.block.frequency : 0, !isGiven(v.a) ? -often : isGone ? 2 * v.block.frequency : 0);
        });
      }
      for (let i = b.first; i !== null; i = i.next) {
        const web = i.n > 0 ? this.of.get(i.a) : undefined;
        if (takes(i) && i.a.op === Op.Xor && this.of.get(i.a.a)?.flips(i.a) === true) this.of.get(i.a.a)!.save(0, 2 * b.frequency);
        // An address stays in sight.
        if (web !== undefined && (i.op === Op.Load || i.op === Op.Store)) web.save(-Infinity, -Infinity);
        if (web?.flips(i) === true) web.save(b.frequency, 0);
        else if (web?.isAllOneTo(i) === true) web.save(0, -b.frequency);
        else eachOperand(i, v => want(v, b.frequency));
      }
    }
    for (const [v, often] of asWord) this.of.get(v)!.save(-Math.min(often, v.block.frequency), -2 * Math.min(often, v.block.frequency));
  }
}

function turn(fn: Fn, web: Web, ty: Ty, now: Map<Ins, Ins>): void {
  const [by, isDouble] = [web.by, ty === Ty.F64];
  const as = (to: Ty, v: Ins, at: Ins): Ins => (isDouble ? insertBefore(at, fn.make1(Op.Bitcast, to, v)) : v);
  const back = (v: Ins, at: Ins): Ins => {
    if (v.isConst) return isDouble ? fn.float(Op.FConst, ty, 0, v.imm ^ by.imm) : fn.const(ty, v.imm ^ by.imm);
    if (isDouble && web.flips(v) && isGiven(v.a)) return v.a.a;
    return as(ty, web.flips(v) ? v.a : insertBefore(at, fn.make2(Op.Xor, by.ty, v, by)), at);
  };
  for (const phi of web.phis) now.set(phi, fn.phi(phi.block, ty));
  const isIn = new Set<Ins>(web.phis);
  for (const phi of web.phis) {
    const [it, at] = [now.get(phi)!, phi.block.first!];
    phi.args.forEach((v, k) => void it.args.push(isIn.has(v) ? now.get(v)! : back(v, phi.block.pred[k].end)));
    phi.to = insertBefore(at, fn.make2(Op.Xor, by.ty, as(by.ty, it, at), by));
  }
}

export const hasFlips = (fn: Fn): boolean => fn.blocks.some(b => b.phis.some(phi => phi.args.some(v => v.op === Op.Xor && v.b.isConst)));

/** Needs the loops, and how often blocks run. `isLast`: nothing is simplified any more. */
export function carryUnflipped(fn: Fn, isLast: boolean): boolean {
  const webs = new Webs();
  const all: Web[] = [];
  eachIn(fn, i => {
    if (i.op !== Op.Xor || !i.isInt || !i.b.isConst || i.a.op !== Op.Phi || i.block.depth === 0 || webs.of.has(i.a)) return;
    const web: Web = new Web(i.b);
    all.push(web);
    webs.add(i.a, web);
  });
  if (all.length === 0) return false;
  for (const b of fn.blocks)
    for (const phi of b.phis) {
      const inner = webs.of.has(phi) ? undefined : phi.args.find(v => webs.of.has(v) && v.block.depth > b.depth);
      if (inner !== undefined) webs.add(phi, webs.of.get(inner)!);
    }
  webs.weigh(fn);
  const now = new Map<Ins, Ins>();
  for (const web of all.filter(it => it.isGiven && it.phis.length > 0)) {
    if (web.by.ty === Ty.I64 && web.asDoubles > Math.max(web.asIntegers, 0)) turn(fn, web, Ty.F64, now);
    else if (web.asIntegers > 0 && !isLast) turn(fn, web, web.by.ty, now);
  }
  if (now.size === 0) return false;
  const comesBack = (v: Ins): boolean => v.op === Op.Xor && now.has(v.a) && webs.of.get(v.a)!.flips(v);
  eachIn(fn, i => {
    if (comesBack(i)) i.to = i.a.to.a;
    if (takes(i) && comesBack(i.a) && now.get(i.a.a)!.ty === i.ty) i.to = now.get(i.a.a)!;
  });
  sweep(fn);
  return true;
}
