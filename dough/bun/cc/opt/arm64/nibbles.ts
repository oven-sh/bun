// It takes long to gather one bit from each of sixteen bytes, but not four. That will do where nothing counts but which are set.
import { i64, int, wrapI64 } from "dough";
import { Cc, eachOperand, Fn, Ins, insertBefore, Op, Ty } from "../ir.ts";
import { Shape } from "../lanes.ts";
import * as N from "./neon.ts";
import { codeOf, isAll } from "./neon.ts";

/** The bytes, which have all bits or none */
export function gathered(i: Ins): Ins | null {
  if (i.op !== Op.Bitcast || i.ty !== Ty.I32 || codeOf(i.a) !== N.SUM_OF_PAIRS || codeOf(i.a.a) !== N.zipping(0, 0)) return null;
  const [bits, upper] = [i.a.a.a, i.a.a.b];
  if (codeOf(upper) !== (N.SLIDE | (8 << 11)) || upper.a !== bits || upper.b !== bits || codeOf(bits) !== N.AND) return null;
  return isAll(bits.b, N.ONE_IN_EACH) && N.isMask(bits.a) ? bits.a : null;
}

const isLogic = (i: Ins): boolean => i.op >= Op.And && i.op <= Op.Xor;
const isSmall = (v: Ins): boolean => v.isConst && v.imm >= 0n && v.imm <= 0xffffn;
const isWidth = (i: Ins): boolean => i.op === Op.Zext || i.op === Op.Sext || i.op === Op.Trunc || (i.op === Op.Ext && i.x === Ty.U16);
const isOneLess = (v: Ins): boolean => v.op === Op.Add && v.b.is(-1n);
const stopsAtSixteen = (v: Ins): boolean => v.op === Op.Or && v.b.is(0x10000n);

class Web {
  /** What has such bits, and what has four for each */
  private readonly spread = new Map<Ins, Ins | null>();
  private readonly ends: Ins[] = [];
  private keepsOne = false;

  constructor(
    private readonly fn: Fn,
    private readonly users: Gc<Map<Ins, Ins[]>>,
  ) {}

  has(v: Ins): boolean {
    return this.spread.has(v);
  }

  /** What `i` is made of and has to be of the kind, or null if it is not itself. */
  private partsOf(i: Ins): Ins[] | null {
    if (gathered(i) !== null || isSmall(i)) return [];
    if (i.op === Op.Phi) return i.args.slice();
    if (i.op === Op.Select) return [i.b, i.c];
    if (isWidth(i) || (i.op === Op.Shr && isSmall(i.b) && i.b.imm < 16n) || (i.op === Op.And && i.b.isConst)) return [i.a];
    if (i.op === Op.And && (isOneLess(i.a) || isOneLess(i.b))) return (isOneLess(i.b) ? i.b.a === i.a : i.a.a === i.b) ? [isOneLess(i.b) ? i.a : i.b] : null;
    return isLogic(i) ? [i.a, i.b] : null;
  }

  private isEnd(i: Ins, v: Ins): boolean {
    const all = (test: (user: Ins) => boolean): boolean => this.users.get(i)!.every(test);
    if (i.op === Op.Cmp) return i.x <= Cc.Ne && i.a === v && isSmall(i.b);
    if (isOneLess(i)) return all(it => it.op === Op.And && (it.a === v || it.b === v));
    if (stopsAtSixteen(i)) return all(it => it.op === Op.Ctz || it.op === Op.CtzOrAll);
    return [Op.Branch, Op.Ctz, Op.CtzOrAll, Op.Clz, Op.ClzOrAll, Op.Popcnt].includes(i.op) || (i.op === Op.Select && i.b !== v && i.c !== v);
  }

  /** False if something needs the bits as they are. */
  find(root: Ins): boolean {
    let isGood = true;
    for (const work = [root]; work.length > 0;) {
      const v = work.pop()!;
      if (v.isConst ? isSmall(v) : this.has(v)) continue;
      const parts = this.partsOf(v);
      isGood &&= parts !== null;
      if (parts === null) continue;
      this.spread.set(v, null);
      work.push(...parts);
      for (const user of this.users.get(v) ?? []) {
        this.keepsOne ||= isOneLess(user) || user.op === Op.Popcnt;
        if (!this.isEnd(user, v)) work.push(user);
        else if (!this.ends.includes(user)) this.ends.push(user);
      }
    }
    return isGood;
  }

  private number(bits: i64): Ins {
    let all: i64 = 0n;
    for (let k = 0; k < 16; k++) if (((bits >> i64(k)) & 1n) !== 0n) all |= wrapI64(i64(this.keepsOne ? 8 : 15) << i64(k * 4));
    return this.fn.const(Ty.I64, all);
  }

  private of(v: Ins): Ins {
    if (v.isConst) return this.number(v.imm);
    const [fn, found] = [this.fn, this.spread.get(v) ?? null];
    if (found !== null) return found;
    const put = (it: Ins): Ins => (this.spread.set(v, insertBefore(v, it)), it);
    const bytes = gathered(v);
    if (bytes !== null) {
      const native = (ty: Ty, code: int, a: Ins): Ins => {
        const it = fn.make1(Op.Lanes, ty, a);
        [it.x, it.y] = [code, Shape.Native];
        return put(it);
      };
      const all = put(fn.make1(Op.Bitcast, Ty.I64, native(Ty.F64, N.shifting(16, 16 - 4), bytes)));
      return this.keepsOne ? put(fn.make2(Op.And, Ty.I64, all, this.number(0xffffn))) : all;
    }
    if (v.op === Op.Phi) {
      const phi = fn.phi(v.block, Ty.I64);
      this.spread.set(v, phi);
      phi.args.push(...v.args.map(it => this.of(it)));
      return phi;
    }
    if (isWidth(v)) return this.spread.set(v, this.of(v.a)).get(v)!;
    if (v.op === Op.Select) return put(fn.make3(v.op, Ty.I64, v.a, this.of(v.b), this.of(v.c)));
    if (v.op === Op.Shr) return put(fn.make2(v.op, Ty.I64, this.of(v.a), fn.int(int(v.b.imm) * 4)));
    if (!isOneLess(v.a) && !isOneLess(v.b)) return put(fn.make2(v.op, Ty.I64, this.of(v.a), this.of(v.b)));
    const whole = this.of(isOneLess(v.b) ? v.a : v.b);
    return put(fn.make2(Op.And, Ty.I64, whole, put(fn.make2(Op.Add, Ty.I64, whole, fn.const(Ty.I64, -1n)))));
  }

  apply(): void {
    const fn = this.fn;
    const place = (at: Ins, op: Op, v: Ins, more: int): Ins => {
      const it = insertBefore(at, fn.make2(Op.Shr, Ty.I32, insertBefore(at, fn.make1(op, Ty.I32, v)), fn.int(2)));
      return more === 0 ? it : insertBefore(at, fn.make2(Op.Add, Ty.I32, it, fn.int(more)));
    };
    const isSet = (at: Ins, v: Ins): Ins => insertBefore(at, fn.compare(Cc.Ne, v, fn.const(Ty.I64, 0n)));
    for (const i of this.ends) {
      if (isOneLess(i)) continue;
      const v = this.of(i.a);
      if (i.op === Op.Cmp) [i.a, i.b] = [v, this.of(i.b)];
      else if (i.op === Op.Popcnt) i.a = v;
      else if (i.op === Op.Clz || i.op === Op.ClzOrAll) i.to = place(i, i.op, v, i.a.ty === Ty.I64 ? 48 : 16);
      else if (i.op === Op.Ctz) i.to = place(i, i.op, v, 0);
      else if (i.op === Op.CtzOrAll)
        i.to = insertBefore(i, fn.make3(Op.Select, Ty.I32, isSet(i, v), place(i, i.op, v, 0), fn.int(i.a.ty === Ty.I64 ? 64 : 32)));
      else if (i.op === Op.Or) for (const user of this.users.get(i)!) user.to = place(user, Op.CtzOrAll, v, 0);
      else i.a = isSet(i, v);
    }
  }
}

/** A sweep has to follow. */
export function spreadBits(fn: Fn): void {
  const roots: Ins[] = [];
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) if (i.uses > 0 && gathered(i) !== null) roots.push(i);
  if (roots.length === 0) return;
  const users: Gc<Map<Ins, Ins[]>> = new Map<Ins, Ins[]>();
  const note = (i: Ins): void => eachOperand(i, v => void (v.floats || (users.get(v) ?? users.set(v, []).get(v)!).push(i)));
  for (const b of fn.blocks) {
    b.phis.forEach(note);
    for (let i = b.first; i !== null; i = i.next) note(i);
  }
  const webs: Web[] = [];
  for (const root of roots) {
    if (webs.some(it => it.has(root))) continue;
    const it = new Web(fn, users);
    webs.push(it);
    if (it.find(root)) it.apply();
  }
}
