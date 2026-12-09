// Chooses instructions, from the last to the first.
import { i64, int, popcount64, u64 } from "dough";
import { canBeAside, isContext, isWayOut, kindOfAside, noteWayOut, usedAside } from "./aside.ts";
import { carryIn } from "./carries.ts";
import { leavesWide } from "./wide.ts";
import * as C from "../all.ts";
import { codeOfAccess, codeOfLoad, fitsNumber, isSum } from "./address.ts";
import { rootOf } from "./alias.ts";
import { Place } from "./build.ts";
import { Refused } from "./variables.ts";
import { Holds } from "./conditions.ts";
import { Block, Fl, Fn, Ins, Op, sizeOf, Ty, Site } from "./ir.ts";
import { Base, bit, Code, Form, How, INTEGERS, M, Machine, MBlock, Mf, R, VECTORS } from "./machine.ts";
import { BARE, conventionAt, conventionOf, Hole } from "./holes.ts";
import { isPlait } from "./plaits.ts";
import { TAG_AGAIN } from "./tags.ts";
import { BRAID, isStrand, keptOperands, mayFault, numberFrom, Strand, strandOf, usableIn } from "./spools.ts";
import { keptBy } from "./prepare.ts";
import { Feature, World } from "./world.ts";
import { Arithmetic, ARITHMETIC } from "./arithmetic.ts";

const serves = (site: Site): u16 => (site.convention === C.PRESERVES_MOST || site.convention === C.PRESERVES_ALL ? Mf.Serves : 0);

const RESULTS = [R.Ax, R.Dx, R.Cx, R.R8];

class Selector extends Arithmetic {
  /** What a return has to bring back: registers and values in turns. */
  private readonly kept: i32[] = [];
  /** What a block starts with, from the last to the first */
  private readonly ahead = new Map<Block, M[]>();

  /** The registers for what a call or an instruction yields. */
  private resultsOf(i: Ins, types: Ty[]): i32[] {
    if (i.ty !== Ty.Void) return [this.result(i)];
    const all = types.map(() => 0);
    for (let k = i.next; k !== null && k.op === Op.Result; k = k.next) all[k.x] = this.result(k);
    return all.map((v, k) => (v === 0 ? this.newValue(types[k]) : v));
  }

  private placeResults(types: Ty[], each: (k: int, r: int) => void): void {
    let [integers, vectors] = [0, 0];
    types.forEach((ty, k) => each(k, ty <= Ty.I64 ? RESULTS[integers++] : R.X0 + vectors++));
  }

  private losesUpper(values: Ins[]): boolean {
    const hasAny = this.m.hasVex ? (this.fn.flags & (C.FN_256 | C.FN_512)) !== 0 : this.block.wideFrom !== null;
    return hasAny && values.every(v => v.ty <= Ty.V128);
  }

  private clearsUpper(values: Ins[]): u16 {
    return this.block.isUnclean && this.losesUpper(values) ? Mf.ClearsUpper : 0;
  }

  /** Ahead of what has been emitted last. */
  private clearUpper(): void {
    const last = this.out.pop()!;
    this.emit(new M(Form.Bytes, 0, 3)).imm = 0x77f8c5n;
    this.out.push(last);
  }

  private bringBack(it: M): void {
    for (let k = 0; k < this.kept.length; k += 2) {
      let isTaken = false;
      for (let n = 0; n < it.count; n++) isTaken ||= (this.m.how[it.at + n] & 63) === (How.Fixed | this.kept[k]);
      if (!isTaken) this.m.use(it, this.kept[k + 1], How.Fixed | this.kept[k]);
    }
  }

  /** A call that is seldom made. `imm`: the registers that have to be saved if they are in use, `x`: how many operands are not pushed. */
  private callAside(i: Ins, site: Site): void {
    const [m, it] = [this.m, new M(Form.Call, 0, 8)];
    for (const v of this.resultsOf(i, site.results)) m.def(it, v, 0);
    i.args.forEach((v, k) => void (isContext(site, k) || m.use(it, this.value(v), How.OrMemory)));
    i.args.forEach((v, k) => void (isContext(site, k) && m.use(it, this.value(v), How.Fixed | R.R13).x++));
    it.base = Base.Aside;
    it.symbol = i.x;
    it.disp = kindOfAside(i, site, it.defs);
    const known = (i.fl & Fl.ThroughWord) === 0 ? this.world.clobbers[i.x] : -1;
    it.fl = Mf.SetsFlags | this.clearsUpper(i.args) | serves(site);
    it.clobbers = (VECTORS & (this.losesUpper(i.args) ? -1 : known >= 0 ? known : ~keptBy(site.convention))) >>> 0;
    it.imm = i64((usedAside(it.disp) | (known >= 0 ? known : ~keptBy(site.convention))) & INTEGERS);
    m.changes = (m.changes | it.clobbers) >>> 0;
    m.pushes = true;
    this.emit(it);
  }

  private call(i: Ins): void {
    const [m, site] = [this.m, this.fn.sites[i.y]];
    if (i.block.isCold && canBeAside(i, site, this.world.isCalledWidely[i.x] && !this.fn.isStencil && !m.comesBack))
      return this.callAside(i, site);
    m.outgoing = Math.max(m.outgoing, site.stack);
    i.args.forEach((v, k) => {
      if ((site.places[k] & (Place.Stack | Place.Copy)) !== Place.Stack) return;
      const it = new M(
        fitsNumber(v) ? Form.RmImm : Form.RegRm,
        fitsNumber(v) ? 0xc7 : v.isInt ? 0x89 : codeOfLoad(v.ty) + 1,
        v.isInt ? 8 : sizeOf(v.ty),
      );
      if (!fitsNumber(v)) it.regAt = m.operand(it, this.value(v), 0);
      it.imm = v.imm;
      it.base = Base.Outgoing;
      this.emit(it).disp = site.places[k] >>> 12;
    });
    const strand = (i.fl & Fl.Direct) !== 0 ? strandOf(this.world.stands[i.x]) : Strand.Function;
    const returns = strand === Strand.Back;
    const it = new M(returns ? Form.Ret : i.op === Op.Call ? Form.Call : Form.Tail, 0, 8);
    if (i.op === Op.Call) {
      const results = this.resultsOf(i, site.results);
      this.placeResults(site.results, (k, r) => void m.def(it, results[k], How.Fixed | r));
      if (i.next!.op === Op.Result && i.next!.x === TAG_AGAIN) m.def(it, this.result(i.next!), How.Fixed | R.Bx);
    }
    i.args.forEach(
      (v, k) => void (site.places[k] < Place.Stack && v.op !== Op.Undef && m.use(it, this.value(v), How.Fixed | (site.places[k] & 31))),
    );
    if (site.vectors >= 0) m.use(it, this.value(this.fn.int(site.vectors)), How.Fixed | R.Ax);
    if (returns) return void this.emit(it);
    if ((i.fl & Fl.Direct) !== 0) {
      it.base = (i.fl & Fl.ThroughWord) !== 0 ? Base.Word : Base.Symbol;
      it.symbol = i.x;
      if (i.imm !== 0n) it.base = Base.Hole;
      if (i.imm !== 0n) it.symbol = int(i.imm);
    } else if (i.a.op === Op.Imported) {
      it.base = Base.Word;
      it.symbol = i.a.x;
    } else {
      const needsNoFrame = this.isFoldableLoad(i.a, i) && rootOf(i.a.a).op !== Op.Slot;
      if (i.op === Op.Call || needsNoFrame) this.rm(it, i.a, i, Ty.I64);
      else it.baseAt = m.operand(it, this.value(i.a), 0);
      it.x = 1;
    }
    const known = (i.fl & (Fl.Direct | Fl.ThroughWord)) === Fl.Direct && site.convention < BRAID ? this.world.clobbers[i.x] : -1;
    it.clobbers = known >= 0 ? known : ((INTEGERS | VECTORS) & ~keptBy(conventionAt(this.fn, site))) >>> 0;
    this.placeResults(site.results, (_, r) => void (it.clobbers = (it.clobbers | bit(r)) >>> 0));
    m.changes = (m.changes | it.clobbers) >>> 0;
    if (i.op === Op.Tail) it.clobbers = 0;
    if (m.hasFramePointer && (it.clobbers & bit(R.Bp)) !== 0) throw new Error("a frame pointer across a call that does not keep it");
    it.fl = Mf.SetsFlags | this.clearsUpper(i.args) | (i.op === Op.Tail && site.convention === BARE ? Mf.Closes : 0) | serves(site);
    if (this.losesUpper(i.args) && i.op === Op.Call) it.clobbers = (it.clobbers | VECTORS) >>> 0;
    if (i.op === Op.Tail) this.bringBack(it);
    if (strand > Strand.Aside) this.moveFrame(strand === Strand.Deeper);
    this.emit(it);
  }

  private moveFrame(opens: boolean): void {
    const it = new M(Form.RmImm, 0x81, 8);
    it.x = opens ? 5 : 0;
    it.baseAt = this.stackPointer(it);
    it.inImm = 1 + 3 * Hole.Shifted;
    it.fl = Mf.SetsFlags;
    this.emit(it);
  }

  private takesScratch(pattern: u32, which: u8): boolean {
    const words = this.world.link.patterns.words;
    const text = this.world.link.patterns.texts.room;
    for (let at = words[pattern]; at + 1 < words[pattern + 1]; at++) if (text[at] === C.HOLE && text[at + 1] === which) return true;
    return false;
  }

  /**
   * In `bounds`: the operands that are scratch registers, then of each the kind, the type, the register, the index, the scale, the base,
   * the symbol and a number.
   */
  private instruction(i: Ins): void {
    const m = this.m;
    const words = this.world.link.patterns.words;
    const count = words[i.x + 3] & 0xffff;
    const types = i.ty === Ty.Void ? (count === 0 ? [] : this.fn.sites[i.y].results.slice()) : [i.ty];
    const results = count === 0 ? [] : this.resultsOf(i, types);
    const howOf = (k: int): u32 => words[i.x + C.WORDS_OF_PATTERN + k];
    const isTied = (k: int): boolean =>
      k < i.args.length && (howOf(count + k) & C.H_CONTINUES) !== 0 && !((howOf(count + k) & C.H_UNLESS_VEX) !== 0 && this.isVex);
    const constraint = (how: u32): u16 =>
      ((how & 255) === C.H_ANY ? 0 : How.Fixed | (how & 31)) | ((how & C.H_APART) !== 0 ? How.Apart : 0);
    const hasMask = this.world.takesMask[i.x] && (i.args[0].uses === 1 || i.args[0].op === Op.Lanes) && this.isMask(i.args[0]);
    if (hasMask) this.mask(i.args[0], i);
    const isInPlace = this.world.awaitsResult[i.x] && (howOf(count + 1) & C.H_MEMORY) === 0;
    const usable = popcount64(u64((m.usable & INTEGERS & ~words[i.x + 4]) >>> 0));
    const copies = i.args.map((v, k) =>
      count + i.args.length > usable && isTied(k) && v.uses > 1 && v.ty === Ty.I64 ? this.copyOf(v) : 0,
    );
    const it = new M(Form.Insn, 0, 64);
    const scratch = [
      this.takesScratch(i.x, 250) ? Math.max(16, ...types.map(sizeOf), ...i.args.map(v => sizeOf(v.ty))) : 0,
      this.takesScratch(i.x, 251) ? 8 : 0,
    ];
    const firstUse = count + scratch.filter(it => it > 0).length;
    const bounds: i32[] = [];
    results.forEach((v, k) => {
      m.def(
        it,
        v,
        isTied(k) ? How.Tied | (firstUse + k) : isInPlace ? How.Tied | (hasMask ? firstUse : firstUse + 1) : constraint(howOf(k)),
      );
      bounds.push(C.B_REGISTER, types[k], k, -1, 0, 0, 0, 0);
    });
    const temporary = scratch.map((size, k) => (size === 0 ? -1 : m.def(it, m.newValue(size, k === 0), How.Apart).count - 1));
    let isNear = false;
    let spare = Math.max(usable - firstUse - i.args.filter((v, k) => !isTied(k)).length, 1);
    i.args.forEach((v, k) => {
      if (hasMask && k === 0) return void bounds.push(C.B_REGISTER, v.ty, -1, -1, 0, 0, 0, 0);
      const how = isInPlace ? (howOf(count + k) & ~C.H_OR_MEMORY) >>> 0 : howOf(count + k);
      const isForAll = v.ty === Ty.I64 && (v.fl & Fl.Once) === 0 && this.inPatterns.get(v) === v.uses;
      const mayFold =
        (how & C.H_OR_MEMORY) !== 0 &&
        (this.isFoldableLoad(v, i) || (isForAll && this.canBeLoadedAgain(v, i))) &&
        v.x === v.ty &&
        (this.isVex || v.ty !== Ty.V128 || (v.fl & Fl.Aligned) !== 0);
      if (mayFold) this.match(v.a, v.imm, false);
      const folds = mayFold && (this.index === null || spare-- > 0);
      if (folds || (how & C.H_MEMORY) !== 0) {
        if (!folds) this.match(v, 0n, false);
        if (this.kind === Base.Symbol && isNear)
          [this.kind, this.base] = [Base.Register, this.fn.float(Op.Global, Ty.I64, this.symbol, 0n)];
        if (this.kind === Base.Register && this.base === null) this.base = this.fn.const(Ty.I64, 0n);
        isNear ||= this.kind === Base.Symbol;
        const place = new M(Form.End, 0, 0);
        [place.at, place.count] = [it.count === 0 ? m.value.length : it.at, it.count];
        this.address(place, (how & C.H_APART) !== 0 ? How.Apart : 0);
        [it.at, it.count] = [place.at, place.count];
        bounds.push(
          this.kind === Base.Symbol ? C.B_NEAR : C.B_MEMORY,
          v.ty,
          place.baseAt,
          place.indexAt,
          this.shift,
          place.base,
          this.symbol,
          place.disp,
        );
      } else if ((how & (C.H_NUMBER | C.H_OR_NUMBER)) !== 0 && fitsNumber(v)) bounds.push(C.B_NUMBER, v.ty, -1, -1, 0, 0, 0, int(v.imm));
      else if ((how & (C.H_NUMBER | C.H_OR_REGISTER)) === C.H_NUMBER) throw new Refused("an operand has to be constant");
      else {
        const fitsSlot = (how & C.H_OR_MEMORY) !== 0 && this.sameAs(v).ty === v.ty;
        const at = m.operand(it, copies[k] || this.value(v), constraint(how) | (fitsSlot ? How.OrMemory : 0));
        bounds.push(C.B_REGISTER, v.ty, isTied(k) ? k : at, -1, 0, 0, 0, 0);
      }
    });
    it.x = i.x;
    it.symbol = m.bounds.length;
    it.disp = count + i.args.length;
    it.size = 0;
    it.clobbers = (words[i.x + 4] & (m.isStencil ? INTEGERS | VECTORS : m.usable)) >>> 0;
    m.hasUpper &&= words[i.x + 5] === 0;
    it.fl = hasMask ? Mf.SetsFlags | Mf.HasMask : Mf.SetsFlags;
    it.mask = hasMask ? 1 : 0;
    it.shift = hasMask ? this.world.lastMask[i.x] : Math.max(this.world.lastMask[i.x], 1);
    m.bounds.push(...temporary, ...bounds);
    if (words[i.x] !== words[i.x + 1] || it.count > 0) this.emit(it);
  }

  /** So that `v` need not be in a register beside it */
  private copyOf(v: Ins): i32 {
    const [from, copy] = [this.value(v), this.newValue(Ty.I64)];
    const it = this.m.def(new M(Form.RegRm, 0x8b, 8), copy);
    it.regAt = 0;
    it.baseAt = this.m.operand(it, from, How.OrMemory);
    this.emit(it);
    return copy;
  }

  private bytes(count: int, all: i64): void {
    this.emit(new M(Form.Bytes, 0, count)).imm = all;
  }

  private moveStackPointer(i: Ins): void {
    const it = new M(Form.RegRm, 0x8b, 8);
    if (i.op === Op.SpSave) this.m.def(it, this.result(i));
    else this.m.use(it, this.value(i.a));
    const sp = this.stackPointer(it);
    it.regAt = i.op === Op.SpSave ? 0 : sp;
    this.emit(it).baseAt = i.op === Op.SpSave ? sp : 0;
  }

  /** After a wrong guess the next one is found out sooner, if the goal is looked up where a turn brings the number. */
  private aimsAhead(i: Ins, table: i32, b: MBlock): boolean {
    const [m, index, from] = [this.m, i.a, i.a.block];
    if (index.op !== Op.Phi || index.uses > 1 || from.loop === null || from.loop !== i.block.loop || i.block.isCold) return false;
    if (index.known === null || index.known.highU >= u64(b.cases.length)) return false;
    const [distance, goal] = [this.newValue(Ty.I64), this.newValue(Ty.I64)];
    const load = b.hasAddresses ? m.def(new M(Form.RegRm, 0x8b, 8), goal) : m.def(new M(Form.RegRm, 0x63, 8), distance);
    load.regAt = 0;
    load.base = Base.Register;
    load.shift = b.hasAddresses ? 3 : 2;
    load.baseAt = m.operand(load, table, 0);
    load.indexAt = m.operand(load, this.value(index), 0);
    const steps = [load];
    if (!b.hasAddresses) steps.unshift(m.use(m.use(m.def(new M(Form.Add, 0, 8), goal), distance), table));
    if (!b.hasAddresses) steps[0].fl = ARITHMETIC;
    m.above[table] = from;
    this.ahead.set(from, [...steps, ...(this.ahead.get(from) ?? [])]);
    this.emit(m.use(new M(Form.Table, 0, 8), goal));
    return true;
  }

  private end(i: Ins, b: MBlock): void {
    if (i.op === Op.Tail) return this.call(i);
    if (i.op === Op.Branch) {
      const cc = this.flags(i.a, i);
      b.chance = cc >= Holds.Unless ? 1 - i.block.chance : i.block.chance;
      if (cc >= Holds.Unless) b.succ.reverse();
      const it = this.emit(new M(Form.Branch, 0, 0));
      it.x = cc & 15;
      it.fl = (cc & Holds.OrParity) !== 0 ? Mf.ReadsFlags | Mf.OrParity : Mf.ReadsFlags;
    } else if (i.op === Op.Switch) {
      const cases = this.fn.switches[i.y];
      cases.to.forEach((to, k) => {
        while (i64(b.cases.length) <= cases.high[k])
          b.cases.push(i.block.succ.indexOf(i64(b.cases.length) < cases.low[k] ? cases.otherwise : to));
      });
      while (b.cases.length < cases.size) b.cases.push(i.block.succ.indexOf(cases.otherwise));
      const table = this.m.newValue(8, false);
      const where = new M(Form.Lea, 0, 8);
      where.base = Base.Table;
      where.symbol = this.m.tables.push(b) - 1;
      this.m.remake[table] = where;
      this.m.above[table] = i.block;
      b.hasAddresses = !this.m.isStencil && !this.m.isSmall && this.fn.entered * i.block.frequency >= this.world.hot;
      if (this.aimsAhead(i, table, b)) return;
      if (b.hasAddresses) return void this.emit(this.m.use(this.m.use(new M(Form.Table, 0, 8), table), this.value(i.a)));
      this.emit(this.m.use(this.m.use(this.m.def(new M(Form.Table, 0, 8), this.newValue(Ty.I64)), table, How.Apart), this.value(i.a))).fl =
        Mf.SetsFlags;
    } else if (i.op === Op.Ret) {
      const it = new M(Form.Ret, 0, 0);
      this.placeResults(
        i.args.map(v => v.ty),
        (k, r) => void this.m.use(it, this.value(i.args[k]), How.Fixed | r),
      );
      it.fl = this.clearsUpper(i.args);
      if (it.fl !== 0 && this.m.hasVex) this.m.changes = (this.m.changes | VECTORS) >>> 0;
      this.bringBack(it);
      this.emit(it);
    } else {
      const [it, call] = [this.emit(new M(i.op === Op.Jump ? Form.Jump : i.op === Op.Trap ? Form.Trap : Form.End, 0, 0)), i.prev];
      if (i.op !== Op.Unreachable || call?.op !== Op.Call || !isWayOut(call, this.fn.sites[call.y]) || this.clearsUpper([]) !== 0) return;
      it.base = Base.Aside;
      it.symbol = call.x;
      it.disp = noteWayOut(this.m.pieces, call, this.fn.sites[call.y]);
      this.m.pushes ||= this.fn.slots.some(s => s.escapes);
      this.done = call;
    }
  }

  private select(i: Ins): void {
    if (i.op === Op.Result) this.isNeeded[i.a.id] = 1;
    if (i.op === Op.Param || i.op === Op.Result) return;
    if (i.op !== Op.Lanes && this.isMask(i)) return this.bitsOf(i);
    if (i.op <= Op.UMulHi || i.op === Op.FMin || i.op === Op.FMax) {
      if (!i.isInt) return this.float(i);
      if ((i.op === Op.Add || i.op === Op.Or) && this.joinsWords(i)) return;
      if (isSum(i) && (i.op === Op.Add || !this.isFoldableLoad(i.a, i))) return this.add(i);
      const carry = i.op === Op.Sub ? carryIn(i.b) : null;
      if (carry !== null) return this.withCarry(i, i.a, carry);
      if (i.op === Op.Sub && this.withZero(i, i.a, i.b)) return;
      if (i.op === Op.Mul) return this.product(i);
      if (i.op >= Op.MulHi)
        return this.twoRegisters(Form.Rm, i.op === Op.MulHi ? 5 : 4, i.c === i ? this.newValue(i.ty) : this.result(i.c), this.result(i), i);
      if (i.op >= Op.Shl) return this.shiftBy(i);
      if (i.op < Op.Div || i.op > Op.UMod) return this.logic(i);
      const other = this.newValue(i.ty);
      return this.twoRegisters(
        Form.Div,
        i.op === Op.Div || i.op === Op.Mod ? 7 : 6,
        i.op <= Op.UDiv ? this.result(i) : other,
        i.op <= Op.UDiv ? other : this.result(i),
        i,
      );
    }
    switch (i.op) {
      case Op.Neg:
      case Op.Not:
      case Op.FAbs:
        if (!i.isInt) return this.float(i);
        return void this.inPlace(
          Form.Rm,
          0xf7,
          i.op === Op.Neg ? 3 : 2,
          sizeOf(i.ty),
          this.result(i),
          this.value(i.a),
          i.op === Op.Neg ? ARITHMETIC : 0,
        );
      case Op.Clz:
      case Op.Ctz:
      case Op.ClzOrAll:
      case Op.CtzOrAll:
      case Op.Popcnt:
        return this.count(i);
      case Op.Bswap: {
        if (i.a.op === Op.Load && i.a.x === Ty.U16 && i.x === Ty.U16)
          return void this.withNumber(0xc1, 0, 2, this.result(i), this.value(i.a), 8n, ARITHMETIC | Mf.Imm8);
        const swapped = i.x === Ty.U16 ? this.newValue(Ty.I32) : this.result(i);
        this.inPlace(Form.Bswap, 0, 0, sizeOf(i.ty), swapped, this.value(i.a), 0);
        return i.x === Ty.U16 ? void this.withNumber(0xc1, 5, 4, this.result(i), swapped, 16n, ARITHMETIC | Mf.Imm8) : undefined;
      }
      case Op.Cmp:
      case Op.Overflows:
        return this.setCc(i);
      case Op.Select:
        return this.choosesAndAdds(i) ? undefined : this.choose(i);
      case Op.Lookup:
        return this.lookUp(i);
      case Op.Lanes:
        return this.lanes(i);
      case Op.Insn:
        return this.world.fuses[i.x] && i.ty <= Ty.F64 && this.isVex ? this.fuse(i) : this.instruction(i);
      case Op.Load: {
        const it = this.m.def(new M(Form.RegRm, codeOfAccess(i), sizeOf(i.ty)), this.result(i));
        it.regAt = 0;
        return void this.emit(this.addressOf(it, i));
      }
      case Op.Store:
        return this.store(i);
      case Op.Call:
        return this.call(i);
      case Op.Alloca:
        return void (this.emit(this.m.use(this.m.def(new M(Form.Alloca, 0, 8), this.result(i), How.Tied | 1), this.value(i.a))).fl =
          Mf.SetsFlags);
      case Op.SpSave:
      case Op.SpRestore:
        return this.moveStackPointer(i);
      case Op.Atomic:
      case Op.CmpXchg:
        return this.atomic(i);
      case Op.Fence:
        return i.x === 0 ? undefined : this.bytes(3, 0xf0ae0fn);
      case Op.Prefetch:
        if ((i.x & 1) === 1 && this.has(Feature.Prefetchw))
          return void (this.emit(this.addressOf(new M(Form.Rm, Code.X0f | 0x0d, 4), i)).x = 1);
        return void (this.emit(this.addressOf(new M(Form.Rm, Code.X0f | 0x18, 4), i)).x = ((i.x >> 1) + 1) & 3);
    }
    this.convert(i);
  }

  private enter(): M {
    const it = new M(Form.Enter, 0, 0);
    let given = 0;
    for (let i = this.fn.entry.first; i !== null; i = i.next) {
      if (i.op === Op.Param && i.x >= Place.Stack && this.fn.above !== 0)
        throw new Error("an argument on the stack beside what lies above");
      if (i.op !== Op.Param || i.x >= Place.Stack) continue;
      this.m.def(it, this.result(i), How.Fixed | i.x);
      given |= bit(i.x);
    }
    for (let k = 0; k < this.kept.length; k += 2)
      if ((given & bit(this.kept[k])) === 0) this.m.def(it, this.kept[k + 1], How.Fixed | this.kept[k]);
    return it;
  }

  /** What the caller has in the registers that it gets back is a value like any other. */
  private keep(): void {
    const registers = ((keptBy(conventionOf(this.fn)) | keptOperands(this.fn)) & this.m.usable) >>> 0;
    this.m.hasUpper &&= registers < bit(R.X0);
    for (let r = 0; r < 32; r++) {
      if ((registers & bit(r)) === 0) continue;
      const v = this.m.newValue(r < 16 ? 8 : 16, r >= 16);
      let isParam = false;
      for (let i = this.fn.entry.first; i !== null; i = i.next) {
        if (i.op !== Op.Param || i.x !== r) continue;
        this.valueOf[i.id] = v;
        isParam = true;
      }
      if (!isParam) this.m.kept[v] = r;
      this.kept.push(r, v);
    }
  }

  run(): Machine {
    const [fn, m] = [this.fn, this.m];
    m.movesStack = (fn.flags & C.FN_ALLOCA) !== 0;
    m.comesBack = (fn.flags & C.FN_TWICE) !== 0;
    m.hasUpper = m.hasVex && this.has(Feature.Avx512) && this.has(Feature.Avx512bw) && this.has(Feature.Avx512dq);
    for (const it of fn.floating)
      if (it !== null && it.op === Op.Slot && it.uses > 0 && fn.slots[it.x].incoming < 0)
        m.alignment = Math.max(m.alignment, fn.slots[it.x].align);
    if (fn.above !== 0 && (m.movesStack || m.alignment > 16 || (fn.flags & C.FN_FRAME) !== 0))
      throw new Error("a frame pointer beside what lies above");
    if (m.movesStack && m.alignment > 16) throw new Refused("alignment beside alloca");
    m.hasFramePointer = m.movesStack || m.alignment > 16 || (fn.flags & C.FN_FRAME) !== 0;
    if (m.hasFramePointer) m.usable = (m.usable & ~bit(R.Bp)) >>> 0;
    if (fn.isStencil && isStrand(this.world.stands[fn.symbol]))
      m.usable = (m.usable & usableIn(fn, isPlait(this.world.stands[fn.symbol]))) >>> 0;
    m.beginsAligned = fn.isStencil && isPlait(this.world.stands[fn.symbol]);
    m.numberFrom = numberFrom(this.world.stands[fn.symbol]);
    m.mayFault = fn.isStencil && mayFault(this.world.stands[fn.symbol]);
    this.keep();
    m.blocks = fn.blocks.map(b => new MBlock(b.order, b, b.frequency, b.isCold));
    const of = (b: Block): MBlock => m.blocks[b.order];
    for (const b of fn.blocks) of(b).isWide = b.wideFrom !== null;
    m.hasWide = fn.answer !== 0;
    for (const b of fn.blocks) of(b).params = b.phis.map(phi => this.result(phi));
    for (const b of fn.blocks) {
      of(b).succ = b.succ.map(of);
      of(b).pred = b.pred.map(of);
      of(b).brought = b.pred.map((from, k) => {
        this.block = from;
        return b.phis.map(phi => this.value(phi.args[k]));
      });
    }
    for (let k = fn.blocks.length - 1; k >= 0; k--) {
      const code: M[] = [];
      this.block = fn.blocks[k];
      for (let i = this.block.last; i !== null; i = i.prev) {
        if (i.next === null) {
          this.end(i, m.blocks[k]);
          if (leavesWide(this.block)) this.clearUpper();
        } else if (this.putOff.has(i) || (i === this.done && (i.op !== Op.Load || this.isNeeded[i.id] === 0))) continue;
        else if (this.isNeeded[i.id] === 1 || !i.isIdle || (i.op <= Op.UMulHi && i.c !== i && this.isNeeded[i.c.id] === 1)) this.select(i);
        while (this.out.length > 0) code.push(this.out.pop()!);
      }
      code.push(...(this.ahead.get(this.block) ?? []));
      if (k === 0) code.push(this.enter());
      code.reverse();
      m.blocks[k].code = code;
    }
    for (let i = fn.entry.first; i !== null; i = i.next)
      if (i.op === Op.Param && (i.fl & Fl.Fixed) !== 0) m.remake[this.result(i)] = this.recipeFor(fn.const(i.ty, i.imm));
    return m;
  }
}

export const select = (world: World, fn: Fn): Machine => new Selector(world, fn).run();
