// Constants, addresses, and instructions of one word.
import { i64, int, wrapI64, wrapU64 } from "dough";
import { A64_LOADS, FMOV_FROM_GPR } from "../../all.ts";
import { Addressing, isSum } from "../address.ts";
import { Place } from "../build.ts";
import { isNumber } from "../holes.ts";
import { Block, fits32, Fl, Fn, Ins, insertBefore, Op, sizeOf, Ty } from "../ir.ts";
import { knownOf } from "../known.ts";
import { Base, Form, M } from "../machine.ts";
import { commonDominator } from "../order.ts";
import type { World } from "../world.ts";
import { settingTo } from "./neon.ts";
import { Access, double, eightBits, Extend, logOf, reaches, stepsTo, wide, X } from "./words.ts";

/** In `x` of a product: the upper half of its register has the rest. */
export const IS_LONG = 1;

/** It takes more than two instructions to add it. */
const isHuge = (v: Ins): boolean => v.imm <= -0x1000000n || v.imm >= 0x1000000n;

export const acquires = (i: Ins): boolean => i.op === Op.Load && (i.fl & (Fl.Volatile | Fl.Writes)) === (Fl.Volatile | Fl.Writes);
export const releases = (i: Ins): boolean =>
  i.op === Op.Store && ((i.fl & Fl.Once) !== 0 || (i.fl & (Fl.Volatile | Fl.Reads)) === (Fl.Volatile | Fl.Reads));

/** What only serves to reach the same far page is made to point there. */
export function pointToPages(fn: Fn): void {
  const [count, page] = [new Int32Array(fn.values), new Int32Array(fn.values)];
  const users: Ins[] = [];
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      const isAccess = i.op === Op.Load || (i.op === Op.Store && i.b !== i.a);
      const far: i64 = isAccess ? i.imm >> 12n : i.op === Op.Add && i.ty === Ty.I64 && i.b.isConst ? i.b.imm >> 12n : 0n;
      if (far < 1n || far > 4095n || i.a.op !== Op.Add || (i.a.fl & Fl.Loose) !== 0) continue;
      if (count[i.a.id]++ > 0 && page[i.a.id] !== int(far)) count[i.a.id] = -i.a.uses;
      page[i.a.id] = int(far);
      users.push(i);
    }
  }
  const made = new Map<Ins, Ins>();
  for (const i of users.filter(it => it.a.uses > 1 && count[it.a.id] === it.a.uses)) {
    const by = i64(page[i.a.id]) << 12n;
    if (!made.has(i.a)) made.set(i.a, insertBefore(i.a.next!, fn.make2(Op.Add, Ty.I64, i.a, fn.const(Ty.I64, by))));
    i.a.uses--;
    i.a = made.get(i.a)!;
    i.a.uses++;
    if (i.op !== Op.Add) i.imm -= by;
    else {
      i.b.uses--;
      i.b = fn.const(Ty.I64, i.b.imm - by);
      i.b.uses++;
    }
  }
}

/** An access has no room for a distance beside its index. If several have the same base and distance, they begin there. */
export function pointToElements(fn: Fn): void {
  const groups = new Map<string, Ins[]>();
  const baseOf = (sum: Ins): Ins => (knownOf(sum.b, sum.block).low >= 0n ? sum.a : sum.b);
  for (const b of fn.blocks) {
    for (let i = b.isCold ? null : b.first; i !== null; i = i.next) {
      const sum = i.a;
      if ((i.op !== Op.Load && i.op !== Op.Store) || i.imm <= 0n || i.imm > 255n || acquires(i) || releases(i)) continue;
      if (sum.op !== Op.Add || sum.uses > 1 || sum.a.floats || sum.b.floats || ((sum.fl | baseOf(sum).fl) & Fl.Loose) !== 0) continue;
      const index = baseOf(sum) === sum.a ? sum.b : sum.a;
      const isScaled = index.op === Op.Shl && index.b.isConst;
      if (knownOf(index, b).low < 0n || (isScaled && i64(1) << (index.b.imm & 7n) !== i64(sizeOf(i.x)))) continue;
      const key = `${baseOf(sum).id} ${i.imm}`;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(i);
    }
  }
  for (const all of groups.values()) {
    const [base, above] = [baseOf(all[0].a), all.reduce<Block>((b, i) => commonDominator(b, i.block), all[0].block)];
    if (all.length < 2 || all.reduce<number>((sum, i) => sum + i.block.frequency, 0) < above.frequency * 1.5) continue;
    let at = base.op === Op.Phi ? base.block.first! : base.next!;
    while (at.op === Op.Param || at.op === Op.Result) at = at.next!;
    const start = insertBefore(at, fn.make2(Op.Add, Ty.I64, base, fn.const(Ty.I64, all[0].imm)));
    for (const i of all) {
      if (i.a.a === base) i.a.a = start;
      else i.a.b = start;
      base.uses--;
      start.uses++;
      i.imm = 0n;
    }
  }
}

export class Words extends Addressing {
  /** By value: how many of its uses are as an address to which nothing is added. */
  private readonly asItIs: Int32Array;
  extend = Extend.None;

  constructor(world: World, fn: Fn) {
    super(world, fn);
    this.asItIs = new Int32Array(fn.values);
    for (const b of fn.blocks)
      for (let i = b.first; i !== null; i = i.next)
        if ((i.op === Op.Load || (i.op === Op.Store && i.b !== i.a)) && i.imm === 0n && !acquires(i) && !releases(i)) this.asItIs[i.a.id]++;
  }

  sameAs(v: Ins): Ins {
    return super.sameAs(v.op === Op.Add && v.b.is(0n) ? v.a : v);
  }

  clears(v: Ins): boolean {
    return !(v.op === Op.Mul && v.x === IS_LONG) && super.clears(v);
  }

  isCheap(recipe: M): boolean {
    return recipe.base <= Base.Incoming && recipe.form !== Form.Rm && !(this.m.isStencil && recipe.form === Form.Const);
  }

  isAligned(symbol: i32, disp: i64, size: int): boolean {
    return (disp & i64(size - 1)) === 0n && (symbol === 0 || this.world.link.syms[symbol].align >= size || size === 1);
  }

  private fetching(mt: Ty, base: Base, symbol: i32, disp: i64): M {
    const it = this.at(Form.Rm, Access.Plain, sizeOf(mt), base, symbol, disp);
    it.x = A64_LOADS[mt] | 0;
    return it;
  }

  /** With a mask: the bits are in `X.Address` first. */
  private number(v: Ins): M {
    const size = sizeOf(v.ty);
    if (v.x === 0 && (v.imm === 0n || (v.imm === -1n && v.ty > Ty.F64))) return new M(v.imm === 0n ? Form.Zero : Form.Ones, 0, size);
    const [it, whole] = [new M(Form.RegRm, 0, size), v.ty === Ty.F64 ? Ty.I64 : Ty.I32];
    const short = v.ty > Ty.F64 ? -1 : eightBits(v.ty, wrapU64(v.imm));
    it.imm = v.imm;
    if (v.ty > Ty.F64 && v.x === 0 && settingTo(v.imm) !== 0) it.x = settingTo(v.imm);
    else if (short >= 0) it.x = 0x1e201000 | double(v.ty) | (short << 13);
    else if (v.ty <= Ty.F64 && stepsTo(whole, v.imm) === 1) [it.x, it.mask] = [FMOV_FROM_GPR | wide(whole) | double(v.ty) | (X.Address << 5), 1];
    else return this.fetching(v.ty, Base.Pool, this.inPool(size, v.imm, v.x === 0 ? v.imm : this.fn.uppers[v.x]), 0n);
    return it;
  }

  recipeFor(v: Ins): M | null {
    switch (v.op) {
      case Op.Const:
      case Op.Undef: {
        const it = new M(v.isInt ? Form.Const : Form.Zero, 0, sizeOf(v.ty));
        it.imm = v.ty === Ty.I32 ? v.imm & 0xffffffffn : v.imm;
        if (!v.isInt || stepsTo(v.ty, it.imm) < 3) return it;
        it.base = Base.Pool;
        it.symbol = this.inPool(8, v.imm, 0n);
        return it;
      }
      case Op.FConst:
        return this.number(v);
      case Op.Imported:
        return this.fetching(Ty.I64, Base.Word, v.x, 0n);
      case Op.Param:
        return v.x >= Place.Stack ? this.fetching(v.ty, Base.Incoming, 0, i64(v.x >>> 12)) : null;
      case Op.Load:
        return this.isFixedLoad(v) ? this.fetching(v.x, Base.Symbol, v.a.x, v.a.imm + v.imm) : null;
    }
    return super.recipeFor(v);
  }

  isFixedLoad(v: Ins): boolean {
    return super.isFixedLoad(v) && fits32(v.a.imm + v.imm) && this.isAligned(v.a.x, v.a.imm + v.imm, sizeOf(v.x));
  }

  /** Zero stands for the register that is always zero. `how`: for the result. */
  word(code: int, d: i32, n: i32, m: i32 = -1, a: i32 = -1, how: u16 = 0): M {
    const it = new M(Form.RegRm, 0, 8);
    if (d > 0) it.regAt = this.m.def(it, d, how).count - 1;
    if (n > 0) it.baseAt = this.m.operand(it, n, 0);
    if (m > 0) it.indexAt = m === n ? it.baseAt : this.m.operand(it, m, 0);
    if (a > 0) it.thirdAt = this.m.operand(it, a, 0);
    it.x = code | (d === 0 ? X.Zero : 0) | (n === 0 ? X.Zero << 5 : 0) | (m === 0 ? X.Zero << 16 : 0) | (a === 0 ? X.Zero << 10 : 0);
    return this.emit(it);
  }

  orZero(v: Ins): i32 {
    return v.is(0n) || (v.op === Op.Undef && v.isInt) ? 0 : this.value(v);
  }

  /** It can be done as a part of what uses it, and then need not be done by itself. */
  isPart(v: Ins): boolean {
    return v.uses === 1 && v.block.depth >= this.block.depth && this.isNeeded[v.id] !== 1;
  }

  private byHowMuch(v: Ins): int {
    return v.op === Op.Shl && v.b.isConst && v.b.imm <= 4n && v.block.depth >= this.block.depth ? int(v.b.imm & 7n) : 0;
  }

  private takeAsIndex(v: Ins): void {
    this.shift = this.byHowMuch(v);
    if (this.shift > 0) v = v.a;
    if (v.op === Op.Sext || v.op === Op.Zext) {
      const isLoaded = v.op === Op.Sext && v.a.op === Op.Load && v.a.uses === 1;
      if (v.block.depth >= this.block.depth && !isLoaded) [this.extend, v] = [v.op === Op.Sext ? Extend.I32 : Extend.U32, v.a];
    }
    this.index = v;
  }

  /** For an access of `size` bytes, or with zero for one that takes nothing but a register. */
  reach(a: Ins, offset: i64, size: int): void {
    const log = logOf(Math.max(size, 1));
    const isNear = (more: i64): boolean => this.hole !== 0 || size > 0 && fits32(this.disp + more) && reaches(int(this.disp + more), log);
    const isLoose = (v: Ins): boolean => (v.fl & Fl.Loose) !== 0;
    this.kind = Base.Register;
    this.index = null;
    this.extend = Extend.None;
    this.shift = this.hole = 0;
    this.disp = offset;
    const takeNumbers = (isAny: boolean): void => {
      while (isSum(a) && a.b.isConst && !isHuge(a.b) && (isLoose(a) || (isAny && (a.uses === 1 || isNear(a.b.imm)))) && this.addToDisp(a.b.imm)) a = a.a;
    };
    takeNumbers(true);
    if (isSum(a) && isNumber(a.b)) {
      [this.hole, a] = [a.b.x, a.a];
      takeNumbers(true);
    }
    if (isSum(a) && (!a.b.isConst || isHuge(a.b))) {
      const isFirst = this.byHowMuch(a.b) === 0 && (a.b.isConst || this.byHowMuch(a.a) > 0 || a.b.op === Op.Slot || a.a.op === Op.Sext || a.a.op === Op.Zext);
      let [base, index] = isFirst ? [a.b, a.a] : [a.a, a.b];
      const isOpen = (v: Ins): boolean => this.hole === 0 && isSum(v) && v.ty === Ty.I64 && isNumber(v.b) && this.asItIs[a.id] === a.uses;
      if (isOpen(base)) [base, index] = [index, base];
      const opens = isOpen(index);
      if (opens) [this.hole, index] = [index.b.x, index.a];
      const by = this.byHowMuch(index);
      const fits = size > 0 && this.disp === 0n && this.hole === 0 && (by === 0 || by === log) && this.asItIs[a.id] === a.uses && this.isWorthFolding(a);
      if (fits || isLoose(a) || opens || (this.hole !== 0 && a.uses === 1)) {
        this.takeAsIndex(index);
        a = base;
        takeNumbers(false);
      }
    }
    this.base = a;
    if (a.op === Op.Above) [this.kind, this.symbol, this.base] = [Base.Incoming, 0, null];
    if (this.index !== null || this.hole !== 0) return;
    if (a.op === Op.Slot && (this.disp > 0x40000000n || this.disp < -0x40000000n)) return;
    if (a.op === Op.Slot) [this.kind, this.symbol, this.base] = [Base.Slot, a.x, null];
    else if (a.op === Op.Global && (this.block.isCold || (this.block.depth === 0 && (a.uses < 3 || this.m.isStencil)))) {
      if (size > 0 && this.isAligned(a.x, a.imm + this.disp, size) && this.addToDisp(a.imm))
        [this.kind, this.symbol, this.base] = [Base.Symbol, a.x, null];
    } else if (a.isConst && size > 0) {
      const all = wrapI64(a.imm + this.disp);
      this.disp = (all & i64(size - 1)) === 0n ? all & 4095n : 0n;
      this.base = this.fn.const(Ty.I64, all - this.disp);
    }
  }

  /** `r`: the register that is loaded, which is a result already, or stored. */
  access(it: M, code: int, a: Ins, offset: i64, how: u16 = 0): M {
    this.reach(a, offset, it.code === Access.Bare || it.code === Access.Rows ? 0 : it.size);
    it.x = code | 0;
    it.mask = this.extend;
    return this.emit(this.address(it, how));
  }

  load(code: int, size: int, result: i32, a: Ins, offset: i64, kind: Access = Access.Plain): M {
    const it = this.m.def(new M(Form.Rm, kind, size), result);
    it.regAt = 0;
    return this.access(it, code, a, offset);
  }
}
