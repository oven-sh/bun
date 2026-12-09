// Chooses instructions, from the last to the first.
import { i64, int } from "dough";
import * as C from "../../all.ts";
import { Place } from "../build.ts";
import { BARE, conventionAt, conventionOf, Hole, NARROWS } from "../holes.ts";
import { Block, Fl, Fn, Ins, Op, Site, sizeOf, Ty } from "../ir.ts";
import { Shape } from "../lanes.ts";
import { Base, bit, Form, How, M, Machine, MBlock, Mf } from "../machine.ts";
import { isPlait } from "../plaits.ts";
import { keptIn } from "../prepare.ts";
import { BRAID, isStrand, keptOperands, mayFault, numberFrom, Strand, strandOf, usableIn } from "../spools.ts";
import { Refused } from "../variables.ts";
import type { World } from "../world.ts";
import { IS_LONG } from "./address.ts";
import { Arithmetic } from "./arithmetic.ts";
import { canBeAside, CONTEXT, IS_FAR, isContext } from "./aside.ts";
import { isInRows, Q, rowsIn } from "./neon.ts";
import { Access, Around, FAR, FIRST_VECTOR, numberOf, Piece, PREFETCH, realOf, wide, X } from "./words.ts";

const SCRATCH_VECTOR = 250;
/** v8 to v15, of which callers get a half back */
const UNTOUCHED = 0xff00;

class Selector extends Arithmetic {
  /** What a return has to bring back: registers and values in turns. */
  private readonly owed: i32[] = [];

  private nextRow = 0;
  private forStores = 8;
  private readonly passedOn = new Map<Ins, int>();

  private resultsOf(i: Ins, types: Ty[]): i32[] {
    if (i.ty !== Ty.Void) return [this.result(i)];
    const all = types.map(() => 0);
    for (let k = i.next; k !== null && k.op === Op.Result; k = k.next) all[k.x] = this.result(k);
    return all.map((v, k) => (v === 0 ? this.newValue(types[k]) : v));
  }

  private placeResults(types: Ty[], each: (k: int, r: int) => void): void {
    let [integers, vectors] = [0, FIRST_VECTOR];
    types.forEach((ty, k) => each(k, ty <= Ty.I64 ? integers++ : vectors++));
  }

  private bringBack(it: M): void {
    for (let k = 0; k < this.owed.length; k += 2) {
      let isTaken = false;
      for (let n = 0; n < it.count; n++) isTaken ||= (this.m.how[it.at + n] & 63) === (How.Fixed | this.owed[k]);
      if (!isTaken) this.m.use(it, this.owed[k + 1], How.Fixed | this.owed[k]);
    }
  }

  /** `code`: others pass the same, `x`: how many operands are where they have to be, `disp`: the kind, and the registers that have to be saved. */
  private callAside(i: Ins, site: Site, it: M, changed: u32): void {
    const m = this.m;
    for (const v of this.resultsOf(i, site.results)) m.def(it, v);
    i.args.forEach((v, k) => void (isContext(site, k) || m.use(it, this.value(v), How.OrMemory)));
    i.args.forEach((v, k) => void (isContext(site, k) && m.use(it, this.value(v), How.Fixed | CONTEXT).x++));
    it.disp = (it.count - it.defs - it.x) | (it.defs << 3) | (it.base === Base.Word ? IS_FAR : 0) | ((changed & 0xffff) << 8);
    it.base = Base.Aside;
    it.clobbers = (changed & m.file.vectors) >>> 0;
    it.fl = Mf.SetsFlags;
    m.changes = (m.changes | it.clobbers) >>> 0;
    this.emit(it);
  }

  private call(i: Ins): void {
    const [m, site] = [this.m, this.fn.sites[i.y]];
    const it = new M(i.op === Op.Call ? Form.Call : Form.Tail, 0, 8);
    if ((i.fl & Fl.Direct) !== 0 || i.a.op === Op.Imported) {
      it.base = (i.fl & (Fl.Direct | Fl.ThroughWord)) === Fl.Direct ? Base.Symbol : Base.Word;
      it.symbol = (i.fl & Fl.Direct) !== 0 ? i.x : i.a.x;
    }
    const strand = (i.fl & Fl.Direct) !== 0 ? strandOf(this.world.stands[i.x]) : Strand.Function;
    const known = it.base === Base.Symbol && site.convention < BRAID ? this.world.clobbers[i.x] : -1;
    const changed = known >= 0 ? known : ~keptIn(this.fn, conventionAt(this.fn, site)) >>> 0;
    const isShared = !m.isStencil && (it.base === Base.Word || (it.base === Base.Symbol && this.world.isCalledWidely[i.x]));
    if (i.block.isCold && it.base !== Base.None && canBeAside(i, site, isShared && !m.comesBack)) {
      it.code = isShared ? 1 : 0;
      return this.callAside(i, site, it, changed);
    }
    m.outgoing = Math.max(m.outgoing, site.stack);
    i.args.forEach((v, k) => {
      if ((site.places[k] & (Place.Stack | Place.Copy)) !== Place.Stack) return;
      const [it, r] = [new M(Form.Rm, Access.Plain, v.isInt ? 8 : sizeOf(v.ty)), this.orZero(v)];
      if (r !== 0) it.regAt = m.operand(it, r, 0);
      it.x = C.A64_STORES[v.isInt ? Ty.I64 : v.ty] | 0;
      it.base = Base.Outgoing;
      this.emit(it).disp = site.places[k] >>> 12;
    });
    if (i.op === Op.Call) {
      const results = this.resultsOf(i, site.results);
      this.placeResults(site.results, (k, r) => void m.def(it, results[k], How.Fixed | r));
    }
    i.args.forEach(
      (v, k) => void (site.places[k] < Place.Stack && v.op !== Op.Undef && m.use(it, this.value(v), How.Fixed | (site.places[k] & 31))),
    );
    if (strand === Strand.Back) {
      [it.form, it.base] = [Form.Ret, Base.None];
      return void this.emit(it);
    }
    if ((i.fl & Fl.Direct) !== 0 && i.imm !== 0n) [it.base, it.symbol] = [Base.Hole, int(i.imm)];
    if (it.base === Base.None) it.baseAt = m.operand(it, this.value(i.a), 0);
    it.clobbers = changed;
    // There has to be room for where it goes.
    if (it.base === Base.None) it.clobbers = (it.clobbers | bit(8)) >>> 0;
    this.placeResults(site.results, (_, r) => void (it.clobbers = (it.clobbers | bit(r)) >>> 0));
    m.changes = (m.changes | it.clobbers) >>> 0;
    if (i.op === Op.Tail) it.clobbers = 0;
    it.fl = Mf.SetsFlags | (i.op === Op.Call && (i.fl & Fl.NoReturn) !== 0 && i.next!.op === Op.Unreachable ? Mf.LeadsOut : 0);
    if (i.op === Op.Tail && site.convention === BARE) it.fl |= Mf.Closes;
    if (i.op === Op.Tail) this.bringBack(it);
    if (strand > Strand.Aside) this.moveFrame(strand === Strand.Deeper);
    this.emit(it);
  }

  /** The address to return to lies lowest. */
  private moveFrame(opens: boolean): void {
    const keep = (): void => void this.word((opens ? C.A64_STORES : C.A64_LOADS)[Ty.I64] | X.Link, -1, 0);
    if (!opens) keep();
    const it = this.word((opens ? C.SUB_IMM : C.ADD_IMM) | wide(Ty.I64), 0, 0);
    it.inImm = 1 + 3 * Hole.Shifted + Piece.Frame * NARROWS;
    it.imm = 8n;
    if (opens) keep();
  }

  private takesScratch(pattern: u32): boolean {
    const [words, text] = [this.world.link.patterns.words, this.world.link.patterns.texts.room];
    for (let at = words[pattern]; at + 1 < words[pattern + 1]; at++) if (text[at] === C.HOLE && text[at + 1] === SCRATCH_VECTOR) return true;
    return false;
  }

  /** `bounds` is as for x86-64. An address is always in a register. */
  private instruction(i: Ins): void {
    const m = this.m;
    const words = this.world.link.patterns.words;
    const count = words[i.x + 3] & 0xffff;
    const types = i.ty === Ty.Void ? (count === 0 ? [] : this.fn.sites[i.y].results.slice()) : [i.ty];
    const results = count === 0 ? [] : this.resultsOf(i, types);
    const howOf = (k: int): u32 => words[i.x + C.WORDS_OF_PATTERN + k];
    const isTied = (k: int): boolean => k < i.args.length && (howOf(count + k) & C.H_CONTINUES) !== 0;
    const constraint = (how: u32): u16 => {
      if ((how & 255) !== C.H_ANY && numberOf(how & 255) < 0) throw new Refused("a register that is not given out");
      return ((how & 255) === C.H_ANY ? 0 : How.Fixed | numberOf(how & 255)) | ((how & C.H_APART) !== 0 ? How.Apart : 0);
    };
    const it = new M(Form.Insn, 0, 0);
    const firstUse = count + (this.takesScratch(i.x) ? 1 : 0);
    const bounds: i32[] = [firstUse > count ? count : -1, -1];
    results.forEach((v, k) => {
      m.def(it, v, isTied(k) ? How.Tied | (firstUse + k) : constraint(howOf(k)));
      bounds.push(C.B_REGISTER, types[k], k, -1, 0, 0, 0, 0);
    });
    if (firstUse > count) m.def(it, this.newValue(Ty.V128), How.Apart);
    i.args.forEach((v, k) => {
      const how = howOf(count + k);
      if ((how & C.H_NUMBER) !== 0 && v.isConst) return void bounds.push(C.B_NUMBER, v.ty, -1, -1, 0, 0, int(v.imm >> 32n), int(v.imm & 0xffffffffn) | 0);
      if ((how & (C.H_NUMBER | C.H_OR_REGISTER)) === C.H_NUMBER) throw new Refused("an operand has to be constant");
      const at = m.operand(it, this.value(v), constraint(how));
      bounds.push((how & C.H_MEMORY) !== 0 ? C.B_MEMORY : C.B_REGISTER, v.ty, isTied(k) ? k : at, -1, 0, 0, 0, 0);
    });
    it.x = i.x;
    it.symbol = m.bounds.length;
    it.disp = count + i.args.length;
    it.mask = ((words[i.x + 5] & UNTOUCHED) !== 0 ? Around.Halves : 0) | ((words[i.x + 4] >>> X.Frame) & 3 ? Around.Link : 0);
    for (let r = 0; r < FIRST_VECTOR; r++) if ((words[i.x + 4] & (1 << realOf(r))) !== 0) it.clobbers = (it.clobbers | bit(r)) >>> 0;
    it.clobbers = (it.clobbers | (words[i.x + 5] << FIRST_VECTOR)) >>> 0;
    if (m.isStencil && words[i.x + 5] >>> 16 !== 0) throw new Refused("a register of others");
    m.hasUpper &&= words[i.x + 5] >>> 16 === 0;
    it.fl = Mf.SetsFlags;
    m.bounds.push(...bounds);
    if (words[i.x] !== words[i.x + 1] || it.count > 0) this.emit(it);
  }

  private table(i: Ins, b: MBlock): void {
    const cases = this.fn.switches[i.y];
    cases.to.forEach((to, k) => {
      while (i64(b.cases.length) <= cases.high[k])
        b.cases.push(i.block.succ.indexOf(i64(b.cases.length) < cases.low[k] ? cases.otherwise : to));
    });
    while (b.cases.length < cases.size) b.cases.push(i.block.succ.indexOf(cases.otherwise));
    const table = this.m.newValue(8, false);
    this.m.remake[table] = this.at(Form.Lea, 0, 8, Base.Table, this.m.tables.push(b) - 1, 0n);
    this.m.above[table] = i.block;
    this.emit(this.m.use(this.m.use(new M(Form.Table, 0, 8), table), this.value(i.a)));
  }

  private end(i: Ins, b: MBlock): void {
    if (i.op === Op.Tail) return this.call(i);
    if (i.op === Op.Switch) return this.table(i, b);
    if (i.op === Op.Branch) {
      b.chance = i.block.chance;
      return this.branch(i.a);
    }
    const it = new M(i.op === Op.Ret ? Form.Ret : i.op === Op.Jump ? Form.Jump : i.op === Op.Trap ? Form.Trap : Form.End, 0, 0);
    if (i.op === Op.Ret) {
      this.placeResults(
        i.args.map(v => v.ty),
        (k, r) => void this.m.use(it, this.value(i.args[k]), How.Fixed | r),
      );
      this.bringBack(it);
    }
    this.emit(it);
  }

  /** Stores take the last of the registers that can be named, and so does what passes rows on to them. */
  private firstFor(i: Ins, many: int): int {
    if (!i.writes && this.passedOn.has(i)) return this.passedOn.get(i)!;
    if (!i.writes) return (this.nextRow = (this.nextRow + many > this.forStores ? 0 : this.nextRow) + many) - many;
    const from = i.args.find((v, k) => v.op === Op.Result && v.x === k && isInRows(v.a))?.a ?? i;
    const first = 8 - Math.max(many, rowsIn(from.x));
    this.passedOn.set(from, first);
    this.forStores = Math.min(this.forStores, first);
    return first;
  }

  private rows(i: Ins): void {
    const many = rowsIn(i.x);
    const [it, first] = [new M(Form.Rm, Access.Rows, many * ((i.x & Q) !== 0 ? 16 : 8)), FIRST_VECTOR + this.firstFor(i, many)];
    if (i.writes) i.args.forEach((v, k) => void this.m.use(it, this.value(v), How.Fixed | (first + k)));
    else this.resultsOf(i, new Array<Ty>(many).fill(Ty.V128)).forEach((v, k) => void this.m.def(it, v, How.Fixed | (first + k)));
    it.regAt = 0;
    this.access(it, i.x, i.a, i.imm);
  }

  private lanes(i: Ins): void {
    if (isInRows(i)) return this.rows(i);
    if ((i.y & Shape.Tied) === 0) return void this.word(i.x, this.result(i), this.orZero(i.a), i.n > 1 ? this.value(i.b) : -1);
    const it = this.m.use(this.m.def(new M(Form.RegRm, 0, 8), this.result(i), How.Tied | 1), this.value(i.a));
    const n = this.orZero(i.b);
    it.regAt = 0;
    if (n > 0) it.baseAt = this.m.operand(it, n, 0);
    if (i.n > 2) it.indexAt = this.m.operand(it, this.value(i.c), 0);
    this.emit(it).x = i.x | (n === 0 ? X.Zero << 5 : 0);
  }

  private prefetch(i: Ins): void {
    const [it, level] = [new M(Form.Rm, Access.Plain, 8), i.x >> 1];
    this.access(it, PREFETCH | ((i.x & 1) << 4) | (level === 3 ? 1 : level << 1), i.a, i.imm);
    it.fl = Mf.Partly;
  }

  private select(i: Ins): void {
    if (i.op === Op.Result) this.isNeeded[i.a.id] = 1;
    if (i.op === Op.Param || i.op === Op.Result) return;
    if (i.op <= Op.UMulHi || i.op === Op.FMin || i.op === Op.FMax) {
      if (!i.isInt) return this.float(i);
      if (this.isChain(i)) return this.setCc(i);
      if ((i.op === Op.Add || i.op === Op.Or) && this.joinsWords(i)) return;
      if (i.op === Op.Add) return this.add(i);
      if (i.op === Op.Sub) return this.subtract(i);
      if (i.op === Op.Mul) return this.product(i);
      if (i.op >= Op.MulHi) return this.highHalf(i);
      return i.op >= Op.Shl ? this.shiftBy(i) : i.op >= Op.And ? this.logic(i) : this.divide(i);
    }
    switch (i.op) {
      case Op.Neg:
      case Op.Not:
      case Op.FAbs:
        return i.isInt ? this.opposite(i) : this.float(i);
      case Op.Clz:
      case Op.Ctz:
      case Op.ClzOrAll:
      case Op.CtzOrAll:
      case Op.Popcnt:
        return this.count(i);
      case Op.Bswap:
        return this.swapBytes(i);
      case Op.Cmp:
      case Op.Overflows:
        return this.setCc(i);
      case Op.Select:
        return this.choose(i);
      case Op.Lookup:
        return this.lookUp(i);
      case Op.Lanes:
        return this.lanes(i);
      case Op.Insn:
        return this.instruction(i);
      case Op.Load:
        return this.fetch(i);
      case Op.Store:
        return this.store(i);
      case Op.Call:
        return this.call(i);
      case Op.Alloca:
        return void (this.emit(this.m.use(this.m.def(new M(Form.Alloca, 0, 8), this.result(i)), this.value(i.a))).fl = Mf.SetsFlags);
      case Op.SpSave:
        return void this.word(C.ADD_IMM | wide(Ty.I64), this.result(i), 0);
      case Op.SpRestore:
        return void this.word(C.ADD_IMM | wide(Ty.I64), 0, this.value(i.a));
      case Op.Atomic:
      case Op.CmpXchg:
        return this.atomic(i);
      case Op.Fence:
        return i.x === 0 ? undefined : void (this.word(0xd5033ba0 | X.Zero, -1, -1).fl = Mf.Locks);
      case Op.Prefetch:
        return this.prefetch(i);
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
    for (let k = 0; k < this.owed.length; k += 2)
      if ((given & bit(this.owed[k])) === 0) this.m.def(it, this.owed[k + 1], How.Fixed | this.owed[k]);
    return it;
  }

  /** What the caller has in the registers that it gets back is a value like any other. */
  private keep(): void {
    const registers = ((keptIn(this.fn, conventionOf(this.fn)) | keptOperands(this.fn)) & this.m.usable) >>> 0;
    this.m.hasUpper = registers < bit(FIRST_VECTOR) || this.m.isStencil;
    for (let r = 0; r < 32; r++) {
      if ((registers & bit(r)) === 0) continue;
      const v = this.m.newValue(r < FIRST_VECTOR ? 8 : 16, r >= FIRST_VECTOR);
      let isParam = false;
      for (let i = this.fn.entry.first; i !== null; i = i.next) {
        if (i.op !== Op.Param || i.x !== r) continue;
        this.valueOf[i.id] = v;
        isParam = true;
      }
      if (!isParam) this.m.kept[v] = r;
      this.owed.push(r, v);
    }
  }

  run(): Machine {
    const [fn, m] = [this.fn, this.m];
    m.movesStack = (fn.flags & C.FN_ALLOCA) !== 0;
    m.comesBack = (fn.flags & C.FN_TWICE) !== 0;
    for (const it of fn.floating)
      if (it !== null && it.op === Op.Slot && it.uses > 0 && fn.slots[it.x].incoming < 0)
        m.alignment = Math.max(m.alignment, fn.slots[it.x].align);
    if (m.movesStack && m.alignment > 16) throw new Refused("alignment beside alloca");
    m.hasFramePointer = m.movesStack || m.alignment > 16 || (fn.flags & C.FN_FRAME) !== 0;
    if (fn.above !== 0 && m.hasFramePointer) throw new Error("a pointer to the frame beside what lies above");
    const standing = this.world.stands[fn.symbol];
    if (fn.isStencil && isStrand(standing)) m.usable = (m.usable & usableIn(fn, isPlait(standing))) >>> 0;
    if (fn.isStencil && (isPlait(standing) || !isStrand(standing))) m.usable = (m.usable & ~bit(FAR)) >>> 0;
    m.beginsAligned = fn.isStencil && isPlait(standing);
    m.numberFrom = numberFrom(standing);
    m.mayFault = fn.isStencil && mayFault(standing);
    this.keep();
    m.blocks = fn.blocks.map(b => new MBlock(b.order, b, b.frequency, b.isCold));
    const of = (b: Block): MBlock => m.blocks[b.order];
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
      this.forStores = 8;
      for (let i = this.block.last; i !== null; i = i.prev) {
        if (i.next === null) this.end(i, m.blocks[k]);
        else if (this.isNeeded[i.id] === 1 || !i.isIdle) this.select(i);
        while (this.out.length > 0) code.push(this.out.pop()!);
      }
      if (k === 0) code.push(this.enter());
      code.reverse();
      m.blocks[k].code = code;
    }
    return m;
  }
}

export function select(world: World, fn: Fn): Machine {
  for (const b of fn.blocks) {
    const c = b.end.a;
    if (c.op === Op.Overflows && c.x === Op.Mul && c.c !== c && c.c.ty === Ty.I32) c.c.x = IS_LONG;
  }
  return new Selector(world, fn).run();
}
