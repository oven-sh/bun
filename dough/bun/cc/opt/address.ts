// What selection builds on: the registers that values get, constants, and addresses.
import { Refused } from "./variables.ts";
import { fitsWith, Hole, isNumber, isWord } from "./holes.ts";
import { CUTS, LOOSE } from "./spools.ts";
import { i64, int, wrapI64 } from "dough";
import { FN_VEX } from "../all.ts";
import { Place } from "./build.ts";
import { Block, Cc, fits32, Fl, Fn, Ins, Op, sizeOf, Ty } from "./ir.ts";
import { Shape, SHIFT_OF_LANE } from "./lanes.ts";
import { Base, Code, Form, How, M, Machine, Mf, OF_ARM64, OF_X64, R, REPEATS } from "./machine.ts";
import { evexOf, OF_BITS, OF_NUMBERS } from "./upper.ts";
import { commonDominator } from "./order.ts";
import { Feature, World } from "./world.ts";

const SPOILED: i64 = -0x25a5a5a5n;

export const isSum = (v: Ins): boolean => v.op === Op.Add || (v.op === Op.Or && (v.fl & Fl.Fits) !== 0);
export const fitsNumber = (v: Ins): boolean => v.isConst && fits32(v.imm);

export function codeOfLoad(mt: Ty): u16 {
  if (mt < Ty.I32) return Code.X0f | [0xbe, 0xb6, 0xbf, 0xb7][mt];
  return mt <= Ty.I64 ? 0x8b : Code.Sse | Code.X0f | 0x10 | (mt === Ty.F32 ? Code.Pf3 : mt === Ty.F64 ? Code.Pf2 : 0);
}

/** The only one of which it is promised that it moves sixteen bytes at once. */
const ALIGNED = Code.Sse | Code.X0f | 0x28;
export const codeOfAccess = (i: Ins): u16 => ((i.fl & Fl.Once) !== 0 && i.x === Ty.V128 ? ALIGNED : codeOfLoad(i.x));

const isNoChoice = (v: Ins): boolean => v.op === Op.Select && v.b.op === Op.Trunc && v.c.op === Op.Trunc && v.b.a === v.c.a;

export class Addressing {
  readonly m: Machine;
  readonly valueOf: Int32Array;
  readonly isNeeded: Uint8Array;
  private readonly isDone: Uint8Array;
  /** By value of 32 bits: the upper half of its register is zero. */
  private readonly isClear: Uint8Array;
  /** By value: how many of its uses are as an address. */
  private readonly asAddress: Int32Array;
  /** That would take a copy, which is as good as made anew. */
  private readonly isShifted: Uint8Array;
  /** By value. 1: it is computed from what a loop carries, 2: what a loop carries is computed from it. */
  private readonly inChain: Uint8Array;
  private readonly place: Int32Array;
  private readonly pooled = new Map<string, i32>();
  block: Block;
  /** What the instruction that is being selected comes to. */
  out: M[] = [];
  // The address that has been matched.
  kind = Base.None;
  base: Ins | null = null;
  index: Ins | null = null;
  shift = 0;
  disp: i64 = 0n;
  symbol: i32 = 0;
  hole: u16 = 0;

  constructor(
    readonly world: World,
    readonly fn: Fn,
  ) {
    this.m = new Machine(world.isArm64 ? OF_ARM64 : OF_X64);
    this.block = fn.entry;
    this.valueOf = new Int32Array(fn.values * 2 + 64);
    this.own = new Int32Array(this.valueOf.length);
    this.ownIn = new Int32Array(this.valueOf.length);
    this.isNeeded = new Uint8Array(fn.values);
    this.isDone = new Uint8Array(fn.values);
    this.isClear = new Uint8Array(fn.values);
    this.asAddress = new Int32Array(fn.values);
    this.isShifted = new Uint8Array(fn.values);
    this.inChain = new Uint8Array(this.valueOf.length);
    this.place = new Int32Array(this.valueOf.length);
    this.m.hasVex = (fn.flags & FN_VEX) !== 0;
    this.m.isStencil = fn.isStencil;
    this.m.pushes = fn.isSmall;
    this.m.isSmall = fn.isSmall && !fn.turnsTightly;
    this.m.hasOnlyLoopsAtHand = fn.turnsTightly;
    this.m.room = fn.above & ~(LOOSE | CUTS);
    this.m.cuts = fn.above === CUTS;
    this.survey();
    if (fn.loops.length > 0) this.findChains();
  }

  private findChains(): void {
    const { inChain } = this,
      blocks = this.fn.blocks;
    const from = (i: Ins): int => (inChain[i.a.id] | (i.n > 1 ? inChain[i.b.id] : 0) | (i.n > 2 ? inChain[i.c.id] : 0)) & 1;
    let place = 0;
    for (const b of blocks) {
      for (let i = b.first; i !== null; i = i.next) this.place[i.id] = ++place;
      for (const phi of b.phis) inChain[phi.id] |= Number(b.headsLoop || phi.args.some(v => (inChain[v.id] & 1) !== 0));
      for (const phi of b.phis) if (b.headsLoop) for (const v of phi.args) inChain[v.id] |= 2;
      for (let i = b.first; i !== null; i = i.next) if (i.n > 0 && i.op !== Op.Load) inChain[i.id] |= from(i);
    }
    for (let k = blocks.length - 1; k >= 0; k--) {
      for (let i = blocks[k].last; i !== null; i = i.prev) {
        if ((inChain[i.id] & 2) === 0 || i.n === 0 || i.op === Op.Load) continue;
        inChain[i.a.id] |= 2;
        if (i.n > 1) inChain[i.b.id] |= 2;
        if (i.n > 2) inChain[i.c.id] |= 2;
      }
      for (const phi of blocks[k].phis) if ((inChain[phi.id] & 2) !== 0) for (const v of phi.args) inChain[v.id] |= 2;
    }
  }

  isEarlier(a: Ins, b: Ins): boolean {
    const [x, y] = [this.inChain[a.id] & 1, this.inChain[b.id] & 1];
    return x !== y ? x < y : this.place[a.id] < this.place[b.id];
  }

  /** The next round may have to wait for it. */
  isAwaited(v: Ins): boolean {
    return this.inChain[v.id] === 3;
  }

  get isVex(): boolean {
    return this.m.hasVex || this.block.wideFrom !== null;
  }

  has(feature: Feature): boolean {
    return (this.fn.features & feature) !== 0;
  }

  /** `mark` counts what has written memory so far. */
  /** By load: how many of its uses. */
  readonly inPatterns = new Map<Ins, int>();

  private survey(): void {
    let writes = 0;
    for (const b of this.fn.blocks) {
      for (const phi of b.phis) this.isClear[phi.id] = 1;
      for (let i = b.first; i !== null; i = i.next) {
        i.mark = writes;
        if (i.changes) writes++;
        if (i.op === Op.Load || i.op === Op.Store || i.op === Op.Prefetch) this.asAddress[i.a.id]++;
        if (i.op === Op.Shr && i.b.isConst) this.isShifted[i.a.id] = 1;
        if (i.op === Op.Insn) for (const v of i.args) if (v.op === Op.Load) this.inPatterns.set(v, (this.inPatterns.get(v) ?? 0) + 1);
      }
    }
    for (let changed = true; changed;) {
      changed = false;
      for (const b of this.fn.blocks) {
        for (const phi of b.phis) {
          if (phi.ty !== Ty.I32 || this.isClear[phi.id] === 0 || phi.args.every(v => this.clears(v))) continue;
          this.isClear[phi.id] = 0;
          changed = true;
        }
      }
    }
  }

  clears(v: Ins): boolean {
    if (v.op === Op.Phi) return this.isClear[v.id] === 1;
    if (v.op === Op.Trunc) return v.a.op === Op.Zext || (v.a.known?.highU ?? 0x100000000n) <= 0xffffffffn;
    if (v.op === Op.Opaque) return this.clears(v.a);
    if (isNoChoice(v)) return this.clears(v.b);
    if (v.op === Op.Hole) return true;
    return v.op <= Op.Undef || (v.op >= Op.Add && v.op <= Op.Overflows) || v.op === Op.Load || v.op === Op.Lanes || v.op === Op.Lookup;
  }

  private isItsOwnTest(c: Ins): boolean {
    if (c.op !== Op.Cmp || c.x !== Cc.Ne || !c.b.is(0n) || (c.a.known?.highU ?? 2n) > 1n) return false;
    return (c.a.ty === Ty.I64 || this.clears(c.a)) && !(c.a.op === Op.And && c.a.a.op === Op.Shr && !c.a.a.b.isConst);
  }

  /** What has the same register. */
  sameAs(v: Ins): Ins {
    for (;;) {
      const isFree =
        v.op === Op.Trunc || v.op === Op.Opaque || (v.op === Op.Zext && this.clears(v.a)) || (v.op === Op.Bitcast && v.isInt === v.a.isInt);
      if (isFree || this.isItsOwnTest(v)) v = v.a;
      else if (isNoChoice(v)) v = v.b.a;
      else return v;
    }
  }

  newValue(ty: Ty): i32 {
    return this.m.newValue(sizeOf(ty), ty > Ty.I64);
  }

  inPool(size: int, low: i64, high: i64): i32 {
    const key = `${size} ${low} ${high}`;
    const pool = this.m.pool;
    if (this.pooled.has(key)) return this.pooled.get(key)!;
    while (pool.length % Math.min(size, 16) !== 0) pool.push(0);
    this.pooled.set(key, pool.length);
    this.m.numbers.push(pool.length, size, size);
    for (let k = 0; k < size; k++) pool.push(int((((k & 8) === 0 ? low : high) >> i64((k & 7) * 8)) & 255n));
    return pool.length - size;
  }

  /** The address of the values side by side. For symbols: how far they are from there. */
  tableOf(all: Ins[], size: int): i32 {
    const [m, key] = [this.m, all.map(v => v.id).join()];
    if (!this.pooled.has(key)) {
      while (m.pool.length % size !== 0) m.pool.push(0);
      this.pooled.set(key, m.newValue(8, false));
      m.remake[this.pooled.get(key)!] = this.at(Form.Lea, 0, 8, Base.Pool, m.pool.length, 0n);
      if (all.every(v => v.op !== Op.Global)) m.numbers.push(m.pool.length, 0 + all.length * size, size);
      all.forEach((v, n) => {
        if (v.op === Op.Global) m.distances.push(m.pool.length, v.x, int(v.imm) + n * size);
        for (let k = 0; k < size; k++) m.pool.push(v.op === Op.Global ? 0 : int((v.imm >> i64(k * 8)) & 255n));
      });
    }
    const it = this.pooled.get(key)!;
    m.above[it] = m.above[it] === null ? this.block : commonDominator(m.above[it]!, this.block);
    return it;
  }

  isFixedLoad(v: Ins): boolean {
    return v.op === Op.Load && v.a.op === Op.Global && (v.fl & (Fl.Fixed | Fl.Volatile)) === Fl.Fixed;
  }

  at(form: Form, code: u16, size: int, base: Base, symbol: i32, disp: i64): M {
    const it = new M(form, code, size);
    it.base = base;
    it.symbol = symbol;
    it.disp = int(disp);
    return this.findSlot(it);
  }

  /** Some lie among the arguments. */
  private findSlot(it: M): M {
    const slot = it.base === Base.Slot ? this.fn.slots[it.symbol] : null;
    if (slot === null || (slot.incoming < 0 && slot.outgoing < 0)) return it;
    // The call may be gone.
    if (slot.incoming < 0) this.m.outgoing = Math.max(this.m.outgoing, slot.outgoing + slot.size);
    it.base = slot.incoming < 0 ? Base.Outgoing : Base.Incoming;
    it.disp += Math.max(slot.incoming, slot.outgoing);
    return it;
  }

  /** It takes no longer to make it than to copy it. */
  isCheap(recipe: M): boolean {
    return recipe.form !== Form.RegRm && !isWord(recipe.inImm) && recipe.imm >= -0x80000000n && recipe.imm <= 0xffffffffn;
  }

  /** How to make what needs no operands, or null. */
  recipeFor(v: Ins): M | null {
    const size = sizeOf(v.ty);
    switch (v.op) {
      case Op.Const:
      case Op.Undef: {
        const isSpoiled = v.op === Op.Undef && this.world.spoils;
        const it = new M(v.isInt ? Form.Const : isSpoiled ? Form.Ones : Form.Zero, 0, size);
        it.imm = isSpoiled ? SPOILED : v.imm;
        if (v.ty === Ty.I32) it.imm &= 0xffffffffn;
        if (this.isCheap(it)) return it;
        it.base = Base.Pool;
        it.symbol = this.inPool(8, v.imm, 0n);
        return it;
      }
      case Op.FConst:
        if (v.x === 0 && (v.imm === 0n || (v.imm === -1n && v.ty > Ty.F64))) return new M(v.imm === 0n ? Form.Zero : Form.Ones, 0, size);
        return this.at(
          Form.RegRm,
          codeOfLoad(v.ty),
          size,
          Base.Pool,
          this.inPool(size, v.imm, v.x === 0 ? v.imm : this.fn.uppers[v.x]),
          0n,
        );
      case Op.Global:
        return fits32(v.imm) ? this.at(Form.Lea, 0, 8, Base.Symbol, v.x, v.imm) : null;
      case Op.Slot:
        return this.at(Form.Lea, 0, 8, Base.Slot, v.x, 0n);
      case Op.Imported:
        return this.at(Form.RegRm, 0x8b, 8, Base.Word, v.x, 0n);
      case Op.Hole: {
        const it = new M(Form.Hole, 0, v.ty === Ty.I64 && isNumber(v) && (v.known?.low ?? -1n) < 0n ? 8 : 4);
        it.inImm = v.x;
        it.inDisp = v.y;
        it.disp = int(v.imm >> (v.x >= Hole.Listed ? 0n : 32n));
        return it;
      }
      case Op.Above:
        return this.at(Form.Lea, 0, 8, Base.Incoming, 0, 0n);
      case Op.FrameAddr:
        return this.at(Form.Lea, 0, 8, Base.Incoming, 0, -16n);
      case Op.StackPointer:
        return this.at(Form.Lea, 0, 8, Base.Outgoing, -1, 0n);
      case Op.Param:
        return v.x >= Place.Stack ? this.at(Form.RegRm, codeOfLoad(v.ty), size, Base.Incoming, 0, i64(v.x >>> 12)) : null;
    }
    if (!this.isFixedLoad(v)) return null;
    const it = this.at(Form.RegRm, codeOfLoad(v.x), size, Base.Symbol, v.a.x, v.imm);
    if (size === 16 && !this.m.hasVex && (v.fl & Fl.Aligned) === 0) it.fl = Mf.Partly;
    return it;
  }

  // By value that can be made anew: what stands for it in a block that does not share it with others, and that block.
  private readonly own: Int32Array;
  private readonly ownIn: Int32Array;

  /** In a register. */
  value(v: Ins): i32 {
    v = this.sameAs(v);
    let it = this.valueOf[v.id];
    if (it === 0) {
      it = this.valueOf[v.id] = this.newValue(v.ty);
      this.m.remake[it] = this.recipeFor(v);
    }
    const recipe = this.m.remake[it];
    const isAlone = recipe !== null && (this.block.isCold || (this.block.depth === 0 && this.isCheap(recipe)));
    const owner = isAlone ? this.block : recipe !== null && v.ty > Ty.V128 ? this.block.wideFrom : null;
    if (owner !== null) {
      const key = owner.order * 2 + (isAlone ? 1 : 2);
      if (this.ownIn[v.id] !== key) this.m.remake[(this.own[v.id] = this.newValue(v.ty))] = recipe;
      this.ownIn[v.id] = key;
      it = this.own[v.id];
    }
    if (recipe !== null) {
      const above = this.m.above[it];
      this.m.above[it] = above === null ? this.block : commonDominator(above, this.block);
    } else this.isNeeded[v.id] = 1;
    return it;
  }

  /** For an instruction that puts its result there. A number is not kept for that. */
  overwritten(v: Ins): i32 {
    const recipe = v.isConst && !this.fn.isStencil ? this.recipeFor(v) : null;
    if (recipe === null || !this.isCheap(recipe)) return this.value(v);
    const it = this.newValue(v.ty);
    this.m.remake[it] = recipe;
    this.m.above[it] = this.block;
    this.m.local.add(it);
    return it;
  }

  /** The register for the result. */
  result(v: Ins): i32 {
    return this.valueOf[v.id] === 0 ? (this.valueOf[v.id] = this.newValue(v.ty)) : this.valueOf[v.id];
  }

  emit(m: M): M {
    this.out.push(m);
    return m;
  }

  /** It can be done where `user` is, as a part of it. */
  canBeLoadedAgain(v: Ins, user: Ins): boolean {
    return v.op === Op.Load && v.block === user.block && v.mark === user.mark && !v.writes && codeOfAccess(v) !== ALIGNED;
  }

  /** What has been selected ahead of its turn. */
  done: Ins | null = null;

  isFoldableLoad(v: Ins, user: Ins): boolean {
    if (v.op !== Op.Load || this.isFixedLoad(v) || v === this.done) return v.op === Op.Load;
    // Who has taken `user` apart needs it too.
    return v.uses === 1 && this.isNeeded[v.id] !== 1 && this.canBeLoadedAgain(v, user);
  }

  isWorthFolding(v: Ins): boolean {
    const repeats = v.block.depth < this.block.depth && v.block.frequency < this.block.frequency * 2;
    return (v.fl & Fl.Loose) !== 0 || (!repeats && (v.uses === 1 || this.asAddress[v.id] + this.isShifted[v.id] === v.uses));
  }

  addToDisp(by: i64): boolean {
    const sum = wrapI64(this.disp + by);
    if (!fits32(by) || !fits32(sum)) return false;
    this.disp = sum;
    return true;
  }

  private takeIndex(v: Ins, takesHole: boolean): void {
    if (takesHole && this.hole === 0 && isSum(v) && v.ty === Ty.I64 && isNumber(v.b)) {
      this.hole = v.b.x;
      v = v.a;
    }
    if (v.op === Op.Shl && v.b.isConst && v.b.imm <= 3n && v.block.depth >= this.block.depth) {
      this.shift = int(v.b.imm & 3n);
      v = v.a;
    }
    if (isSum(v) && v.ty === Ty.I64 && v.b.isConst && fits32(v.b.imm) && this.addToDisp(v.b.imm << i64(this.shift))) v = v.a;
    this.index = v;
  }

  /** `a` itself is taken apart in any case if it is what is to be computed. */
  match(a: Ins, offset: i64, isResult: boolean, takesHole: boolean = false): void {
    if (!fits32(offset)) throw new Refused("too far");
    this.kind = Base.Register;
    this.hole = 0;
    this.index = null;
    this.shift = 0;
    this.disp = offset;
    let opens = isResult;
    for (; isSum(a) && a.b.isConst && (opens || !isResult || a.uses === 1) && this.addToDisp(a.b.imm); a = a.a) opens = false;
    if (takesHole && isSum(a) && isNumber(a.b)) {
      this.hole = a.b.x;
      for (a = a.a, opens = false; isSum(a) && a.b.isConst && this.addToDisp(a.b.imm);) a = a.a;
    }
    if (isSum(a) && (opens || this.isWorthFolding(a))) {
      const isIndex = (v: Ins): boolean => v.op === Op.Shl && v.b.isConst && v.b.imm <= 3n;
      const second = isIndex(a.b) || (!isIndex(a.a) && a.b.op !== Op.Slot);
      this.takeIndex(second ? a.b : a.a, takesHole);
      a = second ? a.a : a.b;
      while (isSum(a) && a.b.isConst && (!isResult || a.uses === 1) && this.addToDisp(a.b.imm)) a = a.a;
    } else if (a.op === Op.Shl && a.b.isConst && a.b.imm <= 3n && (this.isWorthFolding(a) || (isResult && a.block === this.block))) {
      this.index = a.a;
      this.shift = int(a.b.imm & 3n) - (a.b.imm === 1n ? 1 : 0);
      this.base = a.b.imm === 1n ? a.a : null;
      return;
    }
    this.base = a;
    // The place in the frame is yet to be added.
    if ((a.op === Op.Slot || a.op === Op.Above) && (this.disp > 0x40000000n || this.disp < -0x40000000n)) return;
    if (a.op === Op.Above) {
      this.kind = Base.Incoming;
      this.symbol = 0;
      this.base = null;
    } else if (this.hole !== 0) return;
    else if (a.op === Op.Slot || (a.op === Op.Global && this.index === null && !isResult && this.addToDisp(a.imm))) {
      this.kind = a.op === Op.Slot ? Base.Slot : Base.Symbol;
      this.symbol = a.x;
      this.base = null;
    } else if (a.isConst && a.ty === Ty.I64 && this.addToDisp(a.imm)) this.base = null;
  }

  /** The address that has been matched. */
  address(m: M, how: u16 = 0): M {
    const [base, index] = [this.base, this.index];
    m.base = this.kind;
    m.symbol = this.symbol;
    m.disp = int(this.disp);
    m.shift = this.shift;
    m.inDisp = this.hole;
    if (this.hole !== 0 && !(m.form === Form.Lea && m.size === 4) && !fitsWith(this.hole, this.disp)) throw new Refused("too far");
    if (base !== null) m.baseAt = this.m.operand(m, this.value(base), how);
    if (index !== null) m.indexAt = this.m.operand(m, this.value(index), how);
    return this.findSlot(m);
  }

  addressOf(m: M, access: Ins, how: u16 = 0): M {
    if (this.isDone[access.id]++ !== 0 && !this.isFixedLoad(access)) throw new Error(`v${access.id} is accessed twice${this.fn.shown}`);
    this.match(access.a, access.imm, false, true);
    return this.address(m, how);
  }

  /** The instruction reads the number by itself, for all lanes. */
  private repeats(m: M, v: Ins): boolean {
    const [lane, code] = [(v.y >> SHIFT_OF_LANE) & 3, (m.code & Code.Evex) !== 0 ? m.code : evexOf(m.code, 0)];
    const wide = lane === 3 ? Code.Wide : 0;
    if (lane < 2 || sizeOf(v.a.x) < 1 << lane || code < 0 || !this.m.hasUpper || m.size !== sizeOf(v.ty)) return false;
    if (!(OF_BITS.includes(code & 0xfff) && m.mask === 0) && !(OF_NUMBERS.includes(code & 0xfff) && (code & Code.Wide) === wide))
      return false;
    m.code = (code & ~Code.Wide) | wide;
    m.mask |= REPEATS;
    return true;
  }

  /** The operand that may lie in memory. `mt`: what is read from there. */
  rm(m: M, v: Ins, user: Ins, mt: Ty, how: u16 = 0): M {
    if (v.op === Op.Lanes && (v.y & Shape.Repeats) !== 0 && v.uses === 1 && this.isFoldableLoad(v.a, user) && this.repeats(m, v))
      return this.addressOf(m, v.a, how);
    const isAligned = mt <= Ty.F64 || this.isVex || (v.fl & Fl.Aligned) !== 0;
    const mayStay = v.ty > Ty.F64 && this.block.depth > 0 && this.isFixedLoad(v);
    if (this.isFoldableLoad(v, user) && sizeOf(v.x) >= sizeOf(mt) && v.isInt === mt <= Ty.I64 && isAligned && !mayStay)
      return this.addressOf(m, v, how);
    if (v.op === Op.FConst && v.imm !== 0n && v.ty === mt && mt <= Ty.F64 && user.block.depth === 0) {
      m.base = Base.Pool;
      m.symbol = this.inPool(sizeOf(mt), v.imm, 0n);
      return m;
    }
    m.baseAt = this.m.operand(m, this.value(v), how | How.OrMemory);
    return m;
  }

  /** A register that is not allocated. */
  stackPointer(m: M): i8 {
    const at = this.m.operand(m, 0, 0);
    this.m.reg[m.at + at] = R.Sp;
    return at;
  }
}

export const lowWord = (v: i64): i64 => wrapI64(v << 32n) >> 32n;
