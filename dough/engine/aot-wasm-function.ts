"use dough";
import { Block, Fn, Ins, Op, Var } from "../compiler/ir.ts";
import { ObjectWriter } from "./aot-wasm-objects.ts";
import { Common, nameOf, Registers, Usual } from "./aot-wasm-values.ts";
import { Body, C, CatchClause, Control, DefType, Form, isRef, isTight, Kind, MemArg, Module, Prefix, RANKS, Ranks } from "./wasm/front.ts";
import { slotsOf, Sweep, T } from "./wasm/front.ts";
import type { ValType } from "./wasm/front.ts";
import { Calls } from "./wasm/source-calls.ts";
import { Unsupported } from "./wasm/source-function.ts";
import { fromWord, toWord, typeName } from "./wasm/source-values.ts";

/** See `Call` */
export const GIVEN = 4;
const MOST_ENTRANCES = 64;
/** Of calls in the place of which the functions are put */
export const DEEPEST = 2;
const MOST_VARIABLES = 20000;

class Scope {
  /** Where branches to it go */
  label: Block | null = null;
  isTarget = false;
  /** To the part that is run otherwise, or to the next clause */
  fork: Ins | null = null;
  caught: Var | null = null;
  clauses: CatchClause[] = [];
  /** Of a loop: where it can be left for one in it */
  head: Ins | null = null;
  level = 0;
  constructor(
    readonly height: int,
    readonly given: Var[],
    /** What branches to it take along */
    readonly carried: Var[],
    readonly isLoop: boolean,
    /** The interpreter has nothing but variables. */
    public isClean: boolean,
    /** Of what is around it, and of what is in the part that is being written */
    readonly outside: Block | null,
    public inside: Block | null,
  ) {}
}

/** The functions that are made together */
export class Company {
  readonly fns = new Map<u32, Fn>();
  /** What leads to the others */
  readonly outside = new Map<u32, Fn>();
  /** By type: what calls an element of the first table, and a reference. That is the last parameter. */
  readonly fromTable = new Map<DefType, Fn>();
  readonly byReference = new Map<DefType, Fn>();
  /** The same for all types that are alike. The lowest rank of the type comes last. */
  readonly byAnyReference = new Map<DefType, Fn>();
  /** By `alike`: what calls the copy in a slot, of this addition or another. The number is the last parameter. */
  readonly anySlot = new Map<DefType, Fn>();
  /** By `alike`: what leads to several of the others. The number of the function is the last parameter. */
  readonly around = new Map<DefType, Fn>();
  private readonly shapes = new Map<string, DefType>();
  constructor(
    readonly ranks: Ranks,
    readonly calls: Calls,
    /** By function that is to be able to take over from the interpreter: at the outermost loops, and at this one unless it is 0. It has a parameter for that. */
    readonly loopsAsked: Gc<Map<u32, i32>>,
  ) {}

  /** The first type whose values are passed in the same way */
  alike(type: DefType): DefType {
    const key = type.params.map(t => nameOf(t)).join() + ">" + type.results.map(t => nameOf(t)).join();
    if (!this.shapes.has(key)) this.shapes.set(key, type);
    return this.shapes.get(key)!;
  }

  /** What is called as a value of that type */
  mayBeImported(type: DefType): boolean {
    const m = this.calls.m;
    return m.funcs.slice(0, m.imported[Kind.Func]).some((t, i) => t === type && m.declared.has(i));
  }

  lowestRank(type: DefType): u32 {
    return ((this.ranks.numbers.get(type) ?? 0) * RANKS) >>> 0;
  }
}

/** In the place of a loop, by so many bytes at a time */
export function sweeping(fills: boolean, size: u32): string {
  const form = fills ? "b: u64, c: i32): i32 {\nreturn tryFill(M, a >>> 0, b," : "b: i32, c: i32): i32 {\nreturn tryCopy(M, a >>> 0, b >>> 0,";
  return `(M: Lasting<Uint8Array>, a: i32, ${form} c >>> 0, ${size});\n}`;
}

export class FunctionWriter extends ObjectWriter {
  private readonly scopes: Scope[] = [];
  /** Where in the module the loops are at which it can begin */
  private readonly entrances: i32[] = [];
  private readonly doors: Block[] = [];
  /** And which variables have been written by then. The register of another may have what is long gone. */
  private readonly written: boolean[][] = [];
  private loopAsked = -1;
  private isOnTheWay: Var | null = null;
  /** If it is in the place of a call */
  private given: Var[] = [];

  constructor(
    m: Module,
    usual: Usual,
    all: Common,
    readonly company: Company,
    private readonly depth: int = 0,
  ) {
    super(m, usual, all);
  }

  onStart(body: Body): void {
    this.firstLocal = this.w.vars.length;
    for (const t of this.locals) this.w.variable(this.usual.typeOf(t));
    const results = this.depth === 0 ? [] : body.type.results.map(t => this.w.variable(this.usual.typeOf(t)));
    this.scopes.push(new Scope(0, [], results, false, true, this.w.handler, this.w.handler));
    this.scopes[0].level = ++this.all.level;
    this.given.forEach((v, i) => this.w.move(this.variable(i), v));
  }

  placeOf(type: DefType): u32 {
    return this.company.calls.placeOf(type);
  }

  private isReturn(s: Scope): boolean {
    return s === this.scopes[0] && this.depth === 0;
  }

  private cell(global: u32): string {
    const g = this.m.globals[global];
    return g.type === T.V128 ? "" : isTight(g.type) ? "m.globals[k].tight" : isRef(g.type) ? "m.globals[k].ref" : g.place >= 0 ? "m.words[k]" : "m.globals[k].low";
  }

  onGlobalGet(i: u32): void {
    const g = this.m.globals[i], cell = this.cell(i);
    if (!g.isMutable && g.init?.form === Form.Bits) return this.onConst(g.type, g.init.low, g.init.high);
    if (cell === "" && g.place < 0) return this.onOther(0x23, i, 0, 0, 1);
    const both = "(m: Instance, k: u32): u64x2 {\nreturn u64x2(m.words[k], m.words[k + 1]);\n}";
    if (cell === "") return void this.stack.push(this.value(both, [this.instance, this.u32Of(g.place)]));
    const found = g.isAtHand ? "m.structs.all[k]" : isRef(g.type) ? cell : fromWord(g.type, cell);
    this.stack.push(this.value(`(m: Instance, k: u32): ${nameOf(g.type)} {\nreturn ${found};\n}`, [this.instance, this.u32Of(g.place >= 0 ? g.place : i)]));
  }

  onGlobalSet(i: u32): void {
    const g = this.m.globals[i], cell = this.cell(i);
    if (cell === "" && g.place < 0) return this.onOther(0x24, i, 0, 1, 0);
    const both = "(m: Instance, k: u32, a: u64x2): void {\nm.words[k] = extracted(3, a, 0);\nm.words[k + 1] = extracted(3, a, 1);\n}";
    if (cell === "") return this.do(both, [this.instance, this.u32Of(g.place), this.take()]);
    const also = (g.isAtHand ? "m.structs.all[k] = a;\n" : "") + (isTight(g.type) ? "m.globals[k].ref = loosened(a);\n" : "");
    const form = `(m: Instance, k: u32, a: ${nameOf(g.type)}): void {\n${also}${cell} = ${isRef(g.type) ? "a" : toWord(g.type, "a")};\n}`;
    this.do(form, [this.instance, this.u32Of(g.place >= 0 ? g.place : i), this.take()]);
  }

  onOther(op: u32, a: u32, b: u32, inputs: u32, outputs: u32): void {
    if (op >= Prefix.Simd && op < Prefix.Atomic) return this.vectorOp(op - Prefix.Simd, a, inputs);
    if (op >= Prefix.Misc + Sweep.Fill) {
      this.all.effects++;
      return void this.stack.push(this.value(sweeping(op === Prefix.Misc + Sweep.Fill, a), [this.bytesOfMemory(), ...this.takeAll(3)]));
    }
    if (this.wroteForReferences(op, a, b)) return;
    const isOfMemory = op === 0x3f || op === Prefix.Misc + 10 || op === Prefix.Misc + 11;
    if (!isOfMemory || b !== 0 || !this.isPlain(new MemArg(a, 0n))) {
      if (inputs > 30000) throw new Unsupported("so many operands");
      return this.viaRegisters("(m: Instance, a: u32, b: u32, c: u32, at: u32): void {\nother(m.machine, m, a, b, c, at);\n}", [this.u32Of(op), this.u32Of(a), this.u32Of(b)], inputs, outputs);
    }
    const isShared = this.m.memories[0].isShared, copies = op === Prefix.Misc + 10;
    if (op === 0x3f && isShared) return void this.stack.push(this.value("(m: Instance): i32 {\nreturn pagesNow(m);\n}", [this.instance]));
    if (op === 0x3f) return void this.stack.push(this.value("(M: Lasting<Uint8Array>): i32 {\nreturn pagesIn(M);\n}", [this.bytesOfMemory()]));
    const what = copies ? "copyBytes(M, a >>> 0, b >>> 0, c >>> 0)" : "fillBytes(M, a >>> 0, b & 255, c >>> 0)";
    const slowly = copies ? "copyMemory(m.memory, a >>> 0, m.memory, b >>> 0, c >>> 0)" : "fillMemory(m.memory, a >>> 0, b & 255, c >>> 0)";
    const ahead = isShared ? `if (Math.max(a >>> 0, ${copies ? "b >>> 0" : 0}) + (c >>> 0) > M.length) return ${slowly};\n` : "";
    const form = `(m: Instance, M: Lasting<Uint8Array>, a: i32, b: i32, c: i32): void {\n${ahead}${what};\n}`;
    this.do(form, [this.instance, this.bytesOfMemory(), ...this.takeAll(3)]);
  }

  // ── blocks ──

  private current(): Scope {
    return this.scopes[this.scopes.length - 1];
  }

  private enclosing(depth: u32): Scope {
    return this.scopes[this.scopes.length - 1 - depth];
  }

  private enter(c: Control, handler: Block | null): Scope {
    this.settle();
    const given = this.takeAll(c.type.params.length), height = this.stack.length, isLoop = c.kind === C.Loop;
    const carried = (isLoop ? c.type.params : c.type.results).map(t => this.w.variable(this.usual.typeOf(t)));
    const s = new Scope(height, given, carried, isLoop, this.current().isClean && height === 0 && !(isLoop && given.length > 0), this.w.handler, handler ?? this.w.handler);
    if (isLoop) s.carried.forEach((v, i) => this.w.move(v, s.given[i]));
    this.stack.push(...(isLoop ? s.carried : s.given));
    this.scopes.push(s);
    s.level = this.all.level = this.scopes[0].level + this.scopes.length - 1;
    this.w.handler = s.inside;
    return s;
  }

  /** The loops around it are entered at their heads, and left for the next. */
  private letIn(s: Scope): void {
    const loops = this.scopes.filter(each => each.isLoop), w = this.w, door = w.block();
    this.entrances.push(this.at | 0);
    this.written.push(this.isSet.slice());
    if (loops.length === 1) return void this.doors.push(s.label!);
    this.isOnTheWay ??= w.variable(this.forms.p.types.bool);
    this.doors.push(loops[0].label!);
    w.jump(door);
    w.begin(door);
    w.move(this.isOnTheWay!, w.number(this.forms.p.types.no, 0));
    for (let i = 0; i + 1 < loops.length; i++) {
      const head = loops[i].head!;
      head.op = Op.Br;
      head.a = this.isOnTheWay;
      head.other = head.to;
      head.to = i + 2 < loops.length ? loops[i + 1].label : door;
    }
  }

  onBlock(c: Control): void {
    const w = this.w;
    if (c.kind === C.If) {
      const test = this.takeTest(), s = this.enter(c, null), then = w.block();
      s.fork = w.branch(test, then, then);
      this.all.effects++;
      return w.begin(then);
    }
    const isOutermost = !this.scopes.some(s => s.isLoop), s = this.enter(c, c.kind === C.Try ? w.block() : null);
    if (!s.isLoop) return;
    s.label = w.block();
    const isAsked = this.loopAsked >= 0 && (isOutermost || this.loopAsked === this.at);
    if (isAsked && s.isClean && this.entrances.length < MOST_ENTRANCES) this.letIn(s);
    const set = this.company.calls.setIn.get(this.at), changes = (v: Var): boolean => s.carried.includes(v) || set?.has((v.id - this.firstLocal) >>> 0) === true;
    this.all.casts = this.loopAsked >= 0 ? [] : this.all.casts.filter(it => !changes(it.of));
    w.jump(s.label!);
    this.arrive(s.label!);
    if (this.loopAsked <= this.at) return;
    const rest = w.block();
    w.jump(rest);
    s.head = w.here.last();
    w.begin(rest);
  }

  onTryTable(c: Control, clauses: CatchClause[]): void {
    this.enter(c, this.w.block()).clauses = clauses.slice();
  }

  /** The values on top, which stay there */
  private leap(s: Scope, count: int): void {
    const values = this.stack.slice(this.stack.length - count).map(v => this.asValue(v));
    if (this.isReturn(s)) return this.leave(values);
    const before = values.map((v, i) => (v !== s.carried[i] && s.carried.includes(v) ? this.w.copy(v) : v));
    s.carried.forEach((v, i) => this.w.move(v, before[i]));
    this.w.jump(this.labelOf(s));
  }

  private labelOf(s: Scope): Block {
    s.isTarget = true;
    return (s.label ??= this.w.block());
  }

  private leave(values: Var[]): void {
    if (values.length > 1) this.scratch().put(this.controls[0].type.results, values, 1);
    if (this.depth > 0 || !this.isCall) return this.w.giveBack(values.at(0) ?? null);
    this.w.giveBack(values.length === 0 ? this.word(0n) : this.apply(this.usual.toWord(this.controls[0].type.results[0]), values));
  }

  /** See `Call` */
  private get isCall(): boolean {
    return this.instance !== this.w.fn.params[0];
  }

  findInstance(): void {
    this.w.move(this.instance, this.value("(f: Func): Instance {\nreturn f.instance!;\n}", [this.w.fn.params[1]]));
  }

  private endPart(s: Scope): void {
    if (this.isLive) this.leap(s, s.carried.length);
    this.stack.length = s.height;
  }

  /** At a block to which ways lead from within `s` */
  private meet(s: Scope, at: Block): void {
    this.all.casts = this.all.casts.filter(it => it.level < s.level && !s.carried.includes(it.of));
    this.arrive(at);
  }

  /** The way that the last fork has left open */
  private goOtherwise(s: Scope): void {
    this.meet(s, (s.fork!.other = this.w.block()));
    s.fork = null;
  }

  onElse(c: Control): void {
    const s = this.current();
    this.endPart(s);
    this.goOtherwise(s);
    this.stack.push(...s.given);
  }

  private beginCatch(s: Scope): Var {
    const w = this.w, [ours, theirs] = [w.block(), w.block()];
    this.meet(s, s.inside!);
    w.handler = s.inside = s.outside;
    s.isClean = false;
    const e = (s.caught = w.put(Op.Catch, w.variable(this.usual.types[5]), null).dst!);
    if (this.all.state.length === 0) this.all.state = this.forms.of(ARRIVES).fn.params.slice(2).map(v => w.variable(v.type));
    w.branch(this.value(ARRIVES, [this.instance, e, ...this.all.state]), ours, theirs);
    w.begin(theirs);
    w.throw(e, null);
    w.begin(ours);
    this.lookAgain();
    return e;
  }

  /** What the exception carries is put on the stack. */
  private unpack(s: Scope, tag: int): void {
    if (tag < 0) return;
    const fits = this.w.block(), given = [this.instance, s.caught!, this.u32Of(tag)];
    s.fork = this.w.branch(this.value("(m: Instance, e: unknown, a: u32): boolean {\nreturn hasTag(e, m.tags[a]);\n}", given), fits, fits);
    this.w.begin(fits);
    const r = this.scratch();
    this.do("(m: Instance, e: unknown, a: u32, at: u32): void {\nunpack(m.machine, e, m.tags[a], at);\n}", [...given, r.at]);
    this.stack.push(...r.get(this.m.tags[tag].params, 0, 0));
  }

  onCatch(c: Control, tag: int): void {
    const s = this.current();
    this.endPart(s);
    if (s.caught === null) this.beginCatch(s);
    else this.goOtherwise(s);
    this.unpack(s, tag);
  }

  private passOn(s: Scope, to: Block | null): void {
    this.meet(s, s.inside!);
    this.w.throw(this.w.put(Op.Catch, this.w.fresh(this.usual.types[5]), null).dst!, to);
  }

  onDelegate(c: Control, depth: u32): void {
    const s = this.current();
    this.endPart(s);
    this.passOn(s, this.enclosing(depth + 1).inside);
    this.shut(s);
  }

  private stepOut(): void {
    this.all.level = this.scopes.pop()!.level - 1;
  }

  private shut(s: Scope): void {
    this.stepOut();
    this.w.handler = s.outside;
    if (!s.isTarget) return;
    this.meet(s, s.label!);
    this.stack.push(...s.carried);
  }

  private endLoop(s: Scope): void {
    const after = this.w.block();
    this.stepOut();
    if (!s.isTarget) return;
    if (this.isLive) this.w.jump(after);
    s.label!.isLoop = true;
    s.label!.loopEnd = this.w.blocks.length;
    if (this.isLive) this.w.begin(after);
  }

  private catchForTable(s: Scope): void {
    const e = this.beginCatch(s);
    let isOpen = true;
    for (const clause of s.clauses) {
      if (!isOpen) break;
      this.unpack(s, clause.tag);
      if (clause.givesException) this.stack.push(this.value("(e: unknown): unknown {\nreturn referenceTo(e);\n}", [e]));
      this.leap(this.enclosing(clause.depth + 1), this.stack.length - s.height);
      this.stack.length = s.height;
      isOpen = clause.tag >= 0;
      if (isOpen) this.goOtherwise(s);
    }
    if (isOpen) this.w.throw(e, s.outside);
  }

  onEnd(c: Control): void {
    const s = this.current();
    if (this.isReturn(s)) return this.isLive ? this.onBr(0) : undefined;
    if (s.isLoop) return this.endLoop(s);
    if (!this.isLive && c.isReached) this.labelOf(s);
    if (c.kind <= C.Block && !s.isTarget) return this.stepOut();
    this.endPart(s);
    if (c.kind === C.If && s.given.length === 0) s.fork!.other = this.labelOf(s);
    if (c.kind === C.If && s.given.length > 0) {
      this.goOtherwise(s);
      this.stack.push(...s.given);
      this.leap(s, s.given.length);
      this.stack.length = s.height;
    }
    if (c.kind === C.Try) this.passOn(s, s.outside);
    if (c.kind === C.Catch) {
      this.goOtherwise(s);
      this.w.throw(s.caught!, s.outside);
    }
    if (c.kind === C.TryTable) this.catchForTable(s);
    this.shut(s);
  }

  // ── branches ──

  onBr(depth: u32): void {
    this.leap(this.enclosing(depth), this.outer(depth).carried().length);
  }

  /** A block that leads there. What it has to do is written by `pave`. */
  private wayTo(depth: u32): Block {
    const s = this.enclosing(depth);
    return s.carried.length === 0 && !this.isReturn(s) ? this.labelOf(s) : this.w.block();
  }

  private pave(way: Block, depth: u32): void {
    if (way === this.enclosing(depth).label) return;
    this.w.begin(way);
    this.onBr(depth);
  }

  private branchUnless(test: Var, depth: u32): void {
    const way = this.wayTo(depth), next = this.w.block();
    this.w.branch(test, next, way);
    this.all.effects++;
    const known = this.all.checked.slice();
    this.pave(way, depth);
    this.w.begin(next);
    this.all.checked.length = 0;
    this.all.checked.push(...known);
  }

  onBrIf(depth: u32): void {
    this.branchUnless(this.takeFailure(), depth);
  }

  onBrTable(depths: u32[]): void {
    const index = this.take(), otherwise = depths[depths.length - 1], ways = new Map<u32, Block>();
    const cases: number[] = [], targets: Block[] = [];
    for (const depth of depths) if (!ways.has(depth)) ways.set(depth, this.wayTo(depth));
    for (let i = 0; i + 1 < depths.length; i++) if (depths[i] !== otherwise) cases.push(i), targets.push(ways.get(depths[i])!);
    this.w.choose(index, cases, targets, ways.get(otherwise)!);
    this.all.checked.length = 0;
    for (const [depth, way] of ways) this.pave(way, depth);
  }

  onBrOnNull(depth: u32, ifNull: boolean): void {
    const v = this.stack[this.stack.length - 1], isNull = this.isNull(v);
    if (ifNull) this.stack.pop();
    this.branchUnless(ifNull ? this.w.opposite(isNull) : isNull, depth);
    if (ifNull) this.stack.push(v);
    else this.stack.pop();
  }

  onBrOnCast(depth: u32, to: ValType, ifFits: boolean): void {
    const fits = this.fits(this.stack[this.stack.length - 1], to);
    this.branchUnless(ifFits ? this.w.opposite(fits) : fits, depth);
    if (!ifFits) this.stack.push(this.w.suited(this.stack.pop()!, this.usual.typeOf(to)));
  }

  onUnreachable(): void {
    this.do("(): void {\nunreachable();\n}", []);
  }

  private throwFrom(form: string, args: Var[], types: ValType[]): void {
    const given = this.takeAll(types.length), r = this.scratch();
    r.put(types, given, 0);
    this.w.throw(this.value(form, [this.instance, ...args, r.at]), this.w.handler);
  }

  onThrow(tag: u32): void {
    this.throwFrom("(m: Instance, a: u32, at: u32): unknown {\nreturn thrownBy(m.machine, m.tags[a], at);\n}", [this.u32Of(tag)], this.m.tags[tag].params);
  }

  onThrowRef(): void {
    this.throwFrom("(m: Instance, at: u32): unknown {\nreturn thrownAgain(m.machine, at);\n}", [], [0]);
  }

  onRethrow(depth: u32): void {
    this.w.throw(this.enclosing(depth).caught!, this.w.handler);
  }

  // ── calls ──

  /** See `Call` */
  callThrough(f: Var, given: Var[], type: DefType): void {
    const r = type.isBrief ? null : this.scratch(), words = [0, 1, 2, 3].map(() => this.word(0n));
    for (let i = 0, slot = 0; i < given.length; slot += slotsOf(type.params[i++])) {
      const t = type.params[i];
      if (isRef(t) || slot >= GIVEN) r!.putOne(t, slot, given[i]);
      else if (t !== T.V128) words[slot] = this.apply(this.usual.toWord(t), [given[i]])!;
      if (t !== T.V128 || slot >= GIVEN) continue;
      words[slot] = this.value("(a: u64x2): u64 {\nreturn lane(a, 0);\n}", [given[i]]);
      const high = this.value("(a: u64x2): u64 {\nreturn lane(a, 1);\n}", [given[i]]);
      if (slot + 1 < GIVEN) words[slot + 1] = high;
      else r!.putWord(slot + 1, high);
    }
    const how = this.all.isFar ? "throughOrAround(m, f, a, b, c, d)" : "through(f, a, b, c, d)", first = type.results.at(0);
    const word = this.value(`(m: Instance, f: Func, a: u64, b: u64, c: u64, d: u64): u64 {\nreturn ${how};\n}`, [this.instance, f, ...words]);
    const isWord = first !== undefined && !isRef(first) && first !== T.V128;
    this.all.effects++;
    this.lookAgain();
    if (isWord) this.stack.push(this.apply(this.usual.fromWord(first!), [word])!);
    if (r !== null) this.stack.push(...r.get(type.results, isWord ? 1 : 0, 0));
  }

  callCopy(func: u32, given: Var[], again: Var): Var | null {
    return this.w.call(this.company.fns.get(func)!, this.company.loopsAsked.has(func) ? [this.instance, ...given, again] : [this.instance, ...given]);
  }

  /** The C compiler makes a jump of a call whose result is returned. */
  private atLast(type: DefType, call: () => void): void {
    const handler = this.w.handler;
    this.w.handler = null;
    this.isLeaving = true;
    call();
    if (this.isLeaving) this.leave(this.takeAll(type.results.length));
    this.isLeaving = false;
    this.w.handler = handler;
  }

  private isLeaving = false;

  onCall(i: u32, isTail: boolean): void {
    if (isTail) this.atLast(this.m.funcs[i], () => this.callFunction(i));
    else this.callFunction(i);
  }

  private callFunction(i: u32): void {
    const type = this.m.funcs[i], given = this.takeAll(type.params.length);
    if (this.company.calls.slight.has(i) && this.depth < DEEPEST && this.w.vars.length < MOST_VARIABLES) return this.writeInPlace(i, given);
    if (this.company.outside.has(i)) return this.hasCalled(type, this.w.call(this.company.outside.get(i)!, [this.instance, ...given]), true);
    if (!this.company.fns.has(i)) return this.callByNumber(i, given);
    this.hasCalled(type, this.callCopy(i, given, this.zero(T.I32)), this.company.calls.mayGrow(i));
  }

  callByNumber(func: u32, given: Var[]): void {
    this.callThrough(this.value("(m: Instance, a: u32): Func {\nreturn m.funcs[a];\n}", [this.instance, this.u32Of(func)]), given, this.m.funcs[func]);
  }

  private hasCalled(type: DefType, first: Var | null, mayHaveGrown: boolean): void {
    this.all.effects++;
    if (this.isLeaving && !this.isCall && type.results.every((t, i) => t === this.controls[0].type.results[i])) {
      this.isLeaving = false;
      return this.w.passOn(first);
    }
    if (mayHaveGrown) this.lookAgain();
    if (first !== null) this.stack.push(first);
    if (type.results.length > 1) this.stack.push(...this.scratch().get(type.results, 1, 0));
  }

  private writeInPlace(func: u32, given: Var[]): void {
    const w = this.w, other = new FunctionWriter(this.m, this.usual, this.all, this.company, this.depth + 1);
    if (this.company.calls.needsGuard(func) && !this.all.isGuarded) this.lookUp();
    const start = w.here, at = start.ins.length;
    other.given = given.slice();
    other.isLive = true;
    other.validate(this.m.bodies[func - (this.m.funcs.length - this.m.bodies.length)]);
    const end = w.here;
    this.all.level = this.current().level;
    w.here = w.block();
    for (let i = given.length; i < other.locals.length; i++) if (other.needsDefault[i]) w.move(other.variable(i), other.zero(other.locals[i]));
    const rest = start.ins.splice(at);
    start.ins.push(...w.here.ins, ...rest);
    w.here = end;
    if (other.isLive) return void this.stack.push(...other.stack);
    w.begin(w.block());
    for (const t of this.m.funcs[func].results) this.stack.push(this.zero(t));
  }

  onCallIndirect(type: u32, table: u32, isTail: boolean): void {
    if (isTail) this.atLast(this.m.types[type], () => this.callElement(type, table));
    else this.callElement(type, table);
  }

  private callElement(type: u32, table: u32): void {
    const index = this.take(), t = this.m.types[type], given = this.takeAll(t.params.length), is64 = this.m.tables[table].limits.is64;
    if (table === 0 && !is64) return this.hasCalled(t, this.w.call(this.company.fromTable.get(t)!, [this.instance, ...given, index]), true);
    const word = is64 ? index : this.apply(this.usual.toWord(T.I32), [index])!;
    this.callThrough(this.value("(m: Instance, a: u32, b: u32, i: u64): Func {\nreturn element(m, a, b, i);\n}", [this.instance, this.u32Of(table), this.u32Of(type), word]), given, t);
  }

  onCallRef(type: u32, isTail: boolean): void {
    if (isTail) this.atLast(this.m.types[type], () => this.callReference(type));
    else this.callReference(type);
  }

  private callReference(type: u32): void {
    const f = this.take(), t = this.m.types[type], given = [this.instance, ...this.takeAll(t.params.length), f], shared = this.company.byAnyReference.get(t);
    const first = shared === undefined ? this.w.call(this.company.byReference.get(t)!, given) : this.w.call(shared, [...given, this.u32Of(this.company.lowestRank(t))]);
    this.hasCalled(t, first, true);
  }

  // ── whole functions ──

  /** The collector may run, which does not see what has been left in the registers of the interpreter. */
  lookUp(): void {
    this.do("(): void {\nlookUp();\n}", []);
  }

  looksUpItself(func: u32): boolean {
    return this.company.calls.needsGuard(func) || this.company.loopsAsked.has(func);
  }

  /** From the registers of the interpreter, in which the place to return to follows the parameters */
  private takeOver(type: DefType, again: Var): void {
    const w = this.w, r = new Registers(this, this.value("(m: Instance): u32 {\nreturn framed(m.machine);\n}", [this.instance]));
    const isAlways = (i: int): boolean => !isRef(this.locals[i]) || this.needsDefault[i] || this.written.every(each => each[i]);
    const fetch = (isThere: (i: int) => boolean, isFirst: boolean): void => {
      for (let i = 0, slot = 0; i < this.locals.length; slot += slotsOf(this.locals[i++])) {
        if (i === type.params.length) slot = type.link + 1;
        if (isThere(i) || isFirst) w.move(this.variable(i), isThere(i) ? r.getOne(this.locals[i], slot) : this.zero(this.locals[i]));
      }
    };
    fetch(isAlways, true);
    if (this.isOnTheWay !== null) {
      const difference = this.apply(this.usual.computing(0x46, T.I32, false), [again, w.number(again.type, this.loopAsked)])!;
      w.move(this.isOnTheWay, difference);
    }
    const ways = this.doors.map(() => w.block());
    w.choose(again, this.entrances.slice(1).map<number>(at => at), ways.slice(1), ways[0]);
    ways.forEach((way, k) => {
      w.begin(way);
      way.cold = true;
      fetch(i => !isAlways(i) && this.written[k][i], false);
      this.lookUp();
      w.jump(this.doors[k]);
    });
  }

  /** The result says where it can begin. */
  write(body: Body): string {
    const w = this.w, params = w.fn.params.slice(), count = body.type.params.length;
    this.isLive = true;
    this.loopAsked = this.company.loopsAsked.get(body.index) ?? -1;
    this.all.isGuarded = this.looksUpItself(body.index) || this.isCall;
    this.validate(body);
    const first = w.blocks.length;
    this.dropIdleLooks();
    w.begin(w.block());
    if (this.isCall) this.findInstance();
    if (this.all.usesMemory) this.lookAgain();
    ["scratch(m)", "topNow()", "depthNow()", "realmNow()"].forEach((what, i) => {
      if (this.all.state.length > 0) w.move(this.all.state[i], this.apply(this.forms.giving("m: Instance", ["u32", "u32", "u32", "Realm"][i], what), [this.instance])!);
    });
    if (this.entrances.length > 0) {
      const [usually, later] = [w.block(), w.block()];
      w.branch(w.isZero(params[count + 1]), usually, later);
      w.begin(later);
      later.cold = true;
      this.takeOver(body.type, params[count + 1]);
      w.begin(usually);
      if (this.isOnTheWay !== null) w.move(this.isOnTheWay, w.number(this.forms.p.types.no, 0));
    }
    if (this.all.isGuarded) this.lookUp();
    if (this.company.calls.mayPassOnForEver(body.index)) this.returnIf(this.value("(): boolean {\nreturn isDeep();\n}", []), () => this.interpreted(body));
    const given = (i: int): Var => (this.isCall ? this.apply(this.usual.fromWord(this.locals[i]), [params[i + 2]])! : params[i + 1]);
    for (let i = 0; i < this.locals.length; i++) if (i < count || this.needsDefault[i] || this.isOnTheWay !== null) w.move(this.variable(i), i < count ? given(i) : this.zero(this.locals[i]));
    w.jump(w.blocks[0]);
    w.finish(first);
    return this.entrances.map(at => "@" + at).join("");
  }

  /** What does the same with the interpreter */
  writeStandIn(body: Body): void {
    this.w.giveBack(this.interpreted(body));
    this.w.finish(0);
  }

  private interpreted(body: Body): Var | null {
    const r = this.scratch();
    r.put(body.type.params, this.w.fn.params.slice(1), 0);
    this.do("(m: Instance, at: u32, a: u32): void {\ninterpretInstead(m, a, at);\n}", [this.instance, r.at, this.u32Of(body.index)]);
    return r.get(body.type.results.slice(0, 1), 0, 0).at(0) ?? null;
  }

  /** What `write` gives is returned if that is so. */
  returnIf(test: Var, write: () => Var | null): void {
    const [then, otherwise] = [this.w.block(), this.w.block()];
    this.w.branch(test, then, otherwise);
    this.w.begin(then);
    this.w.giveBack(write());
    this.w.begin(otherwise);
  }
}

const ARRIVES = "(m: Instance, e: unknown, at: u32, top: u32, depth: u32, realm: Realm): boolean {\nreturn arrives(m.machine, e, at, top, depth, realm);\n}";
