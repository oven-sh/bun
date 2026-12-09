"use dough";
// What the copies of WebAssembly consist of is written in Dough, lowered once, and put together. The result is examined like any copy.
import { Facts } from "../compiler/facts.ts";
import { copyOf } from "../compiler/inline.ts";
import { B, Block, Fn, Ins, Op, Var, VK } from "../compiler/ir.ts";
import { Late } from "../compiler/late.ts";
import { replace, tidyBriefly } from "../compiler/order.ts";
import { Program } from "../compiler/program.ts";
import { eachOperand } from "../compiler/template.ts";
import { TK, Type } from "../compiler/types.ts";
import { heading, importing } from "./wasm/source.ts";

const ENGINE =
  "access atomicAt blankArray boxed copyElements copyMemory DefType doesNotFit fillMemory fillWithNumber fillWithReference nullAsNonNull outsideOfArray " +
  "Extra extraWith fits Func GcObject hasTag Instance interpretInstead isI31 loosened madeText NO_EXTRA NOTHING NumberArray numberOfText other " +
  "RefArray referenceTo refToJS reserve returnedBy StringFunc Struct textIn thrownAgain thrownBy tightened trap wordFromJS wordToJS";
const PARTS =
  "arrives beyond call0 call1 call2 call3 call4 callReserved charCodeIn depthNow doubleFrom element expectReferences expectSomething framed funcInTable integerFrom " +
  "isDeep isDerived isOfType lookUp elementLike nearElement numbersIn objectIn pagesIn pagesNow push putInTable rankAt Realm realmNow referencesIn referent referenceType slotAt slotNoted slotOf " +
  "scratch setVector " +
  "takeOver through throughOrAround topNow unpack valueInTable vectorIn";

export class Form {
  /** By block: unless it is empty, nothing comes of it but an exception or a trap, the same as of all that are spelled alike. */
  readonly ends: string[];
  /** The block that returns. */
  readonly exit: Block | null;
  /** It tests, and if all is well it goes on with what needs nothing of the test. */
  readonly hasTail: boolean;
  /** Nothing branches off but to those ends. */
  readonly hasOneWay: boolean;

  constructor(readonly fn: Fn) {
    this.ends = fn.blocks.map(b => this.spelled(b));
    for (const b of fn.blocks.toReversed()) b.cold ||= b.order > 0 && (b.last().op === Op.Trap || (b.last().to?.cold === true && b.last().op <= Op.Br && b.last().other?.cold !== false));
    this.exit = fn.blocks.find(b => b.last().op === Op.Ret) ?? null;
    this.hasTail = this.endsApart();
    this.hasOneWay = fn.blocks.every(b => !b.isLoop && (b.last().op !== Op.Br || this.ends[b.last().to!.order] + this.ends[b.last().other!.order] !== "") && b.last().op !== Op.Switch);
  }

  private spelled(b: Block): string {
    let text = b.last().op === Op.Trap ? "-" : "", isAlone = text !== "";
    for (const ins of b.ins) {
      isAlone &&= ins.dst === null;
      text += [ins.op, ins.fn?.id ?? 0, ins.name, ins.impossible].join();
      eachOperand(ins, v => void (v.kind === VK.Const ? (text += v.spelled()) : (isAlone = false)));
    }
    return isAlone ? text : "";
  }

  private endsApart(): boolean {
    const { blocks, params } = this.fn, known = new Set<Var>(params);
    let isApart = blocks.every((b, i) => i === 0 || b === this.exit || this.ends[i] !== "") && this.exit !== blocks[0];
    for (const ins of this.exit?.ins ?? []) {
      eachOperand(ins, v => void (isApart &&= v.kind >= VK.Global || known.has(v)));
      if (ins.dst !== null) known.add(ins.dst);
    }
    return isApart;
  }
}

class Missing {
  constructor(readonly text: string) {}
}

export class Forms {
  private readonly all = new Map<string, Form>();
  private readonly common: string;
  /** What the rehearsal has missed */
  tells = false;

  /** `like` is in the directory of the engine for WebAssembly. */
  constructor(
    readonly p: Program,
    private readonly facts: Facts,
    private readonly late: Late,
    private readonly like: Fn,
  ) {
    const directory = like.module.path.slice(0, like.module.path.lastIndexOf("/"));
    this.common = heading(directory) + importing("atomicAdd atomicExchange atomicLoad compareExchange", "dough") + importing("as8 as16 as32 as64 bitOf fixed mix32 pick32 shl shr shrSigned shuffle slide", "dough") + importing(ENGINE, directory + "/index.ts") + importing(PARTS, directory + "/copy-parts.ts") +
      importing("extracted spread zipped", directory + "/simd.ts");
  }

  /** A function, after its name. */
  of(text: string): Form {
    const known = this.all.get(text);
    if (known === undefined) throw new Missing(text);
    return known;
  }

  /** Its first test holds, as a rule. */
  likely(text: string): Form {
    const form = this.of(text);
    form.fn.blocks[0].last().chance = 0.99;
    return form;
  }

  /** It is begun anew until nothing is missing. */
  supply(write: () => void): void {
    for (;;) {
      try {
        return write();
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        this.make(e.text);
      }
    }
  }

  make(text: string): Form {
    if (this.tells) console.error("late: " + text.replaceAll("\n", " "));
    const fn = this.late.opened(this.late.load("/form" + this.all.size + ".ts", this.common + "function made" + text), "made");
    if (typeof fn === "string") throw new Error(text + ": " + fn);
    const before = this.p.diags.length;
    this.facts.adopt(fn, this.like);
    this.facts.prove(fn);
    this.p.diags.length = before;
    this.widenLess(fn);
    tidyBriefly(fn);
    this.returnAtOnce(fn);
    const form = new Form(fn);
    this.all.set(text, form);
    return form;
  }

  /** `(parameters): result => expression` */
  giving(parameters: string, result: string, expression: string): Form {
    return this.of(`(${parameters}): ${result} {\nreturn ${expression};\n}`);
  }

  private returnAtOnce(fn: Fn): void {
    for (const b of fn.blocks) {
      for (let before = b.ins.at(-2); b.last().op === Op.Ret && before?.op === Op.Mov && before!.dst === b.last().a && before!.a!.type === fn.ret; before = b.ins.at(-2)) {
        b.last().a = before!.a;
        b.ins.splice(-2, 1);
      }
    }
  }

  /** An integer is good for wherever a wider one is. */
  private widenLess(fn: Fn): void {
    const all = fn.blocks.flatMap(b => b.ins.slice());
    for (const ins of all) {
      const isWider = ins.op === Op.Conv && !ins.wraps && ins.a!.type.kind === TK.Int && ins.dst!.type.kind === TK.Int && this.p.types.isSubtype(ins.a!.type, ins.dst!.type);
      if (isWider && ins.dst!.defs === 1 && ins.a!.defs === 1) for (const user of all) if (user.op === Op.Prim || user.place !== null) replace(user, ins.dst!, ins.a!);
    }
  }
}

const CHANGES = -2;

/** The blocks are in the order in which they are begun. */
export class Writer {
  readonly vars: Var[] = [];
  readonly blocks: Block[] = [];
  here: Block = new Block(0);
  handler: Block | null = null;
  private count = 0;
  private readonly ends = new Map<string, Block>();
  private readonly copies: (Var | null)[] = [];

  constructor(
    readonly forms: Forms,
    readonly fn: Fn,
  ) {
    for (const v of fn.params) this.vars.push(v);
    this.begin(this.here);
  }

  fresh(type: Type): Var {
    return this.vars[this.vars.push(new Var(this.vars.length, VK.Temp, type)) - 1];
  }

  /** It is set more than once. */
  variable(type: Type): Var {
    const v = this.fresh(type);
    v.index = CHANGES;
    return v;
  }

  number(type: Type, n: number): Var {
    return this.forms.p.constant(type, n, "");
  }

  block(): Block {
    return new Block(++this.count);
  }

  begin(b: Block): void {
    this.blocks.push((this.here = b));
  }

  put(op: Op, dst: Var | null, a: Var | null): Ins {
    const ins = new Ins(op, this.fn.pos);
    ins.dst = dst;
    ins.a = a;
    this.here.ins.push(ins);
    return ins;
  }

  /** A reference is a struct where it is known to be one. */
  suited(v: Var, type: Type): Var {
    const isTight = type.kind === TK.Class;
    if (v.type === type || (isTight ? v.type.kind !== TK.Any : type.kind !== TK.Any || v.type.cls?.name !== "Struct")) return v;
    if (this.nulls.has(v)) return this.use(this.forms.of("(): Struct {\nreturn NOTHING;\n}"), [])!;
    return this.use(this.forms.of(isTight ? "(a: unknown): Struct {\nreturn tightened(a);\n}" : "(a: Struct): unknown {\nreturn loosened(a);\n}"), [v])!;
  }

  readonly nulls = new Set<Var>();

  move(to: Var, from: Var): void {
    if (to !== from) this.put(Op.Mov, to, this.suited(from, to.type));
  }

  giveBack(v: Var | null): void {
    this.put(Op.Ret, null, v === null ? null : this.suited(v, this.fn.ret!));
  }

  /** What has just been called takes the place of this function. */
  passOn(result: Var | null): void {
    this.here.ins.at(-1)!.mayJump = true;
    this.giveBack(result);
  }

  copy(of: Var): Var {
    return this.put(Op.Mov, this.fresh(of.type), of).dst!;
  }

  jump(to: Block): void {
    this.put(Op.Jmp, null, null).to = to;
  }

  branch(test: Var, to: Block, other: Block): Ins {
    const ins = this.put(Op.Br, null, test);
    ins.to = to;
    ins.other = other;
    return ins;
  }

  choose(on: Var, cases: number[], targets: Block[], other: Block): void {
    if (cases.length === 0) return this.jump(other);
    const ins = this.put(Op.Switch, null, on);
    ins.cases = cases.slice();
    ins.targets = targets.slice();
    ins.other = other;
  }

  isZero(v: Var): Var {
    const ins = this.put(Op.Bin, this.fresh(this.forms.p.types.bool), v);
    ins.b = this.number(v.type, 0);
    ins.sub = B.Eq;
    return ins.dst!;
  }

  /** The instruction that has just computed it, if nothing else has been done since. */
  origin(v: Var): Ins | null {
    const last = this.here.ins.at(-1);
    return last !== undefined && last.dst === v && v.id === this.vars.length - 1 && v.index !== CHANGES ? last : null;
  }

  /** Of a test that is not needed for anything else */
  opposite(test: Var): Var {
    const made = this.origin(test), a = made?.a?.type;
    if (made?.op !== Op.Bin || made!.sub > B.Ne || !(a!.kind === TK.Int || a!.isWord64())) {
      this.put(Op.Un, this.fresh(test.type), test).sub = B.Not;
      return this.vars[this.vars.length - 1];
    }
    made!.sub = [B.Ge, B.Gt, B.Le, B.Lt, B.Ne, B.Eq][made!.sub - B.Lt];
    return test;
  }

  call(fn: Fn, args: Var[]): Var | null {
    const given = args.map((v, i) => this.suited(v, fn.params[i].type));
    const ins = this.put(Op.Call, fn.ret!.isUnit() ? null : this.fresh(fn.ret!), null);
    ins.fn = fn;
    ins.args = given;
    ins.throws = true;
    ins.handler = this.handler;
    return ins.dst;
  }

  throw(what: Var, handler: Block | null): void {
    const ins = this.put(Op.Throw, null, what);
    ins.throws = true;
    ins.handler = handler;
  }

  private end(form: Form, b: Block): Block {
    const known = this.ends.get(form.ends[b.order]);
    if (known !== undefined) return known;
    const made = this.block();
    made.cold = true;
    for (const ins of b.ins) made.ins.push(copyOf(ins, v => v, to => to));
    this.ends.set(form.ends[b.order], made);
    return made;
  }

  private transfer(from: Block, target: (b: Block) => Block): Var | null {
    const map = (v: Var): Var => (v.kind >= VK.Global ? v : (this.copies[v.id] ??= v.defs > 1 ? this.variable(v.type) : this.fresh(v.type)));
    for (const ins of from.ins) {
      if (ins.op === Op.Ret) return ins.a === null ? null : map(ins.a);
      const c = copyOf(ins, map, target);
      if (c.throws) c.handler ??= this.handler;
      this.here.ins.push(c);
    }
    return null;
  }

  private give(form: Form, args: Var[]): void {
    this.copies.length = 0;
    for (let i = 0; i < form.fn.vars.length; i++) this.copies.push(i < args.length ? args[i] : null);
  }

  /** What follows the test */
  tailOf(form: Form, args: Var[]): Var | null {
    this.give(form, args);
    return this.transfer(form.exit!, to => to);
  }

  use(form: Form, given: Var[]): Var | null {
    const all = form.fn.blocks, args = given.map((v, i) => this.suited(v, form.fn.params[i].type));
    if (all.length === 1 && form.exit !== null) return this.tailOf(form, args);
    if (form.ends[0] !== "") return this.jump(this.end(form, all[0])), null;
    this.give(form, args);
    const made = all.map(b => (form.ends[b.order] !== "" ? this.end(form, b) : b.order === 0 && !b.isLoop ? this.here : this.block()));
    const target = (b: Block): Block => made[b.order], open: Block[] = [];
    if (all[0].isLoop) this.jump(made[0]);
    for (const b of all) {
      while (open.length > 0 && open[open.length - 1].loopEnd <= b.order) target(open.pop()!).loopEnd = this.blocks.length;
      if (form.ends[b.order] !== "" || (b === form.exit && b.order > 0)) continue;
      if (made[b.order] !== this.here) this.begin(made[b.order]);
      this.here.cold ||= b.cold;
      this.here.isLoop ||= b.isLoop;
      if (b.isLoop) open.push(b);
      this.transfer(b, target);
    }
    for (const b of open) target(b).loopEnd = this.blocks.length;
    if (form.exit === null) return null;
    this.begin(target(form.exit));
    return this.transfer(form.exit, target);
  }

  /** Those from `first` on come before the others. */
  finish(first: int): void {
    const before = this.blocks.splice(first);
    for (const b of this.blocks) if (b.isLoop) b.loopEnd += before.length;
    for (const b of before) if (b.isLoop) b.loopEnd -= first;
    this.fn.blocks = [...before, ...this.blocks, ...this.ends.values()];
    this.fn.vars = this.vars.slice();
    for (let i = 0; i < this.fn.blocks.length; i++) this.fn.blocks[i].order = i;
  }
}
