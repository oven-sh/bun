"use dough";
import { Bytecode, Gap, GiveUp, Interpreter, Known, State, Unit, Work } from "./futamura-parts.ts";
import { Part, Range, Val, Values, fold } from "./futamura-values.ts";
import { B, Block, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { TK, Type } from "./types.ts";

const MOST_CELLS = 40;
const MOST_REGISTERS = 80;

/** They check their arguments, or the prover can tell that this has been done. */
const PRIMITIVES = "tail atLeast bytesOf bytesOfUnits ctz64 clz32 sqrt load16 load32 load64 store16 store32 store64".split(" ");

/** Goes through blocks of the interpreter, and writes what cannot be done yet. */
export abstract class Steps extends Values {
  s = new State();
  unit: Unit | null = null;
  readonly work: Work[] = [];
  readonly lasting = new Map<Var, Val>();
  readonly homes = new Map<Var, Var>();
  readonly registerHomes = new Map<number, Var>();
  readonly cellHomes = new Map<number, Var>();
  readonly assigned = new Set<number>();
  readonly pushed = new Set<number>();
  /** How the registers and the stack are reached. */
  readonly samples = new Map<Part, Place>();
  /** Something has been learned that makes what is written wrong. */
  isOutdated = false;
  private registersStay = false;
  private readonly variable = new Set<number>();

  constructor(
    p: Program,
    readonly t: Interpreter,
    readonly code: Bytecode,
  ) {
    super(p, t.fn, t.fn.name);
  }

  ranges(): View<Map<Var, Range>> {
    return this.s.ranges;
  }

  // ── variables ──

  homeIn<K>(all: Map<K, Var>, key: K, type: Type): Var {
    let home = all.get(key);
    if (home === undefined) all.set(key, (home = this.temp(type)));
    return home;
  }

  home(v: Var): Var {
    const home = this.homeIn(this.homes, v, v.type);
    home.zeroed = v.zeroed;
    return home;
  }

  /** It has no value that could be passed on. */
  isSolid(v: Var): boolean {
    return v.isPinned || v.zeroed || !this.ts.isCopy(v.type) || (v.type.kind === TK.Struct && v.defs !== 1);
  }

  read(home: Var): Val {
    return new Val(this.pure(Op.Mov, B.Add, home.type, home, null));
  }

  private isLibrary(): boolean {
    return (this.origin.module ?? this.like.module).isLib;
  }

  get(v: Var): Val {
    if (v.kind === VK.Const || v.kind === VK.Global) return new Val(v);
    if (v.type.isSingleton()) return new Val(this.only(v.type).v);
    if (this.isSolid(v)) return new Val(this.home(v));
    let x = this.s.env.get(v) ?? this.lasting.get(v);
    if (x === undefined) {
      this.s.env.set(v, (x = this.read(this.home(v))));
      this.s.homed.add(v);
    }
    const r = x.v.type.kind !== TK.Int || x.isConst() || this.isLibrary() ? null : this.span(x);
    return r !== null && r.lo === r.hi ? this.constant(r.lo, v.type) : x;
  }

  set(v: Var, x: Val): void {
    if (this.isSolid(v)) return this.mov(this.home(v), this.typed(x, v.type));
    if (this.unit!.pc === -2 && this.t.partOf(v) !== Part.None) x.part = this.t.partOf(v);
    this.s.env.set(v, x);
    this.s.homed.delete(v);
  }

  typed(x: Val, t: Type): Var {
    if (this.ts.isSubtype(x.v.type, t) || x.v.type.kind !== TK.Int) return x.v;
    const ins = this.emit(Op.Conv, t, x.v, null);
    ins.checked = true;
    return ins.dst!;
  }

  private use(v: Var): Var {
    const x = this.get(v);
    if (x.part === Part.Registers) this.leaveRegisters();
    if (x.part === Part.Stack) this.flush();
    return this.typed(x, v.type);
  }

  private step(like: Proj, index: Var | null): Proj {
    return new Proj(like.kind, like.field, index, like.from, like.type);
  }

  private copy(ins: Ins): Ins {
    if (ins.handler !== null) throw new GiveUp("exceptions are caught");
    const c = ins.clone();
    c.module = ins.module ?? this.like.module;
    c.impossible = false;
    const compares = ins.op === Op.Bin && ins.sub >= B.Lt;
    if (ins.a !== null) c.a = compares ? this.get(ins.a).v : this.use(ins.a);
    if (ins.b !== null) c.b = compares ? this.get(ins.b).v : this.use(ins.b);
    c.args = ins.args.map(a => this.use(a));
    const place = ins.place;
    if (place !== null)
      c.place = new Place(
        this.get(place.base).v,
        place.deref,
        place.projs.map(s => this.step(s, s.index === null ? null : this.get(s.index).v)),
        place.type,
      );
    const dst = ins.dst;
    if (dst !== null) c.dst = this.isSolid(dst) ? this.home(dst) : this.temp(dst.type);
    this.cur.ins.push(c);
    if (dst !== null && !this.isSolid(dst)) this.set(dst, new Val(c.dst!));
    return c;
  }

  // ── the registers and the stack ──

  known(x: Val, shift: number): Known {
    if (x.isConst()) return new Known(x.num(), false, x.isData || !this.code.isResumed(x.num()), null);
    return x.base === this.s.frame ? new Known(x.offset - shift, true, false, null) : new Known(NaN, false, false, x.choices);
  }

  valueOf(k: Known, type: Type): Val {
    const x = k.isRelative ? this.plus(this.s.frame!, k.n) : this.constant(k.n, type);
    x.isData = k.isData;
    return x;
  }

  element(op: Op, part: Part, index: Var, value: Var | null): Ins {
    const like = this.samples.get(part)!;
    const ins = this.emit(op, value === null ? like.type : null, value, null);
    ins.place = new Place(like.base, like.deref, [this.step(like.projs[0], index)], like.type);
    return ins;
  }

  cell(at: number): Val {
    const k = this.s.cells.get(at)!;
    const type = this.samples.get(Part.Stack)!.type;
    if (!isNaN(k.n)) return this.valueOf(k, type);
    const x = this.read(this.homeIn(this.cellHomes, at, type));
    x.choices = k.choices;
    x.isFromStack = k.choices === null;
    return x;
  }

  flush(): void {
    for (const [at, k] of this.s.cells) {
      const index = this.s.frame === null ? this.number(at).v : this.plus(this.s.frame, at).v;
      this.element(Op.Store, Part.Stack, index, this.typed(this.cell(at), this.samples.get(Part.Stack)!.type));
      for (const n of k.possible()) this.pushed.add(n);
    }
    this.s.cells.clear();
  }

  private onStack(ins: Ins, index: Val): void {
    const frame = index.isConst() ? null : index.base;
    const at = index.isConst() ? index.num() : index.offset;
    if (frame !== this.s.frame) this.flush();
    if (ins.op === Op.Load && this.s.cells.has(at)) return this.set(ins.dst!, this.cell(at));
    if (ins.op === Op.Load) {
      this.copy(ins);
      this.get(ins.dst!).isFromStack = true;
      return;
    }
    const x = this.get(ins.a!);
    if (frame !== this.s.frame) this.settleRegisters(false);
    this.s.frame = frame;
    const k = this.known(x, 0);
    if (at < 0 || at >= MOST_CELLS) {
      for (const n of k.possible()) this.pushed.add(n);
      return void this.copy(ins);
    }
    if (isNaN(k.n)) this.mov(this.homeIn(this.cellHomes, at, ins.place!.type), this.use(ins.a!));
    this.s.cells.set(at, k);
  }

  private leaveRegisters(): void {
    this.isOutdated ||= !this.registersStay;
    this.registersStay = true;
  }

  /** Puts in their homes those that are no constants, or all. */
  settleRegisters(all: boolean): void {
    for (const [r, x] of [...this.s.registers]) {
      if (!all && x.isConst()) continue;
      this.mov(this.registerHomes.get(r)!, this.typed(x, this.registerHomes.get(r)!.type));
      this.s.registers.delete(r);
    }
  }

  private inRegister(ins: Ins, r: number): void {
    const home = this.homeIn(this.registerHomes, r, ins.place!.type);
    if (this.registerHomes.size > MOST_REGISTERS) this.leaveRegisters();
    if (ins.op === Op.Load) return this.set(ins.dst!, this.s.registers.get(r) ?? this.read(home));
    const x = this.get(ins.a!);
    this.assigned.add(r);
    this.s.registers.delete(r);
    if (isNaN(this.known(x, 0).n)) return this.mov(home, this.use(ins.a!));
    const kept = x.isConst() ? new Val(x.v) : x;
    kept.isData = x.isConst();
    this.s.registers.set(r, kept);
  }

  /** Goes on in a new block. */
  exchange(seen: number, stores: boolean, loads: boolean): void {
    if (this.registersStay) return;
    const gap = new Gap(this.block(this.cur.cold), this.s.copy(), this.t.head, -1);
    gap.seen = seen;
    gap.stores = stores;
    gap.loads = loads;
    this.unit!.gaps.push(gap);
    this.jump(gap.block);
    this.cur = gap.block;
    const next = this.block(this.cur.cold);
    this.jump(next);
    this.cur = next;
    if (loads) this.s.registers.clear();
  }

  private fromCode(ins: Ins, index: Val): void {
    const words = this.code.words;
    const isFixed = (i: number): boolean => i >= 0 && i < words.length && !this.variable.has(i);
    if (ins.op === Op.Store) {
      if (!index.isConst()) throw new GiveUp("the code changes");
      this.isOutdated ||= !this.variable.has(index.num());
      this.variable.add(index.num());
      return void this.copy(ins);
    }
    if (index.isConst() && isFixed(index.num())) return this.set(ins.dst!, this.constant(words[index.num() as int], ins.dst!.type));
    const c = this.copy(ins);
    const root = index.table?.root ?? index.base;
    if (index.isConst() || !this.domain(root).isSmall()) return;
    const of = (x: number): number => index.table?.at(x) ?? x + index.offset;
    c.isStable = true;
    this.domain(root).each(x => void (c.isStable &&= isFixed(of(x))));
    if (c.isStable)
      this.set(
        ins.dst!,
        this.tabulated(c.dst!, root, x => words[of(x) as int]),
      );
  }

  private access(ins: Ins): void {
    const place = ins.place!;
    if ((ins.op === Op.Addr || ins.op === Op.Borrow) && !ins.dst!.isUsed) return;
    const base = this.get(place.base);
    const isPlain = place.isVar() && place.base.kind !== VK.Global && !this.isSolid(place.base);
    if (isPlain && ins.op === Op.Load) return this.set(ins.dst!, base);
    if (isPlain && ins.op === Op.Store) return this.set(place.base, this.get(ins.a!));
    const part = place.base.kind === VK.Global ? this.t.partOf(place.base) : base.part;
    const isElement = (ins.op === Op.Load || ins.op === Op.Store) && place.projs.length === 1 && place.projs[0].kind === PK.Index;
    if (ins.op === Op.Len && part === Part.Code) return this.set(ins.dst!, this.constant(this.code.words.length, ins.dst!.type));
    if (ins.op === Op.Len) {
      const c = this.copy(ins);
      c.isStable = place.type.kind === TK.Fixed;
      return void this.born.set(c.dst!, new Range(base.least, c.dst!.type.hi, null));
    }
    if (part === Part.None || (part !== Part.Code && this.unit!.pc === -2)) return void this.copy(ins);
    if (!isElement) throw new GiveUp("an array is lent");
    const index = this.get(place.projs[0].index!);
    if (part === Part.Code) return this.fromCode(ins, index);
    if (!this.samples.has(part)) this.samples.set(part, new Place(base.v, place.deref, place.projs.slice(), place.type));
    if (part === Part.Stack) return this.onStack(ins, index);
    if (!index.isConst()) this.leaveRegisters();
    if (this.registersStay) this.copy(ins);
    else this.inRegister(ins, index.num());
  }

  // ── instructions ──

  private conversion(ins: Ins): void {
    const x = this.get(ins.a!);
    const from = x.v.type;
    const to = ins.dst!.type;
    if (from.kind === TK.Int && to.kind === TK.Int) {
      if (this.ts.isSubtype(from, to) || (x.base === this.s.frame && !ins.wraps)) return this.set(ins.dst!, x);
      const size = to.hi - to.lo + 1;
      if (ins.wraps && x.isConst()) return this.set(ins.dst!, this.constant(((((x.num() - to.lo) % size) + size) % size) + to.lo, to));
      const c = this.copy(ins);
      c.checked = !ins.wraps;
      c.isStable = this.span(x).lo >= to.lo && this.span(x).hi <= to.hi;
      if (c.checked) this.sameAs(this.get(ins.dst!), x, 0);
      return;
    }
    if (x.isConst() && to.kind === TK.Bool) return this.set(ins.dst!, x);
    const narrows = (from.kind === TK.Union || (from.kind >= TK.Str && from.kind <= TK.Class)) && !this.ts.isSubtype(from, to);
    this.copy(ins).checked ||= narrows && !to.has(TK.Iface) && !to.has(TK.Fn) && to.kind !== TK.Box;
  }

  private arithmetic(ins: Ins): void {
    const x = this.get(ins.a!);
    const y = ins.b === null ? x : this.get(ins.b);
    const n = x.isConst() && y.isConst() ? fold(ins.sub, x.num(), y.num()) : NaN;
    if (Number.isSafeInteger(n)) {
      const folded = this.constant(n, ins.dst!.type);
      folded.isData = x.isData || y.isData;
      return this.set(ins.dst!, folded);
    }
    if (x.base === this.s.frame && y.isConst() && ins.sub <= B.Sub)
      return this.set(ins.dst!, this.plus(x.base, fold(ins.sub, x.offset, y.num())));
    const c = this.copy(ins);
    if (this.isLibrary() || this.isSolid(ins.dst!)) return;
    if (ins.sub === B.Not) this.set(ins.dst!, this.negated(c.dst!, x));
    else if (x.v.type.kind === TK.Int && y.v.type.kind === TK.Int) this.set(ins.dst!, this.computed(c.dst!, ins.sub, x, y));
  }

  instruction(ins: Ins): void {
    if (ins.place !== null) return this.access(ins);
    if (ins.op === Op.Mov && this.ts.isCopy(ins.a!.type) && !this.isSolid(ins.a!)) return this.set(ins.dst!, this.get(ins.a!));
    if (ins.op === Op.Conv) return this.conversion(ins);
    if (ins.op === Op.Bin || ins.op === Op.Un) return this.arithmetic(ins);
    if (ins.op === Op.Prim && ins.name === "isSpecialized") return this.set(ins.dst!, this.constant(1, this.ts.bool));
    if (ins.op === Op.Prim && !ins.name.startsWith("v_") && !PRIMITIVES.includes(ins.name)) throw new GiveUp("it uses " + ins.name);
    const effect = this.unit!.pc === -2 ? 0 : this.t.effect(ins);
    if (effect > 1) this.leaveRegisters();
    if (effect > 0) this.exchange(NaN, true, false);
    const c = this.copy(ins);
    if (ins.op !== Op.Prim || ins.name !== "atLeast") return;
    c.isStable = true;
    this.get(ins.dst!).least = this.span(this.get(ins.args[1])).lo;
  }

  private fork(to: Block, s: State): Block {
    const b = this.block(to.cold || this.cur.cold);
    this.work.push(new Work(s, to, b, true));
    return b;
  }

  private traps(b: Block): boolean {
    return b.last().op === Op.Trap && b.last().module?.isLib === true;
  }

  /** The block to go on with at once, if there is one. */
  end(ins: Ins): Block | null {
    if (ins.op === Op.Jmp) return ins.to;
    if (ins.op === Op.Ret && this.unit!.pc !== -2)
      this.exchange(ins.a !== null && this.get(ins.a).isConst() ? this.get(ins.a).num() : NaN, true, false);
    if (ins.op !== Op.Br && ins.op !== Op.Switch) {
      this.copy(ins);
      return null;
    }
    const c = this.get(ins.a!);
    if (ins.op === Op.Switch) {
      if (c.isConst()) return ins.targets.at(ins.cases.includes(c.num()) ? ins.cases.indexOf(c.num()) : ins.cases.length) ?? ins.other;
      const made = this.copy(ins);
      for (const n of ins.cases) {
        const s = this.s.copy();
        if (c.v.type.kind === TK.Int) s.ranges.set(c.base, new Range(n - c.offset, n - c.offset, null));
        made.addTarget(this.fork(ins.targets[made.targets.length], s));
      }
      made.other = this.fork(ins.other!, this.s);
      return null;
    }
    const isBelieved = !this.isLibrary() && !this.traps(ins.to!) && !this.traps(ins.other!);
    const known = c.isConst() ? c.num() : isBelieved ? this.outcome(c) : -1;
    if (known >= 0) return known === 1 ? ins.to : ins.other;
    const yes = this.s.copy();
    const no = this.s;
    const targets = [this.fork(ins.to!, yes), this.fork(ins.other!, no)];
    if (!isBelieved) {
      this.branch(c.v, targets[0], targets[1]);
      return null;
    }
    this.branchOn(c, targets[0], targets[1]);
    this.assume(c, 0);
    this.s = yes;
    this.assume(c, 1);
    return null;
  }
}
