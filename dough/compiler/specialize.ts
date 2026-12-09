"use dough";
import { getenv } from "dough";
import { echoed } from "./echo.ts";
import { Env, NOTHING } from "./env.ts";
import { Facts } from "./facts.ts";
import { Ask, ENTRY, Flow, Head, OTHER_CASES, Step, WHOLE_OR_MISSING } from "./flow.ts";
import { palsIn } from "./pals.ts";
import { LAST, Tracer } from "./habits.ts";
import { B, Block, Fn, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { ANY_INDEX, GROWS, HAS_GROWN, IS_BETWEEN, Loaded, Mark, Memory, Unmade } from "./memory.ts";
import { layOut, spreadCold, tidy } from "./order.ts";
import { Piece } from "./pieces.ts";
import { Program } from "./program.ts";
import { LONG, Abs, Answer, Residual, withMark, itself } from "./residual.ts";
import { DECLARED_FIELDS, FIRST_DECLARED, MARKED, Range } from "./stages.ts";
import { Found, Records } from "./steady.ts";
import { Lodger, Outline, Role, Subject, Template, eachOperand } from "./template.ts";
import { ClassInfo, Field, Rep, TK, Type } from "./types.ts";
import { HARMLESS, isCall } from "./vocabulary.ts";
import { How, Trail } from "./waiting.ts";

/** What code may take for granted. Where it turns out to be wrong, it goes on in a later world. */
export const enum World {
  Integers,
  Numbers,
  Anything,
}

const isOutside = (place: Place): boolean => place.deref || place.base.kind === VK.Global || (place.base.type.kind === TK.Slice && !place.isVar());

/** `recalls`: what is remembered of memory is loaded again, and compared. `number`: the field that a function has it in before it is ready. */
export const doubts = { number: "id", recalls: getenv("DOUGH_RECHECK") !== undefined };
const WRONG = "THE SPECIALIZER WAS WRONG";

export function tightenCopies(less: (usual: int, small: int, least: int) => int): void {
  MANY_VARIABLES = less(MANY_VARIABLES, 2000, 300);
  MOST_COPIES = less(MOST_COPIES, 2, 1);
  DEEP = less(DEEP, 2, 1);
  SMALL = less(SMALL, 400, 20);
}

export const enum Form {
  /** Called like the interpreter. */
  Whole,
  /** Likewise, and takes nothing for granted. The others hand over to it. */
  General,
  /** The interpreter hands over to it. */
  Reentry,
  /** Of a function that stops and goes on. */
  Resumed,
  Wrapper,
  Direct,
}

const OUTSIDE = -2;
const BAILING = -3;
/** Added to where a copy hands over: what has been read there does not lead back. */
export const AMISS = 0x40000000;
const SOMEWHERE = 1 << 24;
const VIEW = -2;
/** A string, as what its class is. */
export const FORM = -3;
/** Only for who has just asked whether it has stayed. */
const STAYING = -4;
const LENGTH = -5;
/** Of a rope that has been flattened. One is nothing without the other. */
const BASE = -6;
const START = -7;
/** In place of the slots of global variables. */
const GLOBALS = 1 << 30;
const NO_LARGE = Ask.Sign | Ask.Sum | Ask.Narrow;
/** A function of this size takes no more code than a call of it. */
const READS = new Set<string>("typedSub windowAt load16 load32 load64 bitOf bitsOf bitsOf32 floatOf floatOf32 rawOf rawOf32 sqrt floor ceil trunc abs clz32 fieldInOrder stackUsed".split(" "));

function upTo(count: int): int[] {
  const all: int[] = [];
  for (let i = 0; i < count; i++) all.push(i);
  return all;
}

/** One copy of the code for an instruction of the program. */
class Instance {
  readonly owned = new Map<Var, Var>();
  readonly shared = new Map<string, Block>();
  readonly copies = new Map<Block, int>();
  private readonly numbers = new Map<Unmade, int>();

  /** The same for the same objects in the same state */
  spellingOf(m: Memory): string {
    for (const u of m.unmade) if (!this.numbers.has(u)) this.numbers.set(u, this.numbers.size);
    return ":" + m.unmade.map(u => this.numbers.get(u)!).join() + ":" + m.made.map(v => v.id).join();
  }
}

/** A function of the interpreter that is being run in place of a call. */
class Opened {
  constructor(
    readonly id: int,
    readonly outline: Outline,
    readonly call: Ins,
    readonly block: Block,
    readonly index: int,
    readonly env: Env,
    readonly around: Opened | null,
    readonly atStart: Memory,
    readonly native: u32,
  ) {}
}

export class Return {
  constructor(
    readonly from: Block,
    readonly value: Abs,
    readonly world: World,
    readonly memory: Memory,
    readonly isAstray: boolean = false,
  ) {}
}

/** Where the copy of a function is part of the copy of its caller. */
/** Calling it takes more than doing what it does. */
export const TINY = 32;
let MANY_VARIABLES: int = Number(getenv("DOUGH_MANY") ?? 12000) | 0;
let MOST_COPIES: int = Number(getenv("DOUGH_JOINS") ?? 10) | 0;
const OWN_BUDGET = 1000;
const TELLS = getenv("DOUGH_DUMP") === "calls";
let DEEP: int = Number(getenv("DOUGH_DEEP") ?? 6) | 0;
let SMALL: int = Number(getenv("DOUGH_SMALL") ?? 100) | 0;
/** What is left to small functions. */
const RESERVE = Number(getenv("DOUGH_RESERVE") ?? 500) | 0;
const HEADS = getenv("DOUGH_HEADS") !== "0";
const RECURSIVE = Number(getenv("DOUGH_RECURSIVE") ?? 0) | 0;
/** Tiny functions that get back to themselves by way of so many forks would multiply. */
const MANY_FORKS = Number(getenv("DOUGH_FORKS") ?? 2) | 0;

/** From here on are the numbers of caches that belong to no instruction. */
export const EXTRA = 1 << 29;

export class Way {
  constructor(
    readonly from: Step,
    readonly to: int,
    readonly share: number,
  ) {}
}

export class Site {
  returns: Return[] = [];
  isProtected = false;
  isFirstRound = false;
  isInLoop = false;
  isCalm = false;
  /** Other functions are called from there as well. */
  isFork = false;
  /** The copy is not used before the function is ready. */
  isAwaited = false;
  /** Of all calls of the function. */
  share: number = 1;
  /** All that it has of the function. */
  head: Head | null = null;
  /** What the caller knew, and where it hands over with that. */
  before: State | null = null;
  again: Block | null = null;
  constructor(
    readonly caller: Evaluator,
    /** For the parameters of the interpreter. */
    readonly params: Abs[],
    readonly given: Abs[],
    readonly thrown: Block,
    readonly memory: Memory,
    readonly frame: Abs,
    /** What the frame notes for the call. */
    readonly position: number,
    readonly depth: i32,
  ) {}
}

/** An earlier instruction. The interpreter may as well start from there, because only registers have changed since. */
export class Anchor {
  constructor(
    readonly pc: int,
    readonly registers: Gc<(Abs | null)[]>,
    readonly memory: Memory,
  ) {}
}

const BLANK = new Memory();

export class State {
  env: Env = NOTHING;
  registers: (Abs | null)[] = [];
  written: int[] = [];
  /** The same, as the `Tracer` names them. */
  writtenAs: int[] = [];
  /** The call that follows is no reason to hand over. */
  stays = false;
  /** A text has another form than the profile says. */
  isUnseen = false;
  /** It assigns an element, which it takes to be there. */
  presumes = false;
  isAstray = false;
  /** In this instruction. */
  hasStrayed = false;
  apart = 0;
  /** This time nothing is taken for granted. */
  isTriedAgain = false;
  /** It is known which code is called, and that its copies cannot be used yet. */
  isUnready = false;
  /** What was known before the instruction. */
  atStart: Memory = BLANK;
  /** Where the instruction starts. */
  start = ENTRY;
  world = World.Integers;
  handler = -1;
  /** The block that has caught for it. */
  caught = -1;
  /** The instruction cannot be started over. */
  hasActed = false;
  /** Nor can the function. */
  hasEffects = false;
  anchor: Anchor | null = null;
  hasBranched = false;
  /** It knows more about the result than the other ways through the instruction. */
  staysApart = false;
  /** Where the built-in function that is run in place is called after all. */
  retreat: Block | null = null;
  /** The registers before the instruction. */
  given: Gc<(Abs | null)[]> = [];
  /** At the next block that several lead to. */
  rejoins = false;
  isCalm = false;
  /** The kinds that a value has turned out not to be. */
  tried: Var | null = null;
  ruledOut = 0;
  opened: Opened | null = null;
  /** The origin of the built-in function that has been called, or 0 */
  native: u32 = 0;
  /** The registers that have to be in memory before anything looks there. */
  owedFrom = 0;
  owedCount = 0;
  isOwed = false;
  /** Where the top of the stack has to go back to. */
  raisedFrom: Var | null = null;
  /** The code that is being copied has moved it. */
  isDisturbed = false;
  isFirstRound = false;
  /** Which of those that are written out. */
  round = 0;
  /** Which of the other copies of the loop it is in, from 1 on. */
  otherCase = 0;
  /** An instruction that has thrown what is caught. */
  from = -1;

  constructor(
    public pc: Abs,
    public memory: Memory = new Memory(),
    readonly instance: Instance = new Instance(),
  ) {}

  set(v: Var, a: Abs): void {
    this.env = this.env.with(v, a);
  }

  acts(does: boolean = true): void {
    this.hasActed ||= does;
    this.hasEffects ||= does;
    if (does) this.anchor = this.retreat = null;
  }

  copy(): State {
    const s = new State(this.pc, this.memory.copy(), this.instance);
    s.env = this.env;
    s.registers = this.registers.slice();
    s.written = this.written.slice();
    s.writtenAs = this.writtenAs.slice();
    s.atStart = this.atStart;
    s.given = this.given;
    s.staysApart = this.staysApart;
    s.retreat = this.retreat;
    s.stays = this.stays;
    s.isUnseen = this.isUnseen;
    s.presumes = this.presumes;
    s.isAstray = this.isAstray;
    s.hasStrayed = this.hasStrayed;
    s.apart = this.apart;
    s.isTriedAgain = this.isTriedAgain;
    s.isUnready = this.isUnready;
    s.start = this.start;
    s.world = this.world;
    s.handler = this.handler;
    s.caught = this.caught;
    s.hasActed = this.hasActed;
    s.hasEffects = this.hasEffects;
    s.anchor = this.anchor;
    s.hasBranched = this.hasBranched;
    s.rejoins = this.rejoins;
    s.isCalm = this.isCalm;
    s.isFirstRound = this.isFirstRound;
    s.round = this.round;
    s.otherCase = this.otherCase;
    s.from = this.from;
    s.tried = this.tried;
    s.ruledOut = this.ruledOut;
    s.opened = this.opened;
    s.native = this.native;
    s.owedFrom = this.owedFrom;
    s.owedCount = this.owedCount;
    s.isOwed = this.isOwed;
    s.raisedFrom = this.raisedFrom;
    s.isDisturbed = this.isDisturbed;
    return s;
  }
}

export class Shortage extends Error {}

class Work {
  constructor(
    readonly block: Block,
    readonly index: int,
    readonly state: State,
    readonly into: Block,
  ) {}
}

/** Runs the interpreter on what is known, and writes down what has to wait. */
export abstract class Evaluator extends Residual {
  readonly flow: Flow;
  discovers: boolean;
  tracer: Tracer | null = null;
  site: Site | null = null;
  form = Form.Whole;
  /** All that is copied of the function, if that is not all of it. */
  piece: Piece | null = null;
  private given: Abs[] = [];
  private frame: Abs | null = null;
  private firstScope: Abs | null = null;
  /** The registers, what was sent, and how. */
  private saved: Abs[] = [];
  /** The variables before this one are the same in every pass. */
  firstOwn = 0;
  /** Where this copy hands over. */
  readonly handovers = new Set<int>();
  private bail: Block | null = null;
  entry: Block;
  s: State;
  readonly lasting = new Map<Var, Abs>();
  private readonly homes = new Map<int, Var>();
  records = new Records();
  trail = new Trail();
  private readonly work: Work[] = [];
  private outside = new Instance();
  /** Which of the copies for the kinds of some registers is being written. */
  variant = 0;
  private where: Var | null = null;

  constructor(
    p: Program,
    readonly facts: Facts,
    readonly t: Template,
    readonly subject: Subject,
  ) {
    super(p, t.fn, subject.name());
    this.discovers = subject.flow === null;
    this.flow = subject.flow ??= new Flow(subject);
    this.entry = this.cur;
    this.s = new State(this.number(0));
  }

  /** The code in `cur` goes on with the instruction at `pc`. */
  abstract arrive(s: State, pc: int, isAgain?: boolean): void;
  /** The kinds that a profile knows: whether all, none or some of them are a `type`. */
  abstract expected(kinds: int, type: Type): Answer;

  /** Makes a copy of `callee` at `site`. Its first block. */
  abstract inline(callee: Subject, site: Site, form: Form): Block;
  abstract isInCalmLoop(pc: int): boolean;
  abstract closuresNamed(name: string): ClassInfo[];

  begin(fn: Fn, world: World): void {
    this.fn = fn;
    const site = this.site;
    if (site === null) {
      this.deferred.clear();
      this.names.clear();
      this.records = new Records();
      this.trail = new Trail();
      fn.blocks = [];
      fn.vars = [];
      fn.params = [];
    } else {
      site.returns = [];
    }
    this.work.length = 0;
    this.lasting.clear();
    this.homes.clear();
    this.outside = new Instance();
    this.where = null;
    this.bail = null;
    this.firstScope = null;
    this.handovers.clear();
    const s = new State(this.number(0));
    s.world = world;
    s.acts(site === null);
    if (site !== null) s.memory = site.memory.copy();
    for (let r = 0; r < this.subject.registers(); r++) s.registers.push(null);
    const param = (type: Type): Abs => {
      const made = new Var(fn.vars.length, VK.Param, type);
      made.index = fn.params.length;
      fn.vars.push(made);
      fn.params.push(made);
      made.type = this.withoutMark(type);
      if (made.type !== type) this.promised.push(new Mark(made, type.lo, type.hi, true));
      return new Abs(made);
    };
    this.promised = [];
    const isDirect = site === null && this.form === Form.Direct && !this.discovers;
    for (const v of this.t.fn.params) {
      if (site !== null) this.lasting.set(v, site.params[v.index]);
      else if (!isDirect || this.t.isPassed(this.subject, v)) this.lasting.set(v, param(isDirect && v === this.t.self ? this.subject.signature[0] : v.type));
      else this.lasting.set(v, v === this.t.self ? this.only(this.ts.undef) : v.type.kind === TK.Struct ? this.structure(v, null) : v.type.kind !== TK.Union ? new Abs(v) : this.only(v.type.has(TK.Null) ? this.ts.nul : this.ts.undef));
    }
    this.frame = site?.frame ?? (isDirect ? param(this.t.setsPosition.place!.projs[0].index!.type) : null);
    this.firstOwn = fn.vars.length;
    this.given = site?.given.slice() ?? (isDirect ? this.subject.signature.slice(1).map(param) : []);
    this.recall(s.memory);
    this.entry = this.block(false);
    this.cur = this.entry;
    this.s = s;
    if (this.isGiven() && this.subject.field("needsArguments") !== 0) this.lasting.set(this.t.fn.params[3], this.givenAsArguments());
    if (this.isGiven() && this.subject.field("only") !== 0) this.lasting.set(this.t.fn.params[1], this.onlyClosure());
    if (!this.discovers) {
      const own = this.lasting.get(this.t.fn.params[1])!.inRegister(-1);
      own.tell().callee = this.subject;
      this.lasting.set(this.t.fn.params[1], own);
    }
    this.run(this.t.fn.blocks[0], s, this.entry);
  }

  /** What callers have seen to. */
  private promised: Mark[] = [];

  recall(m: Memory): void {
    for (const mark of this.root().promised) if (m.markOf(mark.origin) === null) m.marks.push(mark);
  }

  /** As if they were in registers after the last. */
  private givenAsArguments(): Abs {
    const args = this.structure(this.t.fn.params[3], null);
    const [base, length] = args.v.type.cls!.fields.slice();
    const top = this.sample(this.t.getsTop, [this.sample(this.t.stack, [])!])!;
    this.cur.last().isStable = true;
    const sum = this.integers(B.Add, top, this.number(this.subject.registers()).v, this.ts.int, false);
    const conv = this.emit(Op.Conv, base.type, sum.v, null);
    conv.checked = conv.isStable = true;
    const at = new Abs(conv.dst!);
    at.offset = this.subject.registers();
    args.parts!.set(base, at);
    args.parts!.set(length, this.number(this.given.length));
    return args;
  }

  private onlyClosure(): Abs {
    const table = this.sample(this.t.closures, [])!;
    const step = new Proj(PK.Index, null, this.number(this.subject.field("only")).v, table.type, table.type.elem!);
    const load = this.emit(Op.Load, step.type, null, null);
    load.place = new Place(table, true, [step], step.type);
    const sure = this.emit(Op.Conv, this.t.fn.params[1].type, load.dst, null);
    load.isStable = sure.isStable = sure.checked = true;
    return new Abs(sure.dst!);
  }

  private isGiven(): boolean {
    return !this.discovers && (this.site !== null || this.form === Form.Direct);
  }

  isUnsettled(): boolean {
    return this.s.raisedFrom !== null || this.s.isDisturbed;
  }

  run(from: Block, s: State, into: Block): void {
    this.work.push(new Work(from, 0, s, into));
    this.catchUp();
  }

  catchUp(): void {
    while (this.work.length > 0) {
      const w = this.work.pop()!;
      this.s = w.state;
      this.cur = w.into;
      if (this.s.memory.unmade.length > 0) this.root().trail.expect(this.cur, this.s.memory);
      let next: Block | null = this.rest(w.block, w.index);
      while (next !== null) next = this.enters(next) ? this.rest(next, 0) : null;
    }
  }

  home(register: int, type: Type): Var {
    const key = type.id * 16777216 + register;
    let v = this.homes.get(key);
    if (v === undefined) {
      v = this.temp(type);
      v.name = "r" + register;
      v.isSetAgain = true;
      this.homes.set(key, v);
    }
    return v;
  }

  atHome(register: i32, type: Type): Abs {
    const a = new Abs(this.home(register, type));
    a.home = a.v;
    a.register = register;
    return a;
  }

  store(a: Abs, register: int, type: Type): void {
    this.put(a, this.home(register, type));
  }

  put(a: Abs, home: Var): void {
    if (a.home !== home) this.mov(home, this.as(a, home.type));
    else if (doubts.recalls && a.v !== home) this.isStill(home, a);
  }

  // ── variables ──

  private get(v: Var): Abs {
    if (v.kind >= VK.Global) return this.outsider(v);
    return (v.isPeculiar ? null : this.s.env.get(v)) ?? this.lookUp(v);
  }

  private lookUp(v: Var): Abs {
    if (v === this.t.pc) return this.s.pc;
    if (v === this.t.scope) this.tracer?.reads(LAST, this.s.registers.length - 1, this.s.writtenAs);
    if (v === this.t.scope) return this.read(this.s.registers.length - 1);
    return this.s.env.get(v) ?? this.lasting.get(v) ?? new Abs(this.owned(v));
  }

  private outsider(v: Var): Abs {
    if (v.kind !== VK.Const) return new Abs(v);
    if (v.type.kind === TK.F64 && this.p.numberType(v.num) !== v.type) return this.double(this.number(v.num));
    return v.type.kind === TK.Int && !v.type.isSingleton() ? this.number(v.num) : itself(v);
  }

  private operand(v: Var): Var {
    const a = this.get(v);
    const parts = a.parts;
    if (a.isEmptyList) return this.makeList(v);
    if (parts === null) return this.as(a, v.type);
    const made = this.emit(Op.Zero, v.type, null, null).dst!;
    for (const [f, part] of [...parts]) {
      const place = new Place(made, false, [new Proj(PK.Field, f, null, v.type, f.type)], f.type);
      this.emit(Op.Store, null, this.as(part, f.type), null).place = place;
    }
    return made;
  }

  private makeList(v: Var): Var {
    const made = this.owned(v);
    this.emit(Op.Zero, null, null, null).dst = made;
    this.s.set(v, new Abs(made));
    return made;
  }

  private outline(): Outline {
    return this.s.opened?.outline ?? this.t;
  }

  private needsStorage(v: Var): boolean {
    return v.isSolid;
  }

  private owned(v: Var): Var {
    let mine = this.s.instance.owned.get(v);
    if (mine === undefined) {
      mine = this.temp(v.type);
      mine.zeroed = v.zeroed;
      mine.isSetAgain = true;
      this.s.instance.owned.set(v, mine);
    }
    return mine;
  }

  private set(v: Var, value: Abs): void {
    if (v.isPeculiar) this.assign(v, value);
    else this.s.set(v, value);
  }

  private assign(v: Var, value: Abs): void {
    let a = value;
    if (v.name !== "" && this.s.opened === null && a.role !== Role.Cache && (v.role !== a.role || v.name === "base")) {
      a = value.inRegister(value.register);
      a.role = v.role;
      a.parts = value.parts;
      a.offset = v.name === "base" ? 0 : value.offset;
    }
    if (v === this.t.scope) {
      this.s.registers[this.s.registers.length - 1] = value.inRegister(this.s.registers.length - 1);
      this.s.written.push(this.s.registers.length - 1);
      this.s.writtenAs.push(LAST);
      if (this.s.start === ENTRY) this.firstScope ??= value;
    } else if (v === this.t.pc) {
      this.s.pc = a;
    } else if (!v.lasts) {
      this.s.set(v, a);
    } else if (this.s.start === ENTRY && this.keepsValue(v) && (this.form !== Form.General || a.isConst())) {
      this.lasting.set(v, a);
      this.tracer?.lasts(a.v);
    } else {
      let kept = this.lasting.get(v);
      if (this.discovers && this.s.start >= 0) this.flow.assigned.add(v.id);
      if (this.s.start >= 0) this.tracer?.assigns(v.id);
      if (kept === undefined) {
        kept = new Abs(this.temp(v.type));
        kept.v.isSetAgain = true;
        kept.role = a.role;
        kept.offset = a.offset;
        this.lasting.set(v, kept);
      }
      this.mov(kept.v, this.as(a, v.type));
      this.s.memory.assigned(kept.origin);
      this.s.acts(this.s.start >= 0);
    }
  }

  private keepsValue(v: Var): boolean {
    return v.defs === 1 || (!this.discovers && !this.flow.assigned.has(v.id) && this.form !== Form.General);
  }

  /** The value of a variable that is about to change. */
  private snapshot(v: Var): Abs {
    const a = this.get(v);
    if (v.defs === 1 || a.isConst() || !v.lasts || v === this.t.pc || this.keepsValue(v)) return a;
    return new Abs(this.emit(Op.Mov, v.type, a.v, null).dst!);
  }

  turnsOut(a: Abs, same: Abs): Abs {
    if (!this.discovers) this.root().records.found.push(new Found(this.cur, a.v, same.v));
    return same;
  }

  private learn(old: Abs, now: Abs, lasts: boolean): void {
    const s = this.s;
    const alsoRegister = lasts && !this.isCool() && (this.form !== Form.General || this.discovers || (s.start >= 0 && this.subject.onlyTests(s.start)));
    const r = old.register;
    const held = r >= 0 && r < s.registers.length ? s.registers[r] : null;
    const known = alsoRegister && held !== null && held.v === old.v ? now.inRegister(r) : now;
    if (known !== now) s.registers[r] = known;
    s.env = s.env.replaced(old.v, known);
    if (alsoRegister) this.replace(old.v, now.inRegister(-1));
    if (!alsoRegister || !this.isOuter(old.origin) || now.v.type === old.v.type || now.isConst()) return;
    s.memory.forgetTyped(v => v === old.origin);
    s.memory.typed.push(old.origin, now.v);
  }

  // ── objects that are not made yet ──

  private deferred = new Map<string, Abs>();
  private names = new Map<Var, string>();

  private defer(ins: Ins, from: Var, step: string): Abs {
    const root = this.root();
    const key = (from.kind === VK.Global ? from.name : "" + from.id) + step;
    let a = root.deferred.get(key);
    if (a === undefined) {
      const how = ins.clone();
      how.module = ins.module ?? this.origin.module;
      how.a = from;
      if (ins.place !== null) how.place = new Place(from, ins.place.deref, this.stepsOf(ins.place), ins.place.type);
      a = new Abs(this.temp(ins.dst!.type));
      root.deferred.set(key, a);
      a.v.recipe = how;
      const name = from.kind === VK.Global ? from.name : root.names.get(from);
      if (name !== undefined) root.names.set(a.v, name + step);
    }
    return a.inRegister(-1);
  }

  private fetch(v: Var, how: Ins): Var {
    const from = this.real(how.a!);
    const c = how.clone();
    c.module = how.module ?? this.like.module;
    c.dst = this.temp(v.type);
    c.isStable = true;
    if (how.op === Op.Load || how.op === Op.Borrow) c.place = new Place(from, how.place!.deref, how.place!.projs.slice(), how.place!.type);
    else if (how.op === Op.Prim) c.args = [from];
    else c.a = from;
    c.checked &&= how.op !== Op.Conv || !this.ts.isSubtype(from.type, v.type);
    this.cur.ins.push(c);
    this.s.memory.fetched.push(v, c.dst);
    this.root().records.standsFor.set(c.dst, v);
    return c.dst;
  }

  private isPlainNumber(t: Type): boolean {
    return t.isNumber() || t.kind === TK.Bool;
  }

  private isDeferred(a: Abs): boolean {
    return a.v.recipe !== null;
  }

  /** The family that lists `shape`. */
  private familyOf(shape: Abs): Var | null {
    const list = (shape.v.recipe?.a ?? shape.v).recipe;
    return list?.place?.projs.at(0)?.field?.name === "shapes" ? list.a : null;
  }

  real(v: Var): Var {
    const m = this.s.memory;
    const how = v.recipe;
    if (how !== null) return m.fetchedFor(v) ?? this.fetch(v, how);
    const u = m.unmadeAs(v);
    return u === null ? (m.madeFor(v) ?? v) : this.make(u);
  }

  /** See `Turn`. */
  note(old: Unmade | null, now: Unmade | null, how: How = How.Changes): void {
    this.root().trail.note(this.cur, old, now, how);
  }

  private letWait(u: Unmade): void {
    this.note(null, u);
    this.s.memory.unmade.push(u);
  }

  change(u: Unmade, how: How = How.Changes): void {
    this.note(this.s.memory.unmadeAs(u.v), u, how);
    this.s.memory.update(u);
  }

  private replace(old: Var, now: Abs): void {
    const m = this.s.memory;
    m.replace(old, now);
    if (m.unmade.length > 0) for (const u of m.unmade.slice()) for (let i = 0; i < u.parts.length; i++) if (u.parts[i]?.v === old && !u.isSum()) this.change(m.unmadeAs(u.v)!.with(i, now), How.Restates);
  }

  private make(u: Unmade): Var {
    const m = this.s.memory;
    this.note(u, null);
    const origin = this.origin;
    const cls = u.v.type.cls!;
    this.origin = u.made;
    if (u.isSum()) {
      const sum = u.isCall() ? this.callOf(u.made.fn!, u.parts.map(part => part!)) : this.add(u.parts.map(part => part!));
      m.unmade = m.unmade.filter(other => other !== u);
      m.made.push(u.v, sum);
      this.root().records.standsFor.set(sum, u.v);
      this.origin = origin;
      return sum;
    }
    const list = u.list();
    const early = u.parts.map((part, i) => (part === null || i === list?.index || this.needs(part, u, new Set<Var>()) ? null : this.as(part, u.typeOf(i))));
    const elements = early.slice(cls.fields.length);
    const lodger = elements.length === 0 || list === null ? undefined : this.t.lodgers.find(it => it.room.owner.base === cls && it.room.type.room >= elements.length);
    const filled = list === null || lodger !== undefined || elements.includes(null) ? null : this.listOf(list, elements.map(v => v!));
    const cell = this.emit(Op.New, lodger?.room.owner.type ?? u.v.type, u.size?.v ?? null, null).dst!;
    this.cur.last().name = u.site;
    this.cur.last().stage = u.stage;
    this.cur.last().final = u.final;
    const object = lodger === undefined ? cell : this.emit(Op.Conv, u.v.type, cell, null).dst!;
    m.unmade = m.unmade.filter(other => other !== u);
    if (u.stage !== 0) m.mark(u.v, MARKED + u.stage, MARKED + u.stage);
    m.made.push(u.v, object);
    this.root().records.standsFor.set(object, u.v);
    let tail: Var | null = null;
    for (let i = 0; i < (list === null ? u.parts.length : cls.fields.length); i++) {
      const part = u.parts[i];
      if (part === null && u.stage !== 0 && cls.fields[i].owner === this.p.staged) m.note(new Loaded(u.v, cls.fields[i], -1, this.only(this.ts.nul), false));
      if (i === u.emptyList()?.index) this.moveList(object, cls.fields[i], this.listOf(cls.fields[i], []));
      if (part === null || i === (list ?? u.emptyList())?.index) continue;
      const field = i < cls.fields.length ? cls.fields[i] : cls.tail!;
      const index = i < cls.fields.length ? -1 : i - cls.fields.length;
      const type = index < 0 ? field.type : field.type.elem!;
      const step = new Proj(index < 0 ? PK.Field : PK.Index, index < 0 ? field : null, index < 0 ? null : this.number(index).v, index < 0 ? object.type : field.type, type);
      const value = early[i] ?? this.as(part, type);
      const store = this.emit(Op.Store, null, value, null);
      store.place = new Place(index < 0 ? object : (tail ??= this.tailBefore(store, u)), true, [step], type);
      store.init = true;
      if (part.lore.tailOf === null) m.note(new Loaded(u.v, index < 0 ? field : this.aliasOfTail(u), index, part, false));
    }
    if (lodger !== undefined) this.lodge(cell, list!, lodger, elements.map((v, i) => v ?? this.as(u.parts[cls.fields.length + i]!, list!.type.elem!)));
    else if (list !== null) this.moveList(object, list, filled ?? this.listOf(list, u.parts.slice(cls.fields.length).map(part => this.as(part!, list.type.elem!))));
    this.origin = origin;
    return object;
  }

  /** Whether `a` cannot be had before `u` is made. */
  private needs(a: Abs, u: Unmade, seen: Set<Var>): boolean {
    if (a.lore.tailOf !== null || a.listOf !== null || a.parts !== null || a.v === u.v) return true;
    const other = this.s.memory.unmadeAs(a.v);
    if (other === null || seen.has(a.v)) return false;
    seen.add(a.v);
    return other.parts.some(part => part !== null && part.lore.tailOf !== other.v && part.listOf !== other.v && this.needs(part, u, seen));
  }

  private add(pieces: Abs[]): Var {
    const isPlain = pieces.every(piece => piece.v.type.kind === TK.Str);
    const fn = this.named(pieces.length === 1 ? "$intText" : pieces.length > 3 ? "sum5" : !isPlain ? "sum" + pieces.length : pieces.length === 2 ? "$concat" : "texts3Again");
    return this.callOf(fn, pieces);
  }

  private callOf(fn: Fn, pieces: Abs[], result: Type = this.ts.str): Var {
    const args = fn.params.map((p, i) => this.as(i < pieces.length ? pieces[i] : this.only(this.ts.strLit("")), p.type));
    const call = this.emit(Op.Call, result, null, null);
    call.fn = fn;
    call.args = args;
    return call.dst!;
  }

  private named(name: string): Fn {
    if (!this.t.library.has(name)) this.t.library.set(name, this.facts.reach.fns.find(fn => fn.name === name && fn.module.isLib)!);
    return this.t.library.get(name)!;
  }

  private piecesOf(a: Abs): Abs[] {
    const u = this.s.memory.unmadeAs(a.v);
    return u !== null && !u.isCall() ? u.parts.map(part => part!) : [a.inRegister(-1)];
  }

  growing(parts: Abs[]): Abs {
    const made = new Ins(Op.Call, this.origin.pos);
    made.fn = this.named("growing");
    made.module = made.fn.module;
    const text = new Abs(this.temp(this.ts.str));
    this.letWait(new Unmade(text.v, made, "", null, parts.map<Abs | null>(part => part.inRegister(-1)), 0, GROWS));
    return text;
  }

  startsToGrow(text: Abs): Abs {
    const empty = new Abs(this.as(this.only(this.ts.strLit("")), this.named("growing").params[1].type));
    return this.growing([text, empty, this.number(0)]);
  }

  /** What `appended` asks. */
  private tellsOfGrowth(ins: Ins): boolean {
    const name = ins.fn!.name;
    const part = ["headOf", "bufferOf", "usedOf"].indexOf(name);
    if (!ins.fn!.module.isLib || (part < 0 && name !== "isGrowing" && name !== "isOneUnit" && name !== "growing")) return false;
    const text = this.get(ins.args[0]);
    const u = this.s.memory.unmadeAs(text.v);
    if (name === "isGrowing") this.set(ins.dst!, this.boolean(u?.isCall() === true && u.final === GROWS && this.s.world !== World.Anything));
    else if (name === "isOneUnit") this.set(ins.dst!, this.boolean(this.unitOf(text) !== null));
    else if (name === "growing") this.set(ins.dst!, this.growing(ins.args.map(a => this.get(a))));
    else this.set(ins.dst!, u!.parts[part]!);
    if (name === "usedOf") this.change(new Unmade(u!.v, u!.made, "", null, u!.parts, 0, HAS_GROWN));
    return true;
  }

  private tellsOfParts(ins: Ins): boolean {
    const name = ins.fn!.name, part = ["unitsAround", "startAmongUnits"].indexOf(name);
    if (!ins.fn!.module.isLib || (part < 0 && name !== "isBetween" && name !== "isOnlyCompared")) return false;
    const u = name === "isOnlyCompared" ? null : this.s.memory.unmadeAs(this.get(ins.args[0]).v);
    if (name === "isOnlyCompared") this.set(ins.dst!, this.boolean(!this.discovers && this.s.world !== World.Anything && this.s.start >= 0 && this.subject.isOnlyCompared(this.s.start)));
    else if (name === "isBetween") this.set(ins.dst!, this.boolean(u?.isCall() === true && u.final === IS_BETWEEN));
    else this.set(ins.dst!, u!.parts[part]!);
    return true;
  }

  private between(ins: Ins): boolean {
    const text = new Abs(this.temp(this.ts.str));
    const parts = ins.args.map<Abs | null>(a => this.get(a).inRegister(-1));
    this.letWait(new Unmade(text.v, ins, "", null, parts, 0, IS_BETWEEN));
    this.set(ins.dst!, text);
    return true;
  }

  private lengthBetween(u: Unmade): Abs {
    const length = this.integers(B.Sub, u.parts[2]!.v, u.parts[1]!.v, this.ts.int, false);
    const low = this.emit(Op.Un, this.ts.i32, length.v, null);
    low.sub = B.ToInt32;
    return this.integers(B.And, low.dst!, this.number(2147483647).v, this.ts.len, false);
  }

  /** The string is put off, so that what is added to it can be added at the same time. */
  private putOff(ins: Ins): boolean {
    const isSum = ins.fn!.name === "$concat" || ins.fn!.name === "sum5";
    if (this.discovers || this.s.world === World.Anything || this.s.start < 0 || !ins.fn!.module.isLib) return false;
    if (ins.fn!.name === "textBetween") return this.between(ins);
    if (!isSum && (ins.fn!.name !== "$intText" || !this.fitsI32(this.get(ins.args[0]).v.type))) return false;
    const given = ins.args.map(v => this.get(v));
    if (given.some(a => a.v.type.kind !== TK.Str && a.v.type.kind !== TK.Int)) return false;
    for (const each of given) if (given.flatMap(a => this.piecesOf(a)).length > 5) this.real(each.v);
    const pieces: Abs[] = [];
    const text = (a: Abs): string => (a.v.type.kind === TK.Int ? String(a.v.num) : a.v.str);
    for (const piece of given.flatMap(a => this.piecesOf(a))) {
      if (!piece.isConst()) pieces.push(piece);
      else if (pieces.at(-1)?.isConst() === true) pieces.push(this.only(this.ts.strLit(text(pieces.pop()!) + text(piece))));
      else if (text(piece) !== "") pieces.push(this.only(this.ts.strLit(text(piece))));
    }
    if (pieces.length === 0) pieces.push(this.only(this.ts.strLit("")));
    const isOne = pieces.length === 1 && pieces[0].v.type.kind === TK.Str;
    const sum = isOne ? pieces[0] : new Abs(this.temp(this.ts.str));
    if (!isOne) this.letWait(new Unmade(sum.v, ins, "", null, pieces.map<Abs | null>(piece => piece), 0, 0));
    this.set(ins.dst!, sum);
    return true;
  }

  /** `load` reads the length of a string. A number counts as long as it can be. */
  private lengthOfSum(pieces: Abs[], load: Ins): Abs {
    let sum = this.number(0);
    for (const piece of pieces) {
      const u = this.s.memory.unmadeAs(piece.v);
      if (u !== null) {
        const both = u.final === IS_BETWEEN ? this.lengthBetween(u) : this.integers(B.Add, this.lengthOfSum([u.parts[0]!], load).v, u.parts[2]!.v, this.ts.int, false);
        sum = piece === pieces[0] ? both : this.integers(B.Add, sum.v, both.v, this.ts.int, false);
        continue;
      }
      let length = this.number(piece.v.type.kind === TK.Int ? 11 : piece.isConst() ? piece.v.str.length : 1);
      if (piece.v.type.kind !== TK.Int && !piece.isConst() && piece.lore.unit === null) {
        const step = load.place!.projs[0];
        const known = this.s.memory.find(piece.origin, step.field, -1);
        if (known === null) this.sample(load, []);
        if (known === null) this.cur.last().place = new Place(this.real(piece.v), true, [step], load.place!.type);
        length = known ?? new Abs(this.cur.last().dst!);
        if (known === null) this.s.memory.note(new Loaded(piece.origin, step.field, -1, length, true));
      }
      sum = piece === pieces[0] ? length : this.integers(B.Add, sum.v, length.v, this.ts.int, false);
    }
    return sum;
  }

  private listOf(list: Field, values: readonly Var[]): Var {
    const made = this.emit(Op.Zero, list.type, null, null).dst!;
    if (values.length > 0) {
      const view = this.emit(Op.Borrow, this.ts.borrowed(list.type), null, null);
      view.place = new Place(made, false, [], list.type);
      this.sample(this.t.reserves, [view.dst!, this.number(values.length).v]);
      for (const v of values) this.sample(this.t.pushes, [view.dst!, v]);
    }
    return made;
  }

  private lodge(cell: Var, list: Field, it: Lodger, values: Var[]): void {
    const [type, field] = [it.room.type, (f: Field): Place => new Place(cell, true, [new Proj(PK.Field, f, null, cell.type, f.type)], f.type)];
    const row = this.emit(Op.Zero, type, null, null).dst!;
    for (const [i, v] of values.entries()) this.emit(Op.Store, null, v, null).place = new Place(row, false, [new Proj(PK.Index, null, this.number(i).v, type, type.elem!)], type.elem!);
    this.moveList(cell, list, this.listOf(list, []));
    const fill = this.emit(it.fills.op, null, row, null);
    [fill.place, fill.init] = [field(it.room), true];
    const [to, from] = [this.emit(Op.Borrow, this.ts.borrowed(list.type), null, null), this.emit(Op.Borrow, it.views.dst!.type, null, null)];
    [to.place, from.place] = [field(list), field(it.room)];
    this.sample(it.lodges, [to.dst!, from.dst!, this.number(values.length).v]);
  }

  private moveList(object: Var, list: Field, made: Var): void {
    const move = this.emit(Op.MoveIn, null, made, null);
    move.place = new Place(object, true, [new Proj(PK.Field, list, null, object.type, list.type)], list.type);
    move.init = true;
  }

  /** The object that is not made yet whose list the first steps of `place` lead to. */
  private listAt(place: Place, base: Abs): Unmade | null {
    const u = this.s.memory.unmadeAs(base.listOf ?? base.v);
    return u !== null && (base.listOf !== null || (place.projs.length > 0 && place.projs[0].field === u.list())) ? u : null;
  }

  private startList(ins: Ins): boolean {
    const place = ins.place!;
    const u = this.s.memory.unmadeAs(this.get(place.base).v);
    const field = place.projs.length === 1 ? place.projs[0].field : null;
    if (u === null || field === null || !this.get(ins.a!).isEmptyList || (u.list() ?? u.emptyList()) !== null || field.type.elem !== this.t.pushes.ty) return false;
    const mark = new Abs(this.temp(field.type));
    mark.tell().tailOf = u.v;
    this.change(u.with(field.index, mark));
    return true;
  }

  /** False if it takes the list itself. */
  private changeList(ins: Ins): boolean {
    const object = ins.args.length > 0 ? this.get(ins.args[0]).listOf : null;
    const u = object === null ? null : this.s.memory.unmadeAs(object);
    if (u === null) return false;
    if (ins.name === "vecReserve") return this.get(ins.args[1]).isConst();
    if (ins.name === "vecPush" && u.count() < 16) {
      this.change(u.with(u.parts.length, this.get(ins.args[1]).inRegister(-1)));
    } else if (ins.name === "vecPop" && u.count() > 0) {
      this.set(ins.dst!, u.parts.at(-1)!);
      this.change(u.withoutLast());
    } else {
      return false;
    }
    this.s.acts(!this.get(ins.args[0]).isFresh);
    return true;
  }

  private tailBefore(store: Ins, u: Unmade): Var {
    this.cur.ins.pop();
    const tail = this.emit(Op.Prim, u.v.type.cls!.tail!.type, null, null);
    tail.name = "tail";
    tail.ty = u.v.type;
    tail.args = [this.real(u.v)];
    this.cur.ins.push(store);
    return tail.dst!;
  }

  /** The field by which the elements are found. */
  private aliasOfTail(u: Unmade): Field {
    const i = u.parts.findIndex((part, k) => part?.lore.tailOf === u.v && k !== u.emptyList()?.index);
    return i < 0 ? u.v.type.cls!.tail! : u.v.type.cls!.fields[i];
  }

  /** From here on, what stood for an object holds it. */
  pin(isWanted: (v: Var) => boolean): void {
    const m = this.s.memory;
    for (const u of m.unmade.slice()) if (isWanted(u.v)) this.real(u.v);
    for (let i = m.made.length - 2; i >= 0; i -= 2) {
      if (!isWanted(m.made[i])) continue;
      const [v, object] = m.made.splice(i, 2);
      this.mov(v, object);
    }
  }

  isOuter(v: Var): boolean {
    return this.site !== null && v.id < this.firstOwn;
  }

  private allocation(ins: Ins): void {
    const size = ins.a === null ? null : this.get(ins.a);
    const cls = ins.dst!.type.cls!;
    const canWait = (size === null || (size.isConst() && size.v.num <= (cls.name === "Resumable" ? 64 : 32))) && !cls.isClosure && !cls.lodges && this.s.world !== World.Anything && this.s.start >= 0;
    const site = cls.name === "Closure" || cls.name === "Scope" || cls.name === "JSPromise" ? this.subject.field("id") + ":" + this.s.start : "";
    if (!canWait || this.root().madeAtOnce.has(site) || this.discovers || this.needsStorage(ins.dst!)) {
      this.copy(ins);
    } else {
      const v = this.temp(ins.dst!.type);
      if (site !== "" && this.subject.isHot(this.s.start, this.site?.share ?? 1)) this.root().busy.add(site);
      this.letWait(new Unmade(v, ins, site, size, upTo(cls.fields.length + ((size?.v.num ?? 0) as int)).map(() => null), 0, 0));
      this.set(ins.dst!, new Abs(v));
    }
    this.get(ins.dst!).isFresh = true;
    if (size !== null) this.get(ins.dst!).tell().size = size;
  }

  private readonly madeAtOnce = new Set<string>();
  private readonly busy = new Set<string>();

  /** Putting it off is only worth so much code. True if that is news. */
  makesTooOften(): boolean {
    layOut(this.fn);
    const counts = new Map<string, int>();
    for (const b of this.fn.blocks) for (const ins of b.ins) if (ins.op === Op.New && ins.name !== "") counts.set(ins.name, (counts.get(ins.name) ?? 0) + 1);
    const size = this.madeAtOnce.size;
    for (const [site, count] of counts) if (count > (this.busy.has(site) ? 200 : 12)) this.madeAtOnce.add(site);
    return this.madeAtOnce.size > size;
  }

  /** Which part of an object that is not made yet, or -1. */
  private partAt(place: Place, base: Abs): int {
    const holder = this.listAt(place, base);
    const last = holder === null || place.projs.length !== (base.listOf === null ? 2 : 1) ? null : this.get(place.projs.at(-1)!.index!);
    if (holder !== null) return last?.isConst() === true && last.v.num >= 0 && last.v.num < holder.count() ? holder.parts.length - holder.count() + (last.v.num as int) : -1;
    const u = this.s.memory.unmadeAs(base.lore.tailOf ?? base.v);
    if (u === null || u.isSum() || place.projs.length !== 1 || !this.ts.isCopy(place.type) || place.type.kind === TK.Struct) return -1;
    const step = place.projs[0];
    if (step.field !== null) return step.field.index;
    const index = this.get(step.index!);
    return index.isConst() && index.v.num >= 0 && index.v.num < u.size!.v.num ? u.v.type.cls!.fields.length + (index.v.num as int) : -1;
  }

  private tailOfUnmade(ins: Ins, object: Abs): Abs {
    const tail = this.defer(ins, object.v, "tail");
    tail.tell().tailOf = object.v;
    return tail;
  }

  // ── registers ──

  widest(r: int): Type {
    return r === this.subject.registers() - 1 ? this.t.scope.type : this.ts.any;
  }

  read(r: i32): Abs {
    const s = this.s;
    if (r >= s.registers.length) return r - s.registers.length < this.given.length ? this.given[r - s.registers.length] : this.only(this.ts.undef);
    let a = s.registers[r];
    if (a === null && this.isResident(r)) a = this.fromMemory(this.inMemory(this.registerWindow(), r), r);
    if (a === null && !this.discovers && s.start >= 0) throw new Error(`Register ${r} of ${this.fn.name} was not known to be read at ${s.start} by ${this.subject.unit(s.start) & 0xff}`);
    if (a === null && !this.discovers) return this.only(this.ts.undef);
    if (a === null) {
      this.flow.read(s.start, r);
      a = this.atHome(r, this.widest(r));
    }
    if (a.v === a.home) {
      const copy = new Abs(this.emit(Op.Mov, a.v.type, a.v, null).dst!);
      copy.home = a.home;
      copy.isLarge = a.isLarge;
      const mark = s.memory.markOf(a.v);
      if (mark !== null) s.memory.mark(copy.v, mark.low, mark.high, mark.isDoubtful);
      copy.register = r;
      a = copy;
    }
    s.registers[r] = a;
    return a;
  }

  isResident(r: int): boolean {
    return this.piece !== null && !this.discovers && this.piece.resident.has(r);
  }

  private fromMemory(place: Place, r: int): Abs {
    const ins = this.emit(Op.Load, this.ts.any, null, null);
    ins.place = place;
    return new Abs(ins.dst!).inRegister(r);
  }

  /** On the way to `pc`. */
  writeThrough(s: State, pc: int): void {
    this.s = s;
    const written = [...new Set<i32>(s.written.map<i32>(r => r | 0))].filter(r => this.isResident(r) && this.flow.step(pc).live[r] !== 0);
    if (written.length > 0) this.expose(this.registerWindow(), written, written);
  }

  /** What is at hand takes no waiting for, and more is known about it. */
  private orReceiver(value: Abs): Abs {
    const s = this.s;
    const whose = s.start < 0 || s.hasActed || s.isAstray || s.world === World.Anything || this.discovers ? null : this.subject.leadsBackTo(s.start);
    let site = whose === null ? null : this.site;
    while (site !== null && site.caller.subject !== whose) site = site.caller.site;
    if (site === null) return value;
    const self = site.before!.registers.at(whose!.field("placeOfThis") | 0) ?? site.caller.lasting.get(this.t.self)!;
    if (self.origin === value.origin || self.isConst() || this.isEitherUnmade(self, value)) return value;
    const same = this.sameWord(value, self, this.ts.any);
    if (same.isConst()) return value;
    this.provided(same.v, () => {
      this.cur.cold = true;
      this.s.world = World.Anything;
      this.s.memory.isUntouched = false;
      this.lower();
      this.handOver(this.s, s.start, AMISS);
    });
    const known = this.asFoundOut(self, -1, s.memory).inRegister(-1);
    if (this.fits(known.v.type, value.v.type)) this.replace(value.v, known);
    return known;
  }

  /** False if it took a branch to find out, and what follows `index` is left for later. */
  private write(r: i32, value: Abs, b: Block, index: int): boolean {
    const s = this.s;
    if (r >= s.registers.length) {
      this.given.push(value);
      return true;
    }
    s.hasActed = true;
    s.written.push(r);
    let a = (value.v.type.isNumber() && this.isIdle(r)) || this.countsAsZero(value, r) ? this.number(0) : value;
    const type = a.v.type;
    if (type.kind === TK.Int && !this.fitsI32(type) && !this.canStayWide(a, r)) {
      if (type.lo > 2147483647 || type.hi < -2147483648 || (!this.discovers && s.start >= 0 && !this.flow.isAsked(s.start, r, Ask.Integer))) {
        a = this.double(a);
      } else if (s.world === World.Anything) {
        a = new Abs(this.as(a, this.ts.any));
      } else {
        this.split(r, a, b, index);
        return false;
      }
    } else if (type.kind === TK.F64 && !a.isConst() && !a.isInexact && a.register < 0 && s.world !== World.Anything && this.yieldsIntegers() && (this.discovers || this.flow.isAsked(s.start, r, Ask.Whole))) {
      if (a.quotientOf?.[1].kind === VK.Const && !this.discovers) return this.write(r, this.evenly(a, r, b, index), b, index);
      const plain = this.discovers || this.flow.isAsked(s.start, r, Ask.Sign) ? a : this.doubles(B.Add, a, this.double(this.number(0)), type);
      this.split(r, new Abs(this.as(plain, this.ts.any)), b, index);
      return false;
    } else if (type.kind === TK.F64 && a.quotientOf?.[1].kind === VK.Const && a.register < 0 && this.yieldsLarge() && this.flow.isAsked(s.start, r, Ask.Whole)) {
      return this.write(r, this.evenly(a, r, b, index), b, index);
    } else if (!this.isPlain(type) && !this.isNullable(type)) {
      a = new Abs(this.as(a, this.ts.any));
    }
    const held = (s.registers[r] = a.inRegister(r));
    held.isLarge ||= this.yieldsLarge();
    if (s.start >= 0 && this.subject.unit(s.start + 1) === r && this.subject.seen(s.start, -1) !== 0) {
      held.tell().kinds = this.subject.seen(s.start, -1);
      held.tell().seenBy = this.subject;
    }
    if (a.register < 0 && !a.isShared) this.learn(a, held, false);
    return true;
  }

  /** The copy that the interpreter comes back to has to take what it gets. */
  private isIdle(r: int): boolean {
    return !this.discovers && this.s.start >= 0 && this.form !== Form.Reentry && !this.flow.matters(this.s.start, r);
  }

  /** It is added to what is no -0, and that is all. */
  private goesIntoInteger(r: int): boolean {
    const next = this.s.start < 0 ? -1 : this.subject.addsNext(this.s.start, r);
    if (next < 0) return false;
    const step = this.flow.step(next), other = this.s.registers[step.reads.find(each => each !== r) ?? r];
    return other?.v.type.kind === TK.Int && step.edges.every(e => e.written.includes(r) || this.flow.step(e.to).live[r] === 0);
  }

  private countsAsZero(a: Abs, r: int): boolean {
    const pc = this.s.start;
    return a.v.type === this.ts.undef && !this.discovers && pc >= 0 && this.subject.seen(pc, -1) === WHOLE_OR_MISSING && !this.flow.isAsked(pc, r, Ask.Itself);
  }

  /** The same for arguments. */
  cutGiven(s: State): void {
    const live = this.flow.step(0).live;
    if (!this.subject.isProfiled() || this.subject.field("needsArguments") !== 0 || (this.form !== Form.Whole && this.form !== Form.Direct)) return;
    this.s = s;
    for (let r = 0, ways = 0; r < this.subject.field("parameters"); r++) {
      const a = s.registers[r];
      if (live[r] === 0 || (live[r] & Ask.Itself) !== 0 || this.subject.wasGiven(r) !== WHOLE_OR_MISSING) continue;
      if (a === null || a.v.type === this.ts.undef) s.registers[r] = this.number(0).inRegister(r);
      if (a === null || this.decide(a.v.type, this.ts.i32) !== Answer.Maybe || this.decide(a.v.type, this.ts.undef) !== Answer.Maybe || ways++ >= 2) continue;
      const isWhole = this.emit(Op.Is, this.ts.bool, a.v, null);
      isWhole.ty = this.ts.i32;
      this.provided(isWhole.dst!, () => {
        const isMissing = this.emit(Op.Is, this.ts.bool, a.v, null);
        isMissing.ty = this.ts.undef;
        this.provided(isMissing.dst!, () => this.handOver(this.s, 0));
        this.s.registers[r] = this.number(0).inRegister(r);
        this.arrive(this.s, 0, true);
      });
      s.registers[r] = this.narrowed(a, this.ts.i32).inRegister(r);
    }
  }

  private canStayWide(a: Abs, r: i32): boolean {
    if (!this.isSafe(a.v.type) || this.discovers) return false;
    if (a.isLarge || this.yieldsLarge()) return true;
    const fits = this.s.world !== World.Anything && this.yieldsIntegers();
    if (fits) return a.isStep || !this.flow.isAsked(this.s.start, r, Ask.Sum | Ask.Narrow);
    return (this.isWord(a.v.type) && this.s.world !== World.Anything && this.subject.isProfiled()) || !this.flow.isAsked(this.s.start, r, Ask.Narrow);
  }

  /** What was left wide is tested when it cannot be put off. By then the answer is often known. */
  narrowFor(s: State, pc: int): void {
    this.s = s;
    for (let r = 0; r < s.registers.length; r++) {
      const a = s.registers[r];
      if (a === null || a.v.type.kind !== TK.Int || this.fitsI32(a.v.type) || this.isWord(a.v.type)) continue;
      const t = !a.isLarge && this.flow.mustBeNarrow(pc, r) ? this.ts.i32 : this.goesRoundWhole(pc, r) ? this.large() : a.v.type;
      if (this.fits(a.v.type, t)) continue;
      const test = this.emit(Op.Is, this.ts.bool, a.v, null);
      test.ty = t;
      this.provided(test.dst!, () => this.handOver(this.s, pc));
      this.isBetween(a, t.lo as int, t.hi as int);
    }
  }

  /** All that has read it in the loop at `pc` has found it to be `large` at most. */
  goesRoundWhole(pc: int, r: int): boolean {
    const readers = this.readersIn(pc, r);
    return readers.some(at => this.subject.seen(at, r) !== 0) && !readers.some(at => this.subject.sawFractions(at, r));
  }

  /** And it pays to know. */
  goesRoundLarge(pc: int, r: int): boolean {
    const wantsIt = (at: int): boolean => (this.subject.seen(at, r) | 1) === 3 && (this.subject.asks(at, r, 0) & (Ask.Whole | Ask.Narrow)) === Ask.Whole;
    return this.goesRoundWhole(pc, r) && this.readersIn(pc, r).some(wantsIt);
  }

  private readersIn(loop: int, r: int): int[] {
    const { isHeader, live, slot, extent } = this.flow.step(loop);
    if (!isHeader || live[r] === 0 || this.discovers || !this.subject.isProfiled()) return [];
    return this.flow.slots.slice(slot, slot + extent + 1).filter(step => step.reads.includes(r)).map<int>(step => step.pc);
  }

  private isBetween(a: Abs, low: number, high: number): void {
    const s = this.s;
    const type = this.ts.range(Math.max(a.v.type.lo, low), Math.min(a.v.type.hi, high));
    if (type === a.v.type) return;
    const known = this.narrowed(a, type);
    for (let r = 0; r < s.registers.length; r++) if (s.registers[r]?.v === a.v) s.registers[r] = known.inRegister(r);
    this.learn(a, a.register >= 0 && s.registers.at(a.register)?.v === known.v ? s.registers[a.register]! : known, false);
  }

  private yieldsIntegers(): boolean {
    return this.subject.isProfiled() && this.expected(this.subject.seen(this.s.start, -1) & ~this.subject.forms(), this.ts.i32) === Answer.Yes;
  }

  private yieldsLarge(): boolean {
    const { start, world } = this.s;
    if (start < 0 || world === World.Anything || this.discovers || !this.subject.isProfiled()) return false;
    return ((this.subject.seen(start, -1) & ~this.subject.forms()) | 1) === 3 && !this.subject.madeFractions(start);
  }

  private evenly(a: Abs, r: i32, b: Block, index: int): Abs {
    const [x, y] = a.quotientOf!;
    const times = this.integers(B.IDiv, x, y, this.ts.range(-2 * LONG, 2 * LONG), true);
    const back = this.integers(B.Mul, times.v, y, this.ts.range(-2 * LONG, 2 * LONG), true);
    this.provided(this.integers(B.Eq, back.v, x, this.ts.bool, false).v, () => {
      this.s.world = World.Anything;
      this.s.registers[r] = a.inRegister(r);
      this.work.push(new Work(b, index + 1, this.s, this.cur));
    });
    return times;
  }

  private split(r: i32, a: Abs, b: Block, index: int): void {
    const small = this.block(false);
    const isBoxed = a.v.type.isBoxed();
    const isLarge = !isBoxed && this.yieldsLarge();
    const overflows = this.subject.isProfiled() && !this.yieldsIntegers() && !isLarge;
    const large = this.block(!overflows);
    const test = this.emit(Op.Is, this.ts.bool, a.v, null);
    const staysLong = overflows && !isBoxed && !this.isSafe(a.v.type) && !this.discovers && !this.flow.isAsked(this.s.start, r, Ask.Narrow);
    test.ty = isLarge ? this.large() : staysLong ? this.ts.range(-LONG, LONG) : this.ts.i32;
    this.branch(test.dst!, small, large);
    const other = this.s.copy();
    if (!overflows) other.world = World.Anything;
    this.cur = large;
    other.registers[r] = (isBoxed ? a : this.double(a)).inRegister(r);
    this.work.push(new Work(b, index + 1, other, large));
    this.cur = small;
    const fitting = isBoxed ? this.ts.i32 : this.ts.range(Math.max(a.v.type.lo, test.ty.lo), Math.min(a.v.type.hi, test.ty.hi));
    this.s.registers[r] = this.narrowed(a, fitting).inRegister(r);
    this.s.registers[r]!.isLarge = isLarge;
    this.work.push(new Work(b, index + 1, this.s, small));
  }

  private inMemory(window: Abs, r: int): Place {
    const step = new Proj(PK.Index, null, this.number(r).v, window.v.type, this.ts.any);
    step.checked = false;
    return new Place(window.v, true, [step], this.ts.any);
  }

  private save(list: Abs, r: i32): void {
    const value = this.read(r);
    const u = list.lore.tailOf === null ? null : this.s.memory.unmadeAs(list.lore.tailOf);
    this.s.memory.isUntouched &&= u !== null;
    if (u !== null) this.change(u.with(u.v.type.cls!.fields.length + r, value.inRegister(-1)));
    else this.emit(Op.Store, null, this.as(value, this.ts.any), null).place = this.elementOf(new Abs(this.real(list.v)), r);
  }

  private restore(list: Abs, r: i32): Abs {
    const u = list.lore.tailOf === null ? null : this.s.memory.unmadeAs(list.lore.tailOf);
    if (u !== null) return u.parts[u.v.type.cls!.fields.length + r] ?? this.only(this.ts.undef);
    const place = this.elementOf(new Abs(this.real(list.v)), r);
    const load = this.emit(Op.Load, this.ts.any, null, null);
    load.place = place;
    return new Abs(load.dst!);
  }

  private elementOf(list: Abs, i: int): Place {
    return new Place(list.v, true, [new Proj(PK.Index, null, this.number(i).v, list.v.type, this.ts.any)], this.ts.any);
  }

  /** What lies above the top of the stack does not outlive an allocation, so all objects are made before the first is stored. */
  private expose(window: Abs, registers: i32[], places: i32[]): void {
    const values = registers.map(r => this.as(this.read(r), this.ts.any));
    for (let i = 0; i < values.length; i++) this.emit(Op.Store, null, values[i], null).place = this.inMemory(window, places[i]);
  }

  private putAside(registers: i32[]): void {
    const values = registers.map(r => this.as(this.read(r), this.ts.any));
    const list = values.length === 0 ? null : new Abs(this.sample(this.t.handed, [])!);
    for (let i = 0; i < values.length; i++) this.emit(Op.Store, null, values[i], null).place = this.elementOf(list!, registers[i]);
  }

  private settle(): void {
    const s = this.s;
    s.isOwed = false;
    const owed: i32[] = [];
    for (let r = s.owedFrom; r < s.owedFrom + s.owedCount; r++) owed.push(r);
    if (owed.length > 0) this.expose(this.registerWindow(), owed, owed);
    this.raise(s.owedFrom + s.owedCount);
  }

  private sample(ins: Ins, args: Var[]): Var | null {
    const c = ins.clone();
    c.place = ins.place;
    c.module = this.like.module;
    c.args = args.slice();
    c.dst = ins.dst === null ? null : this.temp(ins.dst.type);
    c.isStable = ins.op === Op.Load;
    this.cur.ins.push(c);
    return c.dst;
  }

  /** Keeps what is in the first `count` registers from being overwritten or collected. */
  private raise(count: int): void {
    const stack = this.sample(this.t.stack, [])!;
    const from = (this.s.raisedFrom ??= this.form === Form.General && !this.discovers && this.s.start >= 0 ? this.base() : this.sample(this.t.getsTop, [stack])!);
    const top = this.emit(Op.Conv, from.type, this.integers(B.Add, from, this.number(count).v, this.ts.int, false).v, null);
    top.wraps = true;
    this.sample(this.t.setsTop, [stack, top.dst!]);
  }

  /** For its arguments, whatever it calls. */
  private needsMemory(pc: int): boolean {
    return this.subject.isCall(pc) && this.s.retreat === null && !this.subject.callees(pc).some(callee => callee.direct !== null);
  }

  private base(): Var {
    for (const [v, a] of this.lasting) if (v.name === "base") return this.as(a, this.t.getsTop.dst!.type);
    throw new Error("The interpreter has no base");
  }

  private lower(): void {
    const from = this.s.raisedFrom;
    if (from === null) return;
    this.sample(this.t.setsTop, [this.sample(this.t.stack, [])!, from]);
    this.s.raisedFrom = null;
  }

  /** A copy of the head of the loop, which is run and not arrived at. */
  firstBlock(): Block {
    const b = new Block(-1);
    b.ins = this.t.head.ins.slice();
    return b;
  }

  /** The interpreter can as well make the call. */
  private startOver(site: Site): void {
    this.cur.cold = true;
    if (site.again === null) {
      const caller = site.caller;
      const s = caller.s;
      const cur = caller.cur;
      caller.s = site.before!.copy();
      site.again = caller.cur = caller.block(true);
      caller.lower();
      caller.handOver(caller.s, caller.s.start);
      caller.s = s;
      caller.cur = cur;
    }
    for (const u of site.before!.memory.unmade) this.note(null, u, How.GoesBack);
    this.jump(site.again!);
  }

  private canGoBack(s: State, pc: int): boolean {
    return s.anchor !== null && this.form !== Form.General && this.piece === null && !this.discovers && !this.subject.isLookedAt(pc);
  }

  handOver(now: State, at: int, why: int = 0): void {
    const back = this.canGoBack(now, at) ? now.anchor : null;
    const pc = back?.pc ?? at;
    const s = back === null ? now : new State(this.number(pc), back.memory.copy());
    if (back !== null) s.registers = back.registers.slice();
    this.s = s;
    if (this.site !== null && now.memory.isUntouched && (this.subject.fn !== null || this.subject.hasCopy)) return this.startOver(this.site);
    this.cur.cold ||= this.piece?.has(pc) !== false || !this.subject.wasExecuted(pc);
    this.handovers.add(pc);
    const live = this.flow.step(pc).live.slice();
    if (this.piece !== null) for (const r of this.piece.resident) live[r] = 0;
    if (this.form === Form.Wrapper && this.subject.field("needsArguments") === 0) live.fill(0, 0, live.length - 1);
    if (s.memory.hasObjects()) s.memory.prune(s.registers.map((a, r) => (live[r] === 0 ? null : a)), v => this.isOuter(v));
    if (back !== null) for (const u of s.memory.unmade) this.note(null, u, How.GoesBack);
    const key = "exit" + now.otherCase + ":" + (pc + why) + ":" + s.registers.map((a, r) => (a === null || live[r] === 0 ? "" : (a.boxed?.type === this.ts.any ? a.boxed : a.v).spelled())).join() + this.outside.spellingOf(s.memory);
    const known = this.outside.shared.get(key);
    this.jump(known ?? this.block(this.cur.cold));
    if (known !== undefined) return;
    this.cur = this.cur.last().to!;
    this.cur.isUnsettled = false;
    this.outside.shared.set(key, this.cur);
    s.memory.fetched = [];
    const below = this.isGiven() && this.subject.field("needsArguments") !== 0 ? this.given.length : 0;
    const registers: i32[] = [];
    for (let i = 0; i < below; i++) registers.push(this.subject.registers() + i);
    for (let r = 0; r + 1 < live.length; r++) if (live[r] !== 0) registers.push(r);
    for (const u of s.memory.unmade.slice()) this.real(u.v);
    if (this.isGiven() && this.subject.field("handsAside") !== 0) this.putAside(registers);
    else if (registers.length > 0) this.expose(this.registerWindow(), registers, registers.map((r, i) => (i < below ? i : below + r)));
    this.pin(v => this.isOuter(v));
    this.toBail(this.number(pc + why).v);
  }

  private toBail(pc: Var): void {
    this.mov((this.where ??= this.temp(this.t.pc.type)), pc);
    const scope = this.s.registers.length - 1;
    const isFixed = !this.flow.isEverWritten(scope) && this.form !== Form.General;
    if (!isFixed) this.store(this.read(scope), scope, this.t.scope.type);
    let bail = this.bail;
    if (bail === null) {
      bail = this.bail = this.block(true);
      const last = new State(new Abs(this.where));
      for (let r = 0; r < this.s.registers.length; r++) last.registers.push(null);
      last.registers[scope] = isFixed ? this.firstScope : this.atHome(scope, this.t.scope.type);
      const from = this.cur;
      this.cur = bail;
      this.s = last;
      if (this.site !== null) this.notePosition(this.site.position);
      this.cur = from;
      last.start = BAILING;
      last.world = World.Anything;
      this.work.push(new Work(this.t.bail(this.subject.bailsWith()), 0, last, bail));
    }
    this.jump(bail);
  }

  level(): i32 {
    return this.site?.depth ?? 0;
  }

  /** Twice the blocks that all steps share, and one for `bail`. */
  sharedSoFar(): int {
    return this.outside.shared.size * 2 + (this.bail === null ? 0 : 1);
  }

  forgetShared(soFar: int): void {
    if (soFar % 2 === 0) this.bail = null;
    for (const key of [...this.outside.shared.keys()].slice(soFar >> 1)) this.outside.shared.delete(key);
  }

  lastingName(origin: Var): string {
    const name = this.root().names.get(origin);
    if (name !== undefined || origin === this.t.realm.place!.base) return name ?? "realm";
    if (this.site !== null && origin.id < this.firstOwn) return "v" + origin.id;
    for (const [v, a] of this.lasting) if (a.origin === origin && this.keepsValue(v)) return "l" + v.id;
    return "";
  }

  private registerWindow(): Abs {
    for (const a of this.lasting.values()) if (a.role === Role.Registers) return a;
    throw new Error("The interpreter has no registers");
  }

  // ── instructions ──

  private stepsOf(place: Place): Proj[] {
    return place.projs.map(s => {
      if (s.index === null) return s;
      const step = new Proj(s.kind, null, this.operand(s.index), s.from, s.type);
      step.checked = s.checked;
      return step;
    });
  }

  private mapped(place: Place): Place {
    return new Place(this.operand(place.base), place.deref, this.stepsOf(place), place.type);
  }

  private pointsToStack(v: Var): boolean {
    const a = this.get(v);
    return a.offset >= 0 || (a.parts !== null && [...a.parts.values()].some(part => part.offset >= 0));
  }

  private copy(ins: Ins): Ins {
    if (this.s.isOwed) eachOperand(ins, v => (this.pointsToStack(v) ? this.settle() : undefined));
    const looks = ins.op >= Op.Call && ins.op <= Op.CallValue && this.mayLookAtFrames(ins);
    const isPassedOn = ins.op === Op.Throw && ins.a!.def?.op === Op.Catch;
    if ((ins.throws || looks) && this.s.start >= 0 && !isPassedOn) this.notePosition(this.position());
    if (looks) this.noteDepth();
    this.root().runsScript ||= looks;
    const c = ins.clone();
    c.module = ins.module ?? this.like.module;
    c.a = ins.a === null ? null : this.operand(ins.a);
    c.b = ins.b === null ? null : this.operand(ins.b);
    c.args = ins.args.map(a => this.operand(a));
    c.place = ins.place === null ? null : this.mapped(ins.place);
    const before = this.cur;
    if (ins.throws) c.handler = this.handlerOf(ins);
    this.cur = before;
    before.ins.push(c);
    this.forgetAfter(ins);
    this.s.memory.isUntouched &&= !this.canBeNoticed(ins);
    const dst = ins.dst;
    if (dst === null) return c;
    c.dst = this.needsStorage(dst) ? this.owned(dst) : this.temp(dst.type);
    const result = new Abs(c.dst);
    result.role = dst.role;
    this.set(dst, result);
    return c;
  }

  private canBeNoticed(ins: Ins): boolean {
    if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) return isOutside(ins.place!) && !this.get(ins.place!.base).isFresh;
    if (isCall(ins)) return ins.fn?.directives.includes("use repeatable") !== true;
    if (ins.op !== Op.Prim) return ins.op === Op.Suspend;
    return !HARMLESS.has(ins.name) || ins.cases.some((c, i) => c !== 0 && (ins.args[i].def?.op !== Op.Borrow || isOutside(ins.args[i].def!.place!)));
  }

  private mayLookAtFrames(ins: Ins): boolean {
    const key = this.t.getsDepth.place!.projs[0].field!.key;
    return this.s.start >= 0 && this.facts.reach.targets(ins).some(f => this.facts.writesOf(f).keys.has(key));
  }

  private depth(): Abs {
    return this.get(this.t.setsPosition.place!.projs[0].index!);
  }

  private position(): number {
    return this.subject.position(this.s.start, this.site?.position ?? 0, this.form === Form.General || (this.form === Form.Reentry && this.site === null), this.s.native);
  }

  private noteNative(place: Var): void {
    const like = this.t.setsNative.place!;
    const c = this.emit(Op.Store, null, place, null);
    c.place = new Place(like.base, like.deref, [new Proj(PK.Index, null, this.depth().v, like.projs[0].from, like.type)], like.type);
    c.proven = this.t.setsNative.proven;
  }

  /** `body`: if it is known. */
  private callNative(ins: Ins, body: Fn | null): Ins {
    const [before, f, place] = [this.s.native, this.get(ins.args[0]).owner, body === null ? -1 : this.subject.placeOfNative(body.origin())];
    const asks = place < 0 && f?.v.type.cls?.name === "NativeFunction";
    if (place > 0) this.s.native = body!.origin();
    if (asks) this.noteNative(this.idOf(f!, "place"));
    const c = this.plainCall(ins, body);
    if (asks) this.noteNative(this.number(0).v);
    this.s.native = before;
    return c;
  }

  private noteDepth(): void {
    if (this.s.memory.isInnermost || (this.form === Form.General && this.s.start >= 0)) return;
    this.s.memory.isInnermost = true;
    this.storeDepth();
  }

  private storeDepth(): void {
    this.emit(Op.Store, null, this.depth().v, null).place = this.t.setsDepth.place;
  }

  private noteFrame(): void {
    const root = this.root();
    const like = this.t.setsFrame.place!;
    this.s.memory.hasFrame = true;
    if (this.form === Form.General ? root.subject.field("isSingle") !== 0 : root.subject.field("only") !== 0 && root.form !== Form.Reentry) return;
    const step = new Proj(PK.Index, null, this.depth().v, like.projs[0].from, like.type);
    const frames = this.sample(like.base.def!, [])!;
    this.emit(Op.Store, null, this.as(root.lasting.get(this.t.fn.params[1])!, like.type), null).place = new Place(frames, true, [step], like.type);
  }

  private notePosition(position: number): void {
    if (!this.s.memory.hasFrame && this.form !== Form.General) this.noteFrame();
    if (this.s.memory.position === position) return;
    this.s.memory.position = position;
    const like = this.t.setsPosition.place!;
    const c = this.emit(Op.Store, null, this.number(position).v, null);
    const step = new Proj(PK.Index, null, this.depth().v, like.projs[0].from, like.type);
    c.place = new Place(like.base, like.deref, [step], like.type);
    c.proven = this.t.setsPosition.proven;
  }

  private forgetAfter(ins: Ins): void {
    const m = this.s.memory;
    const writes = ins.op === Op.Prim && ins.cases.some((c, i) => c !== 0 && this.get(ins.args[i]).role !== Role.Stack);
    if (writes && ins.name.startsWith("store")) m.forget(l => l.index >= 0 && l.field!.type.elem?.kind === TK.Int);
    else if (writes) m.forget(l => l.index === LENGTH || (l.index >= 0 && (!ins.name.startsWith("vec") || l.field!.type.kind === TK.Array)));
    if (ins.op === Op.MoveIn || ins.op === Op.MoveOut || ins.op === Op.Suspend) m.forget(() => true);
    if (ins.op !== Op.Call && ins.op !== Op.CallSlot && ins.op !== Op.CallValue) return;
    this.s.isDisturbed = true;
    for (const target of this.facts.reach.targets(ins)) {
      if (target.directives.includes("use repeatable") && !target.directives.includes("use rearranging")) continue;
      const w = this.facts.writesOf(target);
      if (this.t.path.some(f => w.keys.has(f.key)) || w.keys.has(this.t.bits.key) || w.keys.has(this.p.stages?.changes().key ?? -1)) m.forgetMarks(this.p.stages);
      m.forget(l => w.keys.has(l.field!.key) || w.keys.has(l.field!.shadow) || (l.index >= 0 && w.arrays.has(this.facts.idOf(l.field!.type) * 2 + 1)) || (l.index === LENGTH && w.arrays.has(this.facts.idOf(l.field!.type) * 2)));
    }
  }

  private forgetAll(): void {
    this.s.memory.forgetMarks(this.p.stages);
    this.s.memory.forget(() => true);
  }

  /** Where in memory, if that can be told: `owner`, `field` and `index` of the result. */
  private located(place: Place, base: Abs): Loaded | null {
    const step = place.projs.length === 1 ? place.projs[0] : null;
    if (place.base.kind === VK.Global) return place.projs.length === 0 ? new Loaded(place.base, null, -1, base, true) : null;
    if (step === null || !place.deref || !this.ts.isCopy(place.type) || place.type.kind === TK.Struct) return null;
    if (step.field !== null) return base.v.type.kind === TK.Class || base.v.type.kind === TK.Str ? new Loaded(base.origin, step.field, -1, base, false) : null;
    const index = this.get(step.index!);
    if (base.field.startsWith("known") && index.isConst()) return new Loaded(base.origin, null, index.v.num as int, base, true);
    const owner = base.owner ?? (base.isStable ? base : null);
    if (owner === base) return index.isConst() ? new Loaded(base.origin, this.t.variables, index.v.num as int, base, false) : null;
    const field = owner?.v.type.cls?.field(base.field) ?? null;
    const global = index.owner?.role === Role.Cache && this.s.start >= 0 ? this.subject.globalAt(this.s.start) : 0;
    if (global > 0 && field !== null) return new Loaded(this.t.realm.place!.base, field, GLOBALS + global, base, false);
    return owner === null || field === null || !index.isConst() || base.v.type.kind !== TK.Fixed ? null : new Loaded(owner.origin, field, index.v.num as int, base, false);
  }

  /** An element of an array in a field, if it is expected to be an object or a number. */
  private elementAt(place: Place, base: Abs, expected: Type): Loaded | null {
    const [field, step] = [place.projs.at(0)?.field ?? null, place.projs.at(1)?.index ?? null];
    if (field?.type.kind !== TK.Array || step === null || place.projs.length !== 2 || !place.deref || this.s.world === World.Anything) return null;
    if (expected.kind !== TK.Class && !expected.isNumber()) return null;
    const index = this.get(step);
    return index.isConst() ? new Loaded(base.origin, field, index.v.num as int, base, false) : new Loaded(base.origin, field, ANY_INDEX, base, false, index.position ?? index.origin);
  }

  /** An array that gets a number is hardly the one with the objects. That is tested, and what is known of those lasts. */
  private beforeStoring(ins: Ins, base: Abs, b: Block, index: int): void {
    const last = ins.place!.projs.at(-1);
    if (!ins.place!.deref || last?.index == null || last.from.kind === TK.Fixed || last.from.kind === TK.Typed || base.role === Role.Stack) return;
    const isElement = (l: Loaded): boolean => l.index >= 0 && l.field?.type.kind === TK.Array;
    const canAsk = ins.place!.projs.length === 2 && this.get(ins.a!).v.type.isNumber() && this.s.world !== World.Anything;
    const at = canAsk ? this.elementAt(ins.place!, base, this.ts.f64) : null;
    const mayBeIt = (l: Loaded): boolean => isElement(l) && (at === null || (l.field === at.field && (l.index === at.index || l.index === ANY_INDEX || at.index === ANY_INDEX)));
    this.s.memory.forget(l => mayBeIt(l) && !(canAsk && l.origin !== base.origin && l.value.v.type.kind === TK.Class));
    for (const other of new Set<Var>(this.s.memory.loaded.filter(mayBeIt).map(l => l.origin))) {
      const differs = this.emit(Op.Bin, this.ts.bool, this.as(new Abs(this.s.memory.typedFor(other) ?? other), this.ts.any), this.as(base, this.ts.any));
      differs.sub = B.Ne;
      this.provided(differs.dst!, () => (this.leave(World.Anything) ? void this.work.push(new Work(b, index, this.s, this.cur)) : undefined));
    }
  }

  private stored(ins: Ins, base: Abs): void {
    const place = ins.place!;
    const m = this.s.memory;
    if (place.base.type.isPart() && !place.isVar()) return m.forget(l => l.index >= 0);
    if (!place.deref) return;
    const at = this.located(place, base);
    const last = place.projs.at(-1);
    m.forget(l => l.index <= VIEW && l.field === last?.field);
    const element = at === null && !this.discovers && this.get(ins.a!).v.type.isNumber() ? this.elementAt(place, base, this.ts.f64) : null;
    if (element !== null) return m.note(element.with(this.get(ins.a!).inRegister(-1)));
    if (at === null) return m.forget(l => (last?.field != null ? l.field === last.field : l.index >= 0 && (last === undefined || (base.role !== Role.Stack && last.from.kind === TK.Fixed))));
    const isAlone = (at.index < 0 ? base : (base.owner ?? base)).isFresh;
    const value = this.get(ins.a!);
    m.stored(at.origin, at.field!, at.index, isAlone);
    if (at.index < 0) m.forget(l => l.field === at.field && l.index >= 0 && (!isAlone || l.origin === at.origin));
    else if (!isAlone) m.forget(l => l.field === at.field && l.index >= 0 && l.index < GLOBALS !== at.index < GLOBALS);
    if (value.parts === null) m.note(new Loaded(at.origin, at.field, at.index, value.inRegister(-1), false));
    if (at.field === this.t.path[0] && at.index < 0) m.remark(at.origin, m.markOf(value.origin), isAlone);
    if (at.field === this.t.path[1]) m.marks = m.marks.filter(mark => mark.low >= MARKED);
  }

  private ofType(n: number, t: Type): Abs {
    if (t.kind === TK.F64) return this.double(this.number(n));
    return t.kind === TK.Int ? this.number(n) : t.kind === TK.Bool ? this.boolean(n !== 0) : this.only(this.ts.nul);
  }

  private load(ins: Ins): void {
    const place = ins.place!;
    const base = this.get(place.base);
    const first = place.projs.length > 0 ? place.projs[0] : null;
    const last = place.projs.length > 0 ? place.projs[place.projs.length - 1] : null;
    const index = last?.index == null ? null : this.get(last.index);
    const i = index !== null && index.isConst() ? 0 + (index.v.num as int) : -1;
    if (base.role === Role.Ops) {
      const unit = this.number(ins.op === Op.Len ? this.subject.size() : this.subject.unit(i));
      if (ins.op === Op.Len) this.tracer?.isSize(unit.v);
      else this.tracer?.isUnit(unit.v, index!.v);
      return this.set(ins.dst!, unit);
    }
    if (base.role === Role.Registers) this.tracer?.reads(this.tracer.name(index!.v, 0), i, this.s.writtenAs);
    if (base.role === Role.Registers) return this.set(ins.dst!, this.read(i));
    if (ins.op === Op.Len && first === null && base.lore.size !== null) return this.set(ins.dst!, base.lore.size);
    if (base.role === Role.Memory && this.isGiven()) return this.set(ins.dst!, i < this.given.length ? this.given[i] : this.only(this.ts.undef));
    if (base.parts !== null) return this.set(ins.dst!, base.parts.get(first!.field!)!);
    if (base.isConst() && base.v.type.kind === TK.Str && first?.field?.name === "length") return this.set(ins.dst!, this.number(base.v.str.length));
    if (base.lore.unit !== null && first?.field?.name === "length") return this.set(ins.dst!, this.number(1));
    const between = first?.field?.name === "length" ? this.s.memory.unmadeAs(base.v) : null;
    if (between?.final === IS_BETWEEN && between.isSum()) return this.set(ins.dst!, this.lengthBetween(between));
    const at = base.role === Role.Stack && index !== null ? index.offset - this.s.owedFrom : -1;
    if (at >= 0 && at < this.s.owedCount) return this.set(ins.dst!, this.read(index!.offset));
    if (base.role === Role.Code && first?.field != null) {
      if (i >= 0 && this.discovers && first.field.name !== "handlers") return this.set(ins.dst!, this.number(0));
      if (first.field.name === "pals") return this.set(ins.dst!, this.number(this.piece !== null ? 0 : ((this.flow.pals ??= palsIn(this.flow)).get(i) ?? 0)));
      const presumes = first.field.name === "met" && this.s.otherCase > OTHER_CASES && this.subject.element("metInside", i) !== this.subject.element("met", i);
      this.s.presumes ||= presumes;
      const isCut = first.field.name === "met" && i >= 0 && (this.flow.step(i).ofResult & Ask.Itself) === 0;
      const n = i >= 0 ? this.subject.element(presumes ? "metInside" : isCut ? "metIfCut" : first.field.name, i) : place.projs.length === 1 && ins.op === Op.Load ? this.subject.field(first.field.name) : NaN;
      const isRoot = this.site === null && !this.discovers;
      if (first.field.name === "assigned" && n > 0 && this.s.memory.loaded.some(l => l.index === GLOBALS + this.subject.globalAt(i))) return this.set(ins.dst!, this.number(n + 8));
      if (first.field.name === "isResumable") return this.set(ins.dst!, this.boolean(!this.discovers && (this.form === Form.Resumed || (isRoot && this.form === Form.General))));
      if (first.field.name === "kept") return this.set(ins.dst!, this.ofType(isRoot ? (this.piece?.kept ?? 0) : 0, ins.dst!.type));
      if (first.field.name === "takesOver") return this.set(ins.dst!, this.boolean(this.subject.handovers.size + this.flow.resumes.length > 0));
      if (first.field.name === "isReentered") return this.set(ins.dst!, this.boolean(isRoot && this.form === Form.Reentry));
      if (!isNaN(n)) {
        const known = this.ofType(n, ins.dst!.type);
        if (i < 0) this.tracer?.isField(known.v, first.field.name);
        return this.set(ins.dst!, known);
      }
    }
    if (base.role === Role.Gists && last?.field?.name === "cache") {
      const at = 0 + (this.get(first!.index!).v.num as int);
      const cache = this.defer(ins, base.v, "." + at);
      cache.role = Role.Cache;
      cache.index = at;
      cache.owner = base;
      return this.set(ins.dst!, cache);
    }
    if (base.role === Role.Cache && base.owner?.role === Role.Gists) {
      if (first!.field!.name === "gists") return this.set(ins.dst!, base.owner);
      if (first!.field!.name === "place") return this.set(ins.dst!, this.number(base.index));
    }
    if (base.role === Role.Cache && first!.field!.name === "hasGist") return this.set(ins.dst!, this.boolean(base.owner?.role === Role.Gists));
    if (base.role === Role.Constants && i >= 0 && !this.discovers) {
      const k = this.subject.constant(i);
      if (typeof k === "number") return this.set(ins.dst!, this.number(k));
      if (typeof k === "string") return this.set(ins.dst!, this.only(this.ts.strLit(k)));
      if (k === null) return this.set(ins.dst!, this.only(this.ts.nul));
    }
    if (this.isGiven() && this.s.start === ENTRY && first?.field === this.t.getsDepth.place!.projs[0].field) return this.set(ins.dst!, this.frame!);
    if (base.lore.serial !== 0 && first?.field?.name === "serial" && doubts.recalls) this.isStill(this.copy(ins).dst!, this.number(base.lore.serial));
    if (base.lore.serial !== 0 && first?.field?.name === "serial") return this.set(ins.dst!, this.number(base.lore.serial));
    if (base.lore.serial !== 0 && ins.dst!.type.kind === TK.Bool) return this.set(ins.dst!, this.boolean(this.subject.isTrueOfNative(base.lore.serial, first!.field!.name)));
    if ((base.lore.serial !== 0 || base.lore.thing?.isAtHome === true) && first?.field?.name === "realm") {
      return this.set(ins.dst!, this.defer(this.t.realm, this.t.realm.place!.base, ".-1"));
    }
    if (base.lore.block !== null && first?.field?.name === "whole") return this.set(ins.dst!, base.lore.block.inRegister(-1));
    if (base.lore.code === null && first?.field?.name === "firstStage") return this.set(ins.dst!, this.ofType(0, ins.dst!.type));
    if (base.lore.callee !== null && first?.field?.name === "fields" && base.lore.callee.field("hasFields") === 0) return this.set(ins.dst!, this.only(this.ts.nul));
    if (base.lore.code !== null && (place.projs.length === 1 || i >= 0) && ins.op === Op.Load) {
      const n = i >= 0 ? (first!.field!.name === "twinOf" ? base.lore.code.element("twinOf", i) : NaN) : base.lore.code.field(first!.field!.name);
      if (!isNaN(n)) return this.set(ins.dst!, this.ofType(n, ins.dst!.type));
    }
    if (base.lore.thing !== null && place.projs.length === 1 && ins.op === Op.Load) {
      const n = base.lore.thing.field(first!.field!.name);
      if (!isNaN(n)) return this.set(ins.dst!, this.ofType(n, ins.dst!.type));
    }
    if (base.role === Role.Cache && ins.dst!.type.kind === TK.Str) {
      const text = this.subject.cachedText(base.index, first!.field!.name);
      return this.set(ins.dst!, this.only(first!.field!.name === "spelling" ? this.ts.strLit(text) : this.ts.table(text)));
    }
    if (base.role === Role.Cache || (base.owner?.role === Role.Cache && i >= 0)) {
      const n = base.role === Role.Cache ? this.subject.cached(base.index, first!.field!.name, -1) : this.subject.cached(base.owner!.index, base.field, i);
      if (!isNaN(n)) return this.set(ins.dst!, this.ofType(this.discovers ? 0 : n, ins.dst!.type));
    }
    if (last?.field?.isHint === true) return this.set(ins.dst!, this.ofType(0, ins.dst!.type));
    if (ins.op === Op.Len && place.type.kind === TK.Array && place.deref && first === last && first?.field != null && !this.discovers) return this.lengthIn(ins, base, first.field);
    const isStable = ins.op === Op.Load && this.isStable(place, base);
    const where = ins.op !== Op.Load || this.discovers || this.needsStorage(ins.dst!) || (place.base.kind === VK.Global && !isStable) ? null : (this.located(place, base) ?? this.elementAt(place, base, this.typeOfResult(this.s.start)));
    const part = ins.op === Op.Load ? this.partAt(place, base) : -1;
    const isBlank = part >= 0 && first?.field?.owner === this.p.staged && this.isNullable(place.type);
    const unmade = part < 0 ? null : (this.s.memory.unmadeAs(base.listOf ?? base.lore.tailOf ?? base.v)!.parts[part] ?? (isBlank ? this.only(this.ts.nul) : null));
    const canWait = isStable && !this.discovers && !this.needsStorage(ins.dst!) && (index === null || i >= 0) && place.projs.length <= 1 && !this.isPlainNumber(ins.dst!.type);
    const isRoot = place.base.kind === VK.Global && (place.base.name.startsWith("known") || place.base.name === "realm" || ins.dst!.type.kind === TK.Fixed);
    const family = first?.field?.name.startsWith("family") === true ? this.familyOf(base) : null;
    const later = family !== null ? new Abs(family) : canWait && (isRoot || this.isDeferred(base)) ? this.defer(ins, base.v, "." + (first?.field?.index ?? i)) : null;
    const known = unmade ?? later ?? (where === null ? null : this.s.memory.find(where.origin, where.field, where.index, where.by));
    if (known === null) this.copy(ins).isStable = isStable;
    else if (doubts.recalls && unmade === null && later === null) this.isStill(this.copy(ins).dst!, known);
    const result = known?.inRegister(-1) ?? this.get(ins.dst!);
    if (place.base.kind === VK.Global && place.base.name === "stack") result.role = Role.Stack;
    if (first?.field != null) {
      result.owner = base;
      result.field = first.field.name;
      if (result.field === "code" && doubts.recalls && base.lore.callee !== null && unmade === null && !this.discovers) this.isStill(this.idOf(result, doubts.number), this.number(base.lore.callee.field("id")), true);
      if (result.field === "code") result.tell().code ??= base.lore.callee;
      if (result.field === "functions" && base.role === Role.Code && i >= 0 && !this.discovers) result.tell().code = this.subject.inner(i);
      if (result.field === "body") result.tell().native = base.lore.native;
      const thing = base.lore.thing;
      if (thing !== null) result.tell().native = thing.closure(result.field);
      if (thing !== null) result.tell().thing = thing.part(result.field);
      const mark = first.field === this.t.path[0] ? this.s.memory.markOf(base.origin) : null;
      if (mark !== null && mark.low < MARKED) this.s.memory.mark(result.origin, mark.low, mark.high);
    }
    if (base.role === Role.Constants && i >= 0) result.tell().thing = this.subject.thing(i);
    if (place.base.kind === VK.Global && first === null) result.field = place.base.name;
    result.isStable = isStable;
    result.isInexact ||= index !== null && ins.dst!.type.kind === TK.F64;
    if (base.role === Role.Caches && ins.op === Op.Load) {
      result.role = Role.Cache;
      result.index = i;
    }
    if (base.field === "knownCaches" && base.owner === null && ins.op === Op.Load && i >= 0) {
      result.role = Role.Cache;
      result.index = EXTRA + i;
    }
    if (known !== null) this.set(ins.dst!, result);
    else if (where !== null && !result.v.isSetAgain && !(base.role === Role.Code && where.origin.isSetAgain)) this.s.memory.note(new Loaded(where.origin, where.field, where.index, result, isStable, where.by));
  }

  private isIndeed(v: Var, t: Type, name: string): void {
    const test = this.emit(Op.Is, this.ts.bool, v, null);
    test.ty = t;
    test.name = name;
    this.provided(test.dst!, () => this.trap(WRONG));
  }

  /** Numbers and strings have several forms. A function that is not ready has no number yet. */
  isStill(now: Var, known: Abs, mayBeZero: boolean = false): void {
    const t = now.type, ts = this.ts;
    if (!t.isBoxed() && !this.isPlain(t) && (!this.isNullable(t) || t.has(TK.Str))) return;
    const then = this.as(known, t), after = this.block(false);
    const ask = (op: B, x: Var, y: Var): Var => ((this.emit(Op.Bin, ts.bool, x, y).sub = op), this.cur.last().dst!);
    const unless = (c: Var): void => {
      const more = this.block(true);
      this.branch(c, after, more);
      this.cur = more;
    };
    const asBoth = (type: Type, compare: (x: Var, y: Var) => void): void => {
      const other = this.block(true);
      const [x, y] = [now, then].map(v => {
        if (v.type.kind === type.kind) return v;
        const test = this.emit(Op.Is, ts.bool, v, null), yes = this.block(true);
        test.ty = type;
        this.branch(test.dst!, yes, other);
        this.cur = yes;
        return this.emit(Op.Conv, type, v, null).dst!;
      });
      compare(x, y);
      this.jump(other);
      this.cur = other;
    };
    unless(ask(B.Eq, now, then));
    if (mayBeZero) unless(ask(B.Eq, now, this.as(this.number(0), t)));
    if (t.isBoxed() || t.kind === TK.F64) asBoth(ts.f64, (x, y) => [ask(B.Eq, x, y), ask(B.Ne, x, x)].forEach(unless));
    if (t.isBoxed() || t.kind === TK.Str) asBoth(ts.str, (x, y) => unless(this.callOf(this.named("$sameText"), [new Abs(x), new Abs(y)], ts.bool)));
    this.trap(WRONG);
    this.cur = after;
  }

  private lengthIn(ins: Ins, base: Abs, field: Field): void {
    const known = this.s.memory.find(base.origin, field, LENGTH);
    if (known !== null && doubts.recalls) this.isStill(this.copy(ins).dst!, known);
    if (known !== null) return this.set(ins.dst!, known.inRegister(-1));
    this.copy(ins);
    this.s.memory.note(new Loaded(base.origin, field, LENGTH, this.get(ins.dst!), false));
  }

  private measure(ins: Ins): void {
    const holder = this.listAt(ins.place!, this.get(ins.place!.base));
    const u = ins.place!.projs.length === 1 ? this.s.memory.unmadeAs(this.get(ins.place!.base).v) : null;
    if (u?.isSum() === false && u!.emptyList() !== null && u!.emptyList() === ins.place!.projs[0].field) this.set(ins.dst!, this.number(0));
    else if (holder === null) this.load(ins);
    else this.set(ins.dst!, this.number(holder.count()));
  }

  private borrow(ins: Ins): void {
    const place = ins.place!;
    const base = this.get(place.base);
    const holder = ins.op === Op.Borrow && base.listOf === null && place.projs.length === 1 ? this.listAt(place, base) : null;
    if (holder !== null) {
      const list = this.defer(ins, holder.v, "list");
      list.listOf = holder.v;
      list.isFresh = base.isFresh;
      return this.set(ins.dst!, list);
    }
    const field = ins.op === Op.Borrow && place.deref && place.projs.length === 1 && place.type.kind === TK.Typed && place.type.room === 0 ? place.projs[0].field : null;
    if (field === null || this.discovers || ins.dst!.defs !== 1 || ins.dst!.isPinned) return void this.copy(ins);
    if (base.staysPut && this.isDeferred(base)) return this.set(ins.dst!, this.defer(ins, base.v, "&"));
    const which = base.staysPut ? STAYING : VIEW;
    const known = this.s.memory.find(base.origin, field, which);
    if (known !== null) return this.set(ins.dst!, known);
    const c = this.copy(ins);
    const view = new Abs((c.dst = this.temp(ins.dst!.type)));
    c.isStable = base.staysPut;
    this.set(ins.dst!, view);
    this.s.memory.note(new Loaded(base.origin, field, which, view, base.staysPut));
  }

  private isStable(place: Place, base: Abs): boolean {
    if (place.base.kind === VK.Global && place.base.name.startsWith("known")) return true;
    if (place.base.kind === VK.Global) return place.projs.length === 0 ? place.base.own || place.base.name === "realm" : false;
    if (base.field.startsWith("known") || base.field === "closureShapes" || place.projs[0]?.field?.name.startsWith("family") === true) return true;
    if (base.role === Role.Constants || base.role === Role.Caches || base.owner?.v.type.cls?.name === "Family") return true;
    if (base.role === Role.Code && ["constants", "caches", "gists", "functions"].includes(place.projs[0].field!.name)) return true;
    return place.deref && place.projs.every(step => step.field?.readonly === true);
  }

  private conversion(ins: Ins): void {
    const given = this.get(ins.a!);
    const to = ins.dst!.type;
    const a = given.whole !== null && to.kind === TK.Int ? new Abs(given.whole) : given;
    const from = a.v.type;
    if (!this.isPlain(from)) {
      if (from === to || (this.isNullable(from) && to.has(TK.Any)) || (from.kind === TK.Any && to.isBoxed() && to.has(TK.Any))) return this.set(ins.dst!, a);
      const canWait = to.kind === TK.Class && this.isDeferred(a);
      const known = canWait ? this.defer(ins, a.v, "!" + to.id + ins.checked) : new Abs(this.emit(Op.Conv, to, a.v, null).dst!);
      known.isStable = a.isStable;
      if (!canWait) this.cur.last().checked = ins.checked;
      if (!canWait) this.cur.last().wraps = ins.wraps;
      if (!canWait) this.cur.last().isStable = a.isStable;
      if (from.isBoxed() && !a.v.isSetAgain) known.boxed = a.v;
      const better = canWait ? this.s.memory.find(a.origin, null, FORM) : null;
      if (better !== null) return this.set(ins.dst!, better.inRegister(-1));
      known.knowsAs(a);
      if (ins.checked && this.isPlain(to) && from.isBoxed()) this.learn(a, known, to.kind === TK.Class);
      return this.set(ins.dst!, known);
    }
    if (to.isBoxed() && this.decide(from, to) === Answer.Yes && (to.has(TK.Any) || from.kind === TK.Class || from.isSingleton() || (from.kind === TK.Str && to.member(TK.Str) === this.ts.str))) {
      return this.set(ins.dst!, a.whole === null ? a : new Abs(a.whole));
    }
    if (from.kind === TK.Str && to.cls?.name === "Str") return this.set(ins.dst!, a);
    const form = from.kind === TK.Str && to.kind === TK.Class ? this.s.memory.find(a.origin, null, FORM) : null;
    if (form !== null && this.decide(form.v.type, to) === Answer.Yes) return this.set(ins.dst!, form);
    if (from.kind === TK.Int && to.kind === TK.F64) return this.set(ins.dst!, this.double(a));
    const answer = (to === this.ts.atom && from.lit) || this.isNarrowText(a, to) ? Answer.Yes : this.decide(from, to);
    if (answer === Answer.Yes && from.kind === to.kind) return this.set(ins.dst!, a);
    if (answer === Answer.Yes && to.kind === TK.Union && to.rep === Rep.Ptr && (from.kind !== TK.Str || to.member(TK.Str) === this.ts.str)) return this.set(ins.dst!, a);
    if (answer === Answer.Yes && to.kind === TK.Union && to.rep === Rep.Tagged && to.members.every(m => this.isPlain(m))) return this.set(ins.dst!, a);
    if (answer === Answer.Yes) return this.set(ins.dst!, new Abs(this.as(a, to)));
    if (a.isConst() && from.kind === TK.Int && to.isWord64() && a.v.num >= 0) return this.set(ins.dst!, new Abs(this.p.constant(to, 0, String(a.v.num))));
    if (a.isConst() && from.kind === TK.Int && to === this.ts.u32 && !ins.checked) return this.set(ins.dst!, this.number(a.v.num >>> 0));
    const c = this.emit(Op.Conv, to, answer === Answer.No && ins.a!.type.isBoxed() ? this.operand(ins.a!) : a.v, null);
    c.checked = ins.checked || (answer === Answer.No && from.kind !== to.kind && from.kind !== ins.a!.type.kind);
    c.wraps = ins.wraps;
    if (a.offset >= 0 && to === this.ts.u32 && this.form === Form.General) c.wraps = !(c.checked = false);
    const result = new Abs(c.dst!);
    result.offset = a.offset;
    if (from.kind === TK.Int && to.kind === TK.Int && !ins.wraps && !a.origin.isSetAgain) result.position = a.position ?? a.origin;
    c.isStable = a.offset >= 0;
    if (to.kind === TK.Class) result.knowsAs(a);
    if (ins.checked && to.kind === TK.Class && from.kind === TK.Class) this.learn(a, result, true);
    this.set(ins.dst!, result);
  }

  private test(ins: Ins): void {
    let a = this.get(ins.a!);
    const isHint = ins.name === "held";
    const from = a.v.type;
    const wanted = ins.name === "index" && from.kind !== TK.Int ? this.ts.i32 : ins.ty!;
    if (isHint && !this.s.hasBranched && this.s.start >= 0) {
      const doubt = this.subject.ambiguity(this.s.start);
      this.s.isCalm = doubt === 2 || (doubt === 1 && !this.s.env.some(e => e.register >= 0 && e.v.type.isNumber()));
    }
    const isDouble = from.isNumber() ? !this.fitsI32(from) : this.s.world !== World.Anything && (this.kindsOf(a) & 2) !== 0 && !this.isMixed(a);
    let answer = isHint && isDouble ? Answer.No : this.decide(from, wanted);
    if (answer === Answer.Maybe && this.s.memory.unmadeAs(a.v)?.isSum() === false) answer = Answer.No;
    if (this.isNarrowText(a, ins.ty!)) answer = Answer.Yes;
    if (answer !== Answer.Maybe) return this.set(ins.dst!, this.boolean(answer === Answer.Yes));
    if (from.kind === TK.Str && ins.ty!.kind !== TK.Str) return this.testForm(ins, a);
    if (from.kind === TK.F64) {
      const boxed = new Abs(this.as(a, this.ts.any));
      this.learn(a, boxed, false);
      a = boxed;
    }
    const canRestart = this.s.start >= 0 && !this.s.hasActed && this.s.world !== World.Anything && !this.discovers;
    if (canRestart && from.isBoxed() && this.isUsuallyNot(a, ins.ty!, isHint)) return this.set(ins.dst!, this.boolean(false));
    const c = this.emit(Op.Is, this.ts.bool, a.v, null);
    const isWhole = canRestart && ins.ty!.kind === TK.F64 && this.kindsOf(a) === 1;
    const isLarge = canRestart && ins.ty!.kind === TK.F64 && (this.kindsOf(a) | 1) === 3 && a.register >= 0 && (this.flow.step(this.s.start).live[a.register] & NO_LARGE) === 0;
    const only = isWhole ? this.ts.i32 : isLarge && !this.subject.sawFractions(this.s.start, a.register) ? this.large() : canRestart && ins.ty!.kind === TK.Class ? this.classOfKinds(this.kindsIn(this.kindsOf(a), ins.ty!)) : null;
    c.ty = only ?? wanted;
    c.isOfFractions = a.register >= 0 && this.subject.sawFractions(this.s.start, a.register);
    const result = new Abs(c.dst!);
    result.ask().tested = a;
    result.ask().type = c.ty;
    result.ask().wider = c.ty === wanted ? null : wanted;
    result.isHint = isHint;
    this.set(ins.dst!, result);
  }

  /** Numbers among strings and objects are likely to be integers. */
  private isMixed(a: Abs): boolean {
    const kinds = this.kindsOf(a);
    return (kinds & 1) !== 0 && (kinds & ~this.kindsIn(-1, this.ts.f64) & ~this.kindsIn(-1, this.ts.undef) & ~this.kindsIn(-1, this.ts.nul)) !== 0;
  }

  private testForm(ins: Ins, a: Abs): void {
    const form = this.s.memory.find(a.origin, null, FORM);
    const answer = form === null ? Answer.Maybe : this.decide(form.v.type, ins.ty!);
    if (answer !== Answer.Maybe) return this.set(ins.dst!, this.boolean(answer === Answer.Yes));
    this.copy(ins);
    if (ins.ty!.kind !== TK.Class || a.isConst() || this.discovers) return;
    this.get(ins.dst!).ask().tested = a;
    this.get(ins.dst!).ask().type = ins.ty;
  }

  private learnForm(a: Abs, t: Type): void {
    const m = this.s.memory;
    m.loaded = m.loaded.filter(l => !l.isAt(a.origin, null, FORM, null));
    m.note(new Loaded(a.origin, null, FORM, this.narrowed(a, t), true));
  }

  /** One test for what it has always been is better than several for what it has never been. */
  private isUsuallyNot(a: Abs, type: Type, isHint: boolean): boolean {
    const kinds = this.kindsOf(a);
    if (kinds === 0 || this.expected(kinds, type) !== Answer.No) return false;
    if (isHint) return true;
    const usual = this.typeForKinds(kinds);
    if (!this.isPlain(usual) || this.decide(usual, type) !== Answer.No || this.decide(a.v.type, usual) !== Answer.Maybe) return false;
    const test = this.emit(Op.Is, this.ts.bool, a.v, null);
    test.ty = usual;
    this.provided(test.dst!, () => void this.leave(World.Anything));
    this.learn(a, this.narrowed(a, usual), true);
    return true;
  }

  private isNarrowText(a: Abs, t: Type): boolean {
    return a.isConst() && a.v.type.kind === TK.Str && t.cls?.name === "Str8" && this.ts.strLit(a.v.str).isNarrow;
  }

  private isEitherUnmade(x: Abs, y: Abs): boolean {
    return this.s.memory.unmadeAs(x.v)?.isSum() === false || this.s.memory.unmadeAs(y.v)?.isSum() === false;
  }

  private binary(ins: Ins): void {
    const x = this.get(ins.a!);
    const y = this.get(ins.b!);
    const kind = ins.a!.type;
    if (this.isEitherUnmade(x, y)) return this.set(ins.dst!, this.boolean((x.v === y.v) === (ins.sub === B.Eq)));
    if (kind.isBoxed() && ins.sub === B.Eq) return this.set(ins.dst!, this.sameWord(x, y, kind));
    if (kind.kind === TK.F64) {
      const result = this.doubles(ins.sub, x, y, ins.dst!.type);
      if (ins.sub <= B.Mul && (x.whole === null || y.whole === null)) result.isInexact = true;
      if (this.cur.ins.at(-1)?.dst === result.v && this.cur.last().op === Op.Bin) this.cur.last().isOfFractions = this.subject.madeFractions(this.s.start);
      return this.set(ins.dst!, result);
    }
    if (kind.kind === TK.Class && x.origin === y.origin) return this.set(ins.dst!, this.boolean(ins.sub === B.Eq));
    if (kind.kind !== TK.Int) return void this.copy(ins);
    const isMasked = ins.sub === B.Inside && x.v.type.lo >= 0 && x.v.type.hi < this.subject.leastLength(this.s.start) && this.s.world !== World.Anything;
    const result = this.integers(ins.sub, isMasked ? this.number(x.v.type.hi).v : x.v, y.v, ins.dst!.type, ins.checked);
    if (result.isConst() && x.offset < 0) return this.set(ins.dst!, result);
    if (result.isConst()) throw new Error("A position on the stack is not known");
    result.isProduct = ins.sub === B.Mul && result.v !== x.v;
    if (ins.sub === B.Inside && this.s.presumes && this.cur.ins.at(-1)?.dst === result.v) this.cur.last().name = "presumed";
    if (ins.sub === B.Inside) result.ask().within = x;
    if (ins.sub === B.Inside) result.ask().high = y.v.type.hi - 1;
    if (ins.sub === B.UShr && y.isConst() && y.v.num === 0 && !result.isConst() && !x.origin.isSetAgain) result.position = x.position ?? x.origin;
    if (ins.sub >= B.Lt && ins.sub <= B.Ge && y.isConst() && !result.isConst() && this.s.opened !== null && x.offset < 0) {
      result.ask().bounded = x;
      result.ask().limit = y.v.num + (ins.sub === B.Le || ins.sub === B.Gt ? 1 : 0);
      result.negated = ins.sub >= B.Gt;
    }
    if (ins.sub === B.Add && x.offset >= 0 && result !== x) result.offset = y.isConst() ? x.offset + (y.v.num as int) : SOMEWHERE;
    this.set(ins.dst!, result);
  }

  /** -0 passes for one. */
  large(): Type {
    return this.ts.range(-(2 ** 48), 2 ** 48);
  }

  private isFraction(a: Abs): boolean {
    return a.v.type.kind === TK.F64 && a.whole === null;
  }

  private atLeast(v: Var, least: number): Var {
    return v.type.lo >= least ? v : this.narrowed(new Abs(v), this.ts.range(least, v.type.hi)).v;
  }

  private cut(v: Var): Abs {
    if (this.fitsI32(v.type)) return new Abs(v);
    const ins = this.emit(Op.Un, this.ts.i32, v, null);
    ins.sub = B.ToInt32;
    return new Abs(ins.dst!);
  }

  private cutQuotient(x: Var, y: Var): Abs {
    const exactly = (): Abs => this.cut(this.integers(B.IDiv, x, this.atLeast(y, 1), this.ts.range(-2 * LONG, 2 * LONG), true).v);
    if (y.type.lo > 0) return exactly();
    const [usual, odd, after] = [this.block(false), this.block(true), this.block(false)], result = this.temp(this.ts.i32);
    this.branch(this.integers(B.Gt, y, this.number(0).v, this.ts.bool, false).v, usual, odd);
    this.cur = odd;
    this.mov(result, this.cut(this.doubles(B.Div, this.double(new Abs(x)), this.double(new Abs(y)), this.ts.f64).v).v);
    this.jump(after);
    this.cur = usual;
    this.mov(result, exactly().v);
    this.jump(after);
    this.cur = after;
    return new Abs(this.emit(Op.Mov, this.ts.i32, result, null).dst!);
  }

  /** Whether integers will do, given that `x` is at least `least` and `y` is positive. */
  private staysWhole(x: Var, least: number, y: Var): boolean {
    if (this.discovers || this.s.start < 0 || x.type.hi < least || y.type.hi <= 0) return false;
    if (x.type.lo >= least && y.type.lo > 0) return true;
    if (this.s.world === World.Anything || this.hasToStay() || !(this.yieldsIntegers() || this.yieldsLarge())) return false;
    for (const test of [this.integers(B.Ge, x, this.number(Math.max(least, x.type.lo)).v, this.ts.bool, false), this.integers(B.Gt, y, this.number(0).v, this.ts.bool, false)]) {
      if (!test.isConst()) this.provided(test.v, () => void this.leave(World.Anything));
    }
    return true;
  }

  private floorOfQuotient(ins: Ins, a: Abs): boolean {
    if (a.quotientOf === null || !this.staysWhole(a.quotientOf[0], -Infinity, a.quotientOf[1])) return false;
    const [x, y] = a.quotientOf;
    this.set(ins.dst!, this.double(this.integers(x.type.lo < 0 ? B.FloorDiv : B.IDiv, x, this.atLeast(y, 1), this.ts.range(-2 * LONG, 2 * LONG), true)));
    return true;
  }

  private remainder(ins: Ins): boolean {
    const [x, y] = [this.get(ins.args[0]).whole, this.get(ins.args[1]).whole];
    if (x === null || y === null || this.fitsI32(x.type) || !this.staysWhole(x, 0, y)) return false;
    this.set(ins.dst!, this.double(this.integers(B.Mod, this.atLeast(x, 0), this.atLeast(y, 1), this.ts.range(0, 2 * LONG), true)));
    return true;
  }

  /** The types of remainders */
  readonly rests = new Set<Type>();

  /** Of what has just turned out not to be negative, by what is positive */
  private wholeRemainder(ins: Ins): void {
    const x = this.get(ins.args[0]).whole!, held = this.s.registers.find(a => a?.v === x) ?? null;
    if (held !== null) this.isBetween(held, 0, x.type.hi as int);
    const known = held === null ? this.atLeast(x, 0) : this.s.registers[held.register]!.v;
    const rest = this.integers(B.Mod, known, this.atLeast(this.get(ins.args[1]).whole!, 1), this.ts.range(0, LONG), true);
    const isWord = !this.fitsI32(rest.v.type) && rest.v.type.hi < 4294967295;
    if (this.get(ins.args[1]).isConst() && this.fitsI32(rest.v.type)) this.root().rests.add(rest.v.type);
    this.set(ins.dst!, this.double(isWord ? this.narrowed(rest, this.ts.range(0, 4294967295)) : rest));
  }

  private unary(ins: Ins): void {
    const a = this.get(ins.a!);
    const from = a.whole ?? a.v;
    if (ins.sub === B.Not && a.isConst()) return this.set(ins.dst!, this.boolean(a.v.type === this.ts.no));
    if (ins.sub === B.BitNot && a.isConst() && this.fitsI32(a.v.type)) return this.set(ins.dst!, this.number(~a.v.num));
    if (ins.sub === B.ToInt32 && a.quotientOf !== null && !this.discovers) return this.set(ins.dst!, this.cutQuotient(a.quotientOf[0], a.quotientOf[1]));
    if (ins.sub === B.ToInt32 && from.kind === VK.Const) return this.set(ins.dst!, this.number(from.num | 0));
    if (ins.sub === B.ToInt32 && this.fitsI32(from.type)) return this.set(ins.dst!, from === a.v ? a.inRegister(-1) : new Abs(from));
    if (ins.sub === B.Abs && a.whole !== null && !this.discovers) {
      const size = this.emit(Op.Un, this.ts.range(0, Math.max(-from.type.lo, from.type.hi)), from, null);
      size.sub = B.Abs;
      return this.set(ins.dst!, this.double(new Abs(size.dst!)));
    }
    const c = this.copy(ins);
    if (ins.sub === B.ToInt32) c.a = from;
    else this.get(ins.dst!).isInexact = this.isFraction(a);
    if (ins.sub !== B.Not) return;
    const result = this.get(ins.dst!);
    result.asks = a.asks;
    result.isHint = a.isHint;
    result.negated = !a.negated;
  }

  /** False if the instruction ends here. */
  private primitive(ins: Ins, b: Block, index: int): boolean {
    const arg = (i: int): Abs => this.get(ins.args[i]);
    const whole = (i: int): int => {
      if (!this.discovers && !arg(i).isConst()) throw new Error(ins.name + " is given what is no constant in " + this.fn.name);
      return 0 + (arg(i).v.num as int);
    };
    if (this.tracer !== null && ins.name !== "expose") for (const v of ins.args) this.tracer.decides(this.get(v).v);
    switch (ins.name) {
      case "isSpecialized":
        this.set(ins.dst!, this.boolean(true));
        return true;
      case "sameWord":
        this.set(ins.dst!, this.isEitherUnmade(arg(0), arg(1)) ? this.boolean(arg(0).v === arg(1).v) : this.sameWord(arg(0), arg(1), ins.args[0].type));
        return true;
      case "isInlined":
        this.set(ins.dst!, this.boolean(this.site !== null));
        return true;
      case "isGiven":
        this.set(ins.dst!, this.boolean(this.isGiven()));
        return true;
      case "isWrapper":
        this.set(ins.dst!, this.boolean(this.form === Form.Wrapper && !this.discovers));
        return true;
      case "isGeneral":
        this.set(ins.dst!, this.boolean(this.form === Form.General && !this.discovers));
        return true;
      case "isCool":
        this.set(ins.dst!, this.boolean(this.isCool()));
        return true;
      case "isUneventful":
        this.set(ins.dst!, this.boolean(!this.discovers && this.s.start >= 0 && this.s.world !== World.Anything && this.subject.isUneventful(this.s.start)));
        return true;
      case "isNew":
        this.set(ins.dst!, this.boolean(this.isNew()));
        return true;
      case "isCodeKnown":
        this.set(ins.dst!, this.boolean(arg(0).lore.callee !== null));
        return true;
      case "astray":
        if (this.discovers || !this.root().isLenient) return this.discovers || this.leave(World.Anything);
        this.s.isAstray = this.s.hasStrayed = this.cur.cold = true;
        return true;
      case "isAstray":
        this.set(ins.dst!, this.boolean(this.s.isAstray));
        return true;
      case "giveWay":
        if (this.discovers) return true;
        this.lower();
        this.handOver(this.s, whole(0));
        return false;
      case "isProfiled":
        this.set(ins.dst!, this.boolean(this.discovers || (this.subject.isProfiled() && this.s.world !== World.Anything)));
        return true;
      case "expose":
        this.s.owedFrom = whole(1);
        this.s.owedCount = whole(2);
        this.s.isOwed = true;
        this.tracer?.decides(arg(2).v);
        for (let i = 0; i < whole(2); i++) this.tracer?.reads(this.tracer.name(arg(1).v, i), whole(1) + i, this.s.writtenAs);
        if (this.discovers || (this.form === Form.General && this.s.start >= 0 && this.needsMemory(this.s.start))) this.settle();
        return true;
      case "saveFor": {
        this.tracer?.giveUp();
        if (this.discovers) {
          this.flow.resumes.push(whole(2));
          this.flow.step(whole(2)).into = whole(3);
          this.flow.link(this.s.start, whole(2), [whole(3), whole(3) + 1]);
          return true;
        }
        const live = this.flow.step(whole(2)).live;
        for (let r = 0; r + 1 < live.length; r++) {
          if (live[r] === 0 || r === whole(3) || r === whole(3) + 1) continue;
          this.save(arg(1), r);
        }
        return true;
      }
      case "restoreFrom":
        this.saved = [arg(1), arg(2), arg(3)];
        return true;
      case "exposeFor":
        this.tracer?.giveUp();
        if (this.discovers) {
          this.flow.resumes.push(whole(1));
          this.flow.link(this.s.start, whole(1), [whole(2), whole(2) + 1]);
        } else {
          const live = this.flow.step(whole(1)).live;
          const kept: i32[] = [];
          for (let r = 0; r + 1 < live.length; r++) if (live[r] !== 0 && r !== whole(2) && r !== whole(2) + 1) kept.push(r);
          this.expose(arg(0), kept, kept);
          this.raise(live.length);
        }
        return true;
      case "mayBeNumber":
        this.set(ins.dst!, this.boolean(this.decide(arg(0).v.type, this.ts.f64) !== Answer.No));
        return true;
      case "rarely":
        if (this.isNew()) return this.leave(World.Anything);
        this.cur.cold ||= this.form === Form.General && this.s.hasBranched && !this.discovers;
        if (this.s.world === World.Anything || !this.s.hasBranched) return true;
        if (!this.subject.isProfiled()) return this.s.isCalm || this.leave(World.Anything);
        return !this.yieldsIntegers() || this.s.env.some(a => (this.kindsOf(a) & ~3) !== 0) || this.leave(World.Anything);
      case "aside":
        this.cur.cold ||= this.s.hasBranched && !this.discovers;
        return true;
      case "unexpected":
        return this.discovers || this.leave(World.Anything);
      case "isMarked":
        this.set(ins.dst!, this.isMarked(arg(0), arg(1).v, whole(2), whole(3)));
        return true;
      case "isAtStage":
        if (whole(1) >= FIRST_DECLARED) this.testFor(ins, ins.args[0], this.p.declaredAt.get(whole(1) * 65536 + whole(2))!.type!);
        else this.set(ins.dst!, this.isAtStage(arg(0), whole(1), whole(2)));
        return true;
      case "stageOf": {
        const mark = this.s.memory.markOf(arg(0).origin);
        if (mark !== null && !mark.isDoubtful && mark.low === mark.high && mark.low > MARKED) this.set(ins.dst!, this.number(mark.low - MARKED));
        else this.copy(ins);
        return true;
      }
      case "fieldAt":
        this.set(ins.dst!, this.fieldAt(arg(0), this.fieldNumbered(whole(1))));
        return true;
      case "fitsField":
        this.set(ins.dst!, this.fitsField(ins, this.fieldNumbered(whole(0))));
        return true;
      case "setField":
        this.setField(arg(0), this.fieldNumbered(whole(1)), arg(2));
        return true;
      case "canAdvance":
        this.set(ins.dst!, this.canAdvance(arg(0), this.p.stages!.goals[whole(1)].type!));
        return true;
      case "advance":
        this.advance(arg(0), whole(1));
        return true;
      case "staged":
        if (!this.discovers && !(arg(0).isConst() && arg(1).isConst())) return this.leave(World.Anything);
        this.set(ins.dst!, this.staged(ins, whole(0), whole(1)));
        return true;
      case "isClear":
        this.set(ins.dst!, this.isClear(whole(1)));
        return true;
      case "generation":
        this.set(ins.dst!, this.number(this.root().generation));
        return true;
      case "isMarkKnown": {
        const mark = this.s.memory.markOf(arg(0).origin);
        this.set(ins.dst!, this.boolean(mark !== null && mark.high - mark.low <= (this.isCool() ? 64 : 0)));
        return true;
      }
      case "guessCode":
        return this.guessCode(arg(0), arg(1), arg(2).v.str, b, index);
      case "isAsSeen":
        return this.isUsual(ins, arg(0));
      case "ignoresSign":
        this.set(ins.dst!, this.boolean(!this.discovers && (!this.flow.isAsked(this.s.start, whole(0), Ask.Sign) || this.isIdle(whole(0)) || this.goesIntoInteger(whole(0)))));
        return true;
      case "unusual":
        if (this.retreats()) return false;
        if (this.discovers || this.s.start < 0 || !this.subject.isUneventful(this.s.start)) return true;
        if (!this.canAffordDetour()) return this.leave(World.Anything);
        this.s.isAstray = this.s.hasStrayed = this.cur.cold = true;
        return true;
      case "single": {
        const made = arg(0).isConst() ? this.only(this.ts.strLit(String.fromCharCode(whole(0)))).inRegister(-1) : this.defer(ins, arg(0).v, "single");
        made.tell().unit = arg(0).v;
        this.set(ins.dst!, made);
        return true;
      }
      case "promiseMark":
        this.s.memory.mark(arg(0).origin, whole(1), whole(1));
        this.s.memory.leadsBack(arg(0).origin);
        return true;
      case "promiseNumber": {
        const known = arg(0).inRegister(arg(0).register);
        known.tell().number = whole(1);
        this.learn(arg(0), known, true);
        return true;
      }
      case "numberKnown":
        this.set(ins.dst!, this.number(Math.max(arg(0).lore.number, 0)));
        return true;
      case "promiseCode": {
        const known = arg(0).inRegister(arg(0).register);
        known.tell().callee = this.subject.numbered(whole(1));
        known.tell().native = this.closuresNamed(String(whole(1))).at(0) ?? null;
        known.tell().serial = Math.max(-whole(1), 0);
        this.learn(arg(0), known, true);
        return true;
      }
      case "promiseKind": {
        const like = new Ins(Op.Conv, ins.pos);
        like.dst = this.temp(this.p.classNamed(this.subject.nameOfClass(whole(1)))!.type!);
        like.checked = !this.fits(arg(0).v.type, like.dst.type);
        const known = this.defer(like, arg(0).v, "!" + like.dst.type.id + like.checked).knowsAs(arg(0));
        known.tell().block = arg(2).isConst() ? null : arg(2);
        known.tell().thing = this.subject.thingAt(this.s.start);
        this.learn(arg(0), known, true);
        return true;
      }
      case "planFor": {
        const plan = arg(2).inRegister(-1);
        const isKnown = arg(0).isConst() && arg(0).v.type.kind === TK.Str && !this.discovers && this.s.world !== World.Anything && this.subject.isProfiled();
        plan.role = Role.Cache;
        plan.index = this.subject.planFor(isKnown ? arg(0).v.str : null, arg(1).v.type === this.ts.yes);
        this.set(ins.dst!, plan);
        return true;
      }
      case "forLater":
        this.set(ins.dst!, arg(0));
        return true;
      case "lasts": {
        const m = this.s.memory, scope = this.t.scopeOfFunction;
        for (const l of m.loaded) l.isSetOnce ||= l.isAt(arg(1).origin, this.t.variables, whole(2), null);
        const isMade = !arg(0).isConst() && m.unmadeAs(arg(0).v) === null && m.unmadeAs(arg(1).v) === null;
        if (arg(3).v.type === this.ts.yes && isMade && !this.discovers && m.find(arg(0).origin, scope, -1) === null) m.note(new Loaded(arg(0).origin, scope, -1, arg(1).inRegister(-1), true));
        return true;
      }
      case "staysPut": {
        const known = arg(0).inRegister(arg(0).register);
        known.staysPut = !known.isConst();
        this.learn(arg(0), known, false);
        return true;
      }
      case "meetsParts":
        this.set(ins.dst!, this.boolean(arg(0).lore.block === null && this.subject.meetsParts(this.s.start)));
        return true;
      case "atLeast":
      case "tail": {
        const size = arg(0).lore.size;
        if (ins.name === "atLeast" && size !== null && size.v.type.lo >= arg(1).v.type.hi) this.set(ins.dst!, arg(0).inRegister(-1));
        else if (ins.name === "tail" && this.s.memory.unmadeAs(arg(0).v) !== null) this.set(ins.dst!, this.tailOfUnmade(ins, arg(0)));
        else this.copy(ins).isStable = this.s.start === ENTRY || arg(0).isStable;
        const result = this.get(ins.dst!);
        result.owner = ins.name === "tail" ? arg(0) : arg(0).owner;
        result.field = ins.name === "tail" ? ins.ty!.cls!.tail!.name : arg(0).field;
        if (ins.name === "atLeast") result.origin = arg(0).origin;
        result.isStable = arg(0).isStable;
        result.tell().size = arg(0).lore.size;
        result.isFresh = arg(0).isFresh;
        return true;
      }
      case "oneOf":
        this.tracer?.giveUp();
        if (arg(0).isConst()) this.set(ins.dst!, arg(0));
        else this.caseByCase(arg(0).v, upTo(whole(1)), (s, into, i) => {
          s.set(ins.dst!, this.number(i));
          this.work.push(new Work(b, index + 1, s, into));
        });
        return arg(0).isConst();
      default:
        if (this.changeList(ins) || (ins.name === "floor" && this.floorOfQuotient(ins, arg(0)))) return true;
        this.copy(ins).isStable = ins.name === "windowAt" || (this.s.start === ENTRY && this.leadsToBase(ins.dst) && (this.piece?.kept ?? 0) === 0);
        if (ins.name === "floatOf" || ins.name === "sqrt") this.get(ins.dst!).isInexact = true;
        if (ins.args.length > 1 && arg(1).isProduct) arg(1).v.isWide = true;
        this.s.isDisturbed ||= ins.name === "stackInUse";
        this.s.acts(ins.dst === null || ins.cases.some(c => c !== 0) || !READS.has(ins.name));
        return true;
    }
  }

  isMarked(x: Abs, mark: Var, low: number, high: number): Abs {
    const known = this.s.memory.markOf(x.origin);
    if (known !== null && known.high < MARKED && doubts.recalls && mark.kind !== VK.Const) this.isIndeed(mark, this.ts.range(known.low, known.high), "");
    if (known !== null && known.low >= low && known.high <= high) return this.boolean(true);
    if (known !== null && (known.high < low || known.low > high)) return this.boolean(false);
    const test = low === high ? this.integers(B.Eq, mark, this.number(low).v, this.ts.bool, false).v : this.emit(Op.Is, this.ts.bool, mark, null).dst!;
    if (low !== high) this.cur.last().ty = this.ts.range(low, high);
    const result = new Abs(test);
    result.ask().marked = x;
    result.ask().low = Math.max(low, known?.low ?? low);
    result.ask().high = Math.min(high, known?.high ?? high);
    return result;
  }

  // ── stages ──

  private fieldNumbered(n: int): Field {
    return n >= DECLARED_FIELDS ? this.p.declaredFields[n - DECLARED_FIELDS] : this.p.stages!.fields[n];
  }

  private testFor(ins: Ins, value: Var, t: Type): Abs {
    const test = new Ins(Op.Is, ins.pos);
    test.a = value;
    test.ty = t;
    test.dst = ins.dst;
    this.test(test);
    return this.get(ins.dst!);
  }

  private isAtStage(x: Abs, low: int, high: int): Abs {
    const stages = this.p.stages!;
    const m = this.s.memory;
    const type = x.v.type;
    const known = m.markOf(x.origin);
    const isSure = known !== null && known.low >= MARKED && !known.isDoubtful && type.kind === TK.Class && m.unmadeAs(x.v) === null;
    if (isSure && doubts.recalls) this.isIndeed(x.v, stages.test(new Range((known!.low - MARKED) as int, (known!.high - MARKED) as int)), "stage");
    const isOther = known !== null && (known.high < MARKED + low || known.low > MARKED + high);
    if (isOther || (known === null && m.unmadeAs(x.v) !== null) || this.decide(type, stages.base.type!) === Answer.No) return this.boolean(false);
    if (known !== null && known.low >= MARKED + low && known.high <= MARKED + high) {
      if (this.isNullable(type)) return this.isThere(x, known);
      if (!known.isDoubtful) return this.boolean(true);
      return this.hasStayed(known);
    }
    const range = new Range(Math.max(low, ((known?.low ?? 0) - MARKED) as int), Math.min(high, ((known?.high ?? 2 * MARKED) - MARKED) as int));
    const room = stages.roomIn(range).type!;
    if (this.decide(type, room) === Answer.No) return this.boolean(false);
    const test = this.emit(Op.Is, this.ts.bool, x.v, null);
    test.ty = stages.test(range);
    test.name = "stage";
    const result = new Abs(test.dst!);
    result.ask().marked = x;
    result.ask().low = MARKED + range.low;
    result.ask().high = MARKED + range.high;
    result.ask().becomes = this.decide(type, room) === Answer.Yes ? null : this.isNullable(type) && this.decide(this.cellIn(type), room) === Answer.Yes ? this.cellIn(type) : room;
    return result;
  }

  private hasStayed(known: Mark): Abs {
    return this.isClear(this.p.stages!.bitsOf((known.low - MARKED) as int, (known.high - MARKED) as int));
  }

  private isThere(x: Abs, known: Mark): Abs {
    const hasStayed = known.isDoubtful ? this.hasStayed(known) : this.boolean(true);
    if (!hasStayed.isConst()) {
      this.provided(hasStayed.v, () => void this.giveUp());
      this.s.memory.clear = -1;
    }
    const test = this.emit(Op.Is, this.ts.bool, x.v, null);
    test.ty = this.cellIn(x.v.type);
    const result = new Abs(test.dst!);
    result.ask().tested = x;
    result.ask().type = test.ty;
    return result;
  }

  /** Before the instruction has done anything. */
  private giveUp(): void {
    if (this.leave(World.Anything)) throw new Error("It is too late to give up at " + this.s.start);
  }

  /** `x`, where it is what the mark of `t` says. */
  stageRequired(x: Abs, t: Type, require: (c: Var) => void): Abs {
    const range = new Range((t.lo - MARKED) as int, (t.hi - MARKED) as int);
    const test = this.emit(Op.Is, this.ts.bool, x.v, null);
    test.ty = t.kind === TK.Class ? this.p.stages!.test(range) : this.ts.union(t.members.map(m => (m.isNullish() ? m : this.p.stages!.test(range))));
    test.name = "stage";
    require(test.dst!);
    const plain = this.withoutMark(t), fits = this.fits(x.v.type, plain);
    if (!fits && !this.p.stages!.roomIn(range).extendsClass(t.cls ?? this.cellIn(t).cls!)) {
      const isOne = this.emit(Op.Is, this.ts.bool, x.v, null);
      isOne.ty = plain;
      require(isOne.dst!);
    }
    this.s.memory.mark(x.origin, t.lo, t.hi);
    const known = fits ? x : this.atLeastAs(x, plain);
    if (known.origin !== x.origin) this.s.memory.mark(known.origin, t.lo, t.hi);
    return known;
  }

  private atLeastAs(x: Abs, t: Type): Abs {
    if (this.decide(x.v.type, t) === Answer.Yes) return x;
    const m = this.s.memory;
    const before = m.typedFor(x.origin);
    const isKnown = before !== null && this.decide(before.type, t) === Answer.Yes;
    const known = isKnown ? new Abs(before!).knowsAs(x) : this.narrowed(x, t);
    if (!isKnown && !t.isSingleton()) {
      this.cur.last().checked = true;
      m.forgetTyped(v => v === x.origin);
      m.typed.push(x.origin, known.v);
    }
    this.learn(x, known, true);
    return known;
  }

  private placeOfField(x: Abs, f: Field): Place {
    return new Place(this.real(this.atLeastAs(x, f.owner.type!).v), true, [new Proj(PK.Field, f, null, f.owner.type!, f.type)], f.type);
  }

  private fieldAt(x: Abs, f: Field): Abs {
    const m = this.s.memory;
    const known = m.unmadeAs(x.v)?.parts[f.index] ?? m.find(x.origin, f, -1);
    if (known !== null && !(doubts.recalls && m.unmadeAs(x.v) === null)) return known.inRegister(-1);
    if (m.unmadeAs(x.v) !== null) return this.only(this.p.stages!.unsetOf(f)!);
    const place = this.placeOfField(x, f);
    const load = this.emit(Op.Load, f.type, null, null);
    load.place = place;
    if (known !== null) this.isStill(load.dst!, known);
    if (known !== null) return known.inRegister(-1);
    const result = new Abs(load.dst!);
    const held = this.p.stages?.held.get(f);
    if (held !== undefined && this.canDoubt(MARKED + held.low, MARKED + held.high)) m.mark(result.origin, MARKED + held.low, MARKED + held.high, true);
    m.note(new Loaded(x.origin, f, -1, result, false));
    return result;
  }

  private fitsField(ins: Ins, f: Field): Abs {
    const value = this.get(ins.args[1]);
    const type = value.v.type;
    const held = this.p.stages?.held.get(f);
    const answer = this.decide(type, f.type);
    const known = this.s.memory.markOf(value.origin);
    if (answer === Answer.No || (held === undefined && answer === Answer.Yes) || type.isNullish()) return this.boolean(answer === Answer.Yes);
    const isWide = f.at >= 0 && f.type.kind === TK.Int && type.kind !== TK.Int && !this.fitsI32(f.type);
    if (isWide) return this.testFor(ins, ins.args[1], this.ts.range(Math.max(f.type.lo, this.ts.i32.lo), this.ts.i32.hi));
    if (held === undefined && this.isPlain(f.type)) return this.testFor(ins, ins.args[1], f.type);
    const isInside = held !== undefined && known !== null && known.low >= MARKED + held.low && known.high <= MARKED + held.high;
    if (isInside && answer === Answer.Yes) return this.boolean(true);
    if (held !== undefined && (type.kind === TK.Class || f.type.kind === TK.Class)) return this.isAtStage(value, held.low, held.high);
    const test = this.emit(Op.Is, this.ts.bool, value.v, null);
    test.ty = f.at >= 0 ? f.type : this.p.stages!.testFor(f);
    test.name = f.at >= 0 ? "" : "stage";
    const result = new Abs(test.dst!);
    result.ask().marked = value;
    result.ask().low = held === undefined ? 0 : MARKED + held.low;
    result.ask().high = held === undefined ? 0 : MARKED + held.high;
    result.ask().becomes = answer === Answer.Yes ? null : f.type;
    return result;
  }

  private setField(x: Abs, f: Field, given: Abs): void {
    const m = this.s.memory;
    const value = this.decide(given.v.type, f.type) === Answer.Yes ? given : this.atLeastAs(given, given.v.type.kind === TK.Class && f.type.kind === TK.Union ? this.cellIn(f.type) : f.type);
    const u = m.unmadeAs(x.v);
    this.s.acts();
    if (u !== null) return this.change(u.with(f.index, value.inRegister(-1)));
    m.isUntouched = false;
    const place = this.placeOfField(x, f);
    this.emit(Op.Store, null, this.as(value, f.type), null).place = place;
    m.stored(x.origin, f, -1, false);
    m.note(new Loaded(x.origin, f, -1, value.inRegister(-1), false));
  }

  private canAdvance(x: Abs, goal: Type): Abs {
    const answer = this.decide(x.v.type, goal);
    if (answer !== Answer.Maybe || this.s.memory.unmadeAs(x.v) !== null) return this.boolean(answer === Answer.Yes);
    const test = this.emit(Op.Is, this.ts.bool, x.v, null);
    test.ty = goal;
    const result = new Abs(test.dst!);
    result.ask().marked = x;
    result.ask().becomes = goal;
    return result;
  }

  private advance(x: Abs, stage: int): void {
    const m = this.s.memory;
    const u = m.unmadeAs(x.v);
    if (u !== null) return this.change(u.at(stage));
    m.isUntouched = false;
    const known = this.atLeastAs(x, this.p.stages!.goals[stage].type!);
    if (known !== x) this.cur.last().checked = true;
    const object = this.real(known.v);
    this.p.stages!.enter(this.emit(Op.Prim, null, null, null), object, stage);
    m.advanced(x.origin, stage, this.p.stages!);
  }

  private staged(ins: Ins, first: int, final: int): Abs {
    const cls = this.p.stages!.nodes[final];
    const made = new Abs(this.temp(cls.type!));
    this.letWait(new Unmade(made.v, ins, "", null, cls.fields.map(() => null), first, final));
    made.isFresh = true;
    return made;
  }

  /** Each test is for all that the copy relies on, which is known in the end. */
  generation = 0;
  /** The number of the copy, and the promises that it counts on. */
  serial = 0;
  readonly relied = new Set<int>();

  root(): Evaluator {
    let root: Evaluator = this;
    for (let site = root.site; site !== null; site = root.site) root = site.caller;
    return root;
  }

  isClear(asked: int, mustAsk = asked !== 0): Abs {
    if (this.discovers) return new Abs(this.temp(this.ts.bool));
    if (this.subject.wasBroken(asked)) return this.boolean(false);
    if (this.form === Form.General) return this.areKept(asked);
    const root = this.root();
    this.p.pledges.each(asked, promise => void root.relied.add(promise));
    if (this.s.memory.clear !== 0 && doubts.recalls) this.isIndeed(this.spoiledAt(root.serial), this.ts.range(0, 0), "");
    if ((!mustAsk && root.generation === 0) || this.s.memory.clear !== 0) return this.boolean(true);
    const result = this.integers(B.Eq, this.spoiledAt(root.serial), this.number(0).v, this.ts.bool, false);
    result.ask().clears = -1;
    return result;
  }

  private spoiledAt(i: int): Var {
    const like = this.t.getsSpoiled.place!;
    const load = this.emit(Op.Load, this.t.getsSpoiled.dst!.type, null, null);
    load.place = new Place(like.base, like.deref, [new Proj(PK.Index, null, this.number(i).v, like.projs[0].from, like.type)], like.type);
    load.proven = this.t.getsSpoiled.proven;
    return load.dst!;
  }

  private areKept(promises: int): Abs {
    const all: Var[] = [];
    this.p.pledges.each(promises, promise => void all.push(this.spoiledAt(this.subject.placeOfPromise(promise))));
    if (all.length === 0) return this.boolean(true);
    return this.integers(B.Eq, all.slice(1).reduce<Var>((a, b) => this.integers(B.Or, a, b, a.type, false).v, all[0]), this.number(0).v, this.ts.bool, false);
  }

  private learnMark(c: Abs, holds: boolean): void {
    const origin = c.asks.marked!.origin;
    const known = this.s.memory.markOf(origin);
    if (holds && c.asks.becomes !== null) this.atLeastAs(c.asks.marked!, c.asks.becomes);
    if (c.asks.low === 0) return;
    if (holds) this.s.memory.mark(origin, c.asks.low, c.asks.high);
    else if (known !== null && c.asks.low === known.low && c.asks.high < known.high) this.confine(known, c.asks.high + 1, known.high);
    else if (known !== null && c.asks.high === known.high && c.asks.low > known.low) this.confine(known, known.low, c.asks.low - 1);
  }

  /** It is not in the rest of `known`, but it may have been. */
  private confine(known: Mark, low: number, high: number): void {
    if (!known.isDoubtful || (this.s.memory.clear !== 0 && this.hasStayed(known).v.type === this.ts.yes)) return this.s.memory.mark(known.origin, low, high);
    const bits = (from: number, to: number): int => this.p.stages!.bitsOf((from - MARKED) as int, (to - MARKED) as int);
    if (bits(low, high) === bits(known.low, known.high)) this.s.memory.mark(known.origin, low, high, true);
  }

  private idOf(code: Abs, name: string = "id"): Var {
    const id = code.v.type.cls!.field(name)!;
    const from = this.real(code.v);
    const load = this.emit(Op.Load, id.type, null, null);
    load.place = new Place(from, true, [new Proj(PK.Field, id, null, from.type, id.type)], id.type);
    return load.dst!;
  }

  private guessCode(f: Abs, code: Abs, name: string, b: Block, index: int): boolean {
    const isGeneral = this.form === Form.General || (this.s.isAstray && this.s.world !== World.Anything);
    if (f.lore.callee !== null || this.discovers || (this.s.world === World.Anything && !isGeneral)) return true;
    const callees = (code.lore.code === null ? this.subject.callees(this.s.start, name) : [code.lore.code]).filter(callee => !isGeneral || callee.direct !== null);
    const runs = (callee: Subject): void => {
      const known = f.inRegister(f.register);
      const its = code.inRegister(-1);
      known.tell().callee = its.tell().code = callee;
      this.learn(f, known, true);
      this.learn(code, its, false);
    };
    for (const callee of callees) {
      if (callee === code.lore.code && callee.field("isReady") !== 0) {
        runs(callee);
        return true;
      }
      const same = this.integers(B.Eq, this.idOf(code), this.number(callee.field("id")).v, this.ts.bool, false);
      const isCold = this.cur.cold;
      this.guess(same.v, () => {
        runs(callee);
        this.work.push(new Work(b, index + 1, this.s, this.cur));
      });
      if (callee !== callees.at(-1)) this.cur.cold = isCold;
    }
    const isInLoop = this.flow.step(this.s.start).isInLoop;
    this.s.isUnready = code.lore.code !== null;
    this.s.stays = this.root().isLenient && (isGeneral || callees.length > 1 || !callees.some(callee => this.isWorthIt(this.subject, this.s.start, callee, isInLoop, this.site?.share ?? 1)));
    return callees.length === 0 || !this.subject.isProfiled() || this.s.stays || this.leave(World.Anything);
  }

  private isUsual(ins: Ins, x: Abs): boolean {
    const pc = this.subject.readerAt(this.s.start), usual = this.typeOfResult(pc);
    const isLow = usual === this.ts.f64 && !this.discovers && (this.flow.step(pc).ofResult & NO_LARGE) === 0;
    const isForDoubles = usual === this.ts.i32 && !this.discovers && this.root().isLenient && (this.flow.step(pc).ofResult & Ask.Integer) === 0;
    const t = isLow && !this.subject.sawFractions(pc, -1) ? this.large() : isForDoubles ? this.ts.f64 : usual;
    // What asks for a property asks for the stage, which says more.
    const isWanted = t.isNumber() || (this.flow.isLookedAt(pc, this.subject.unit(pc + 1)) && !(t.kind === TK.Class && this.p.staged?.extendsClass(t.cls!) === true));
    const isKnown = t !== this.ts.any && !this.discovers && isWanted && x.v.type.kind !== TK.F64 && this.decide(x.v.type, t) !== Answer.No;
    if (isKnown && this.decide(x.v.type, t) !== Answer.Yes) {
      const test = this.emit(Op.Is, this.ts.bool, x.v, null);
      test.ty = t;
      test.isOfFractions = this.subject.madeFractions(this.s.start);
      this.provided(test.dst!, () => void this.leave(World.Anything));
      this.learn(x, this.narrowed(x, t), true);
    }
    this.set(ins.dst!, this.boolean(isKnown));
    return true;
  }

  private leadsToBase(v: Var | null): boolean {
    return v !== null && this.t.getsTop.dst !== v && v.def?.name === "stackUsed";
  }

  private caseByCase(v: Var, values: int[], then: (s: State, into: Block, value: int) => void): void {
    const choice = this.emit(Op.Switch, null, v, null);
    const s = this.s;
    this.cur = this.block(true);
    choice.other = this.cur;
    this.s = s.copy();
    if ((this.form === Form.Reentry || this.form === Form.General) && s.start === ENTRY && this.site === null) this.toBail(v);
    else this.trap("not one of the cases");
    this.s = s;
    for (const value of values) {
      const into = this.block(false);
      choice.addCase(value);
      choice.addTarget(into);
      then(s.copy(), into, value);
    }
  }

  /** A call that comes back is in nobody's way. */
  private canAffordDetour(): boolean {
    const isInLoop = this.flow.step(this.s.start).isInLoop ? !this.s.isFirstRound : this.site?.isInLoop === true && !this.site!.isFirstRound;
    return this.root().isLenient && this.form !== Form.Resumed && this.subject.isCall(this.s.start) && (!isInLoop || this.subject.constructs(this.s.start));
  }

  /** What was taken for granted does not hold. False if the instruction starts over. */
  /** The instruction cannot begin again. */
  private hasToStay(): boolean {
    return this.s.hasActed && (this.s.isDisturbed || !this.canGoBack(this.s, this.s.start));
  }

  private leave(world: World): boolean {
    const s = this.s;
    if (s.world >= world) return true;
    this.cur.cold = true;
    s.world = world;
    if (this.hasToStay()) return true;
    this.lower();
    if (s.hasActed) this.handOver(s, s.start);
    if (s.hasActed) return false;
    this.arrive(s, s.start);
    return false;
  }

  private kindsOf(a: Abs): int {
    return this.inDetail(a) & ~this.subject.forms() & ~(a.origin === this.s.tried ? this.s.ruledOut : 0);
  }

  private inDetail(a: Abs): int {
    const kinds = a.register < 0 ? 0 : this.subject.seen(this.s.start, a.register);
    if (kinds === 1 && !this.discovers && this.root().isLenient && (this.flow.step(this.s.start).live[a.register] & Ask.Integer) === 0) return 3;
    return kinds || (a.lore.seenBy === this.subject ? a.lore.kinds : 0);
  }

  /** The kinds among these that are all `type`, and the class of these, if there is just one. */
  abstract kindsIn(kinds: int, type: Type): int;
  abstract typeOfResult(pc: int): Type;
  abstract typeForKinds(kinds: int): Type;
  abstract classOfKinds(kinds: int): Type | null;

  /** The world for where `c` turns out to be `outcome`. */
  private worldAfter(c: Abs, outcome: boolean): World {
    const s = this.s;
    const tested = c.asks.tested!;
    const isText = tested.v.type.kind === TK.Str && c.asks.type!.kind === TK.Class;
    if (s.world === World.Anything || s.start < 0) return s.world;
    if (!tested.v.type.isBoxed() && !(this.subject.isProfiled() && (isText || tested.v.type.kind === TK.Class))) return s.world;
    if (this.subject.isProfiled()) {
      const kinds = isText ? this.inDetail(tested) & this.subject.forms() : this.kindsOf(tested);
      return kinds !== 0 && this.expected(kinds, c.asks.type!) === (outcome ? Answer.No : Answer.Yes) ? World.Anything : s.world;
    }
    if (outcome || s.isCalm) return s.world;
    if (c.isHint) return World.Numbers;
    const isObject = c.asks.type!.kind === TK.Class && c.asks.type!.cls!.base === null && tested.register >= 0;
    return isObject && this.subject.wantsObject(s.start) ? World.Anything : s.world;
  }

  private conditional(ins: Ins): Block | null {
    const c = this.get(ins.a!);
    if (c.isConst()) this.tracer?.decides(c.v);
    if (c.isConst()) return c.v.type === this.ts.yes ? ins.to : ins.other;
    const yes = this.block(ins.to!.cold);
    const no = this.block(ins.other!.cold);
    this.branch(c.v, yes, no);
    const s = this.s;
    s.hasBranched = true;
    const tested = c.asks.tested;
    const otherWorld = tested === null ? s.world : this.worldAfter(c, false);
    for (const outcome of [false, true]) {
      this.s = outcome ? s : s.copy();
      this.cur = outcome !== c.negated ? yes : no;
      const world = tested === null ? s.world : this.worldAfter(c, outcome);
      const isOtherForm = world > s.world && tested!.v.type.kind === TK.Str && this.root().isLenient;
      if (isOtherForm) this.s.stays = this.s.isUnseen = this.cur.cold = true;
      else if (!this.leave(world)) continue;
      if (c.asks.clears !== 0 && !outcome && !this.discovers && s.start >= 0 && !this.leave(World.Anything)) continue;
      if (tested?.v.type.kind === TK.Str && c.asks.type!.kind === TK.Class) {
        if (outcome) this.learnForm(tested, c.asks.type!);
      } else if (tested !== null && outcome && this.isPlain(c.asks.type!)) {
        const lasts = otherWorld > s.world || (!s.isCalm && (c.isHint || c.asks.type!.kind !== TK.Int));
        const known = this.narrowed(tested, c.asks.type!);
        this.learn(tested, known, lasts);
        if (c.asks.type!.kind === TK.Class && this.isDeferred(tested)) this.s.memory.note(new Loaded(tested.origin, null, FORM, known, true));
      }
      if (tested !== null && !outcome) this.ruleOut(c);
      if (c.asks.type?.kind === TK.Empty && !outcome && tested!.v.type.has(TK.Any) && !this.discovers) this.learn(tested!, this.narrowed(tested!, this.ts.any), true);
      const other = tested !== null && !outcome && this.isNullable(tested.v.type) ? this.ts.filter(tested.v.type, m => this.decide(m, c.asks.type!) !== Answer.Yes) : null;
      if (other !== null && this.isPlain(other) && other.kind !== TK.Never) this.learn(tested!, this.narrowed(tested!, other), true);
      const range = c.asks.bounded?.v.type;
      if (range !== undefined) this.learn(c.asks.bounded!, this.narrowed(c.asks.bounded!, outcome ? this.ts.range(range.lo, c.asks.limit - 1) : this.ts.range(c.asks.limit, range.hi)), false);
      if (c.asks.vague !== null && outcome) this.learn(c.asks.vague, this.turnsOut(c.asks.vague, c.asks.known!.inRegister(-1)), true);
      if (c.asks.marked !== null) this.learnMark(c, outcome);
      if (c.asks.within !== null && outcome) this.isBetween(c.asks.within, 0, c.asks.high);
      if (outcome) this.s.memory.clear |= c.asks.clears;
      if (outcome && c.asks.isTrial) this.s.retreat = c.negated ? yes : no;
      this.s.staysApart ||= outcome && c.asks.isTrial;
      const into = this.cur;
      const to = outcome !== c.negated ? ins.to! : ins.other!;
      if (this.enters(to)) this.work.push(new Work(to, 0, this.s, this.cur === into ? into : this.cur));
    }
    return null;
  }

  private ruleOut(c: Abs): void {
    const s = this.s;
    const wider = c.asks.wider;
    if (s.tried !== c.asks.tested!.origin) s.ruledOut = 0;
    s.tried = c.asks.tested!.origin;
    s.ruledOut |= this.kindsIn(-1, wider ?? c.asks.type!);
    if (wider === null) return;
    const test = this.emit(Op.Is, this.ts.bool, c.asks.tested!.v, null);
    test.ty = wider;
    const isNot = this.emit(Op.Un, this.ts.bool, test.dst, null);
    isNot.sub = B.Not;
    this.provided(isNot.dst!, () => void this.leave(World.Anything));
  }

  private choice(ins: Ins): Block | null {
    const a = this.get(ins.a!);
    if (a.isConst()) this.tracer?.decides(a.v);
    const known = a.isConst() ? ins.cases.indexOf(a.v.num) : -1;
    if (a.isConst()) return known >= 0 ? ins.targets[known] : ins.other;
    const c = this.emit(Op.Switch, null, a.v, null);
    c.cases = ins.cases.slice();
    const s = this.s;
    s.hasBranched = true;
    for (const to of [...ins.targets, ins.other!]) {
      this.s = s.copy();
      this.cur = this.block(to.cold);
      c.addTarget(this.cur);
      if (this.enters(to)) this.work.push(new Work(to, 0, this.s, this.cur));
    }
    c.other = c.dropTarget();
    return null;
  }

  /** The block that comes next, if there is just one. */
  private rest(b: Block, from: int): Block | null {
    for (let i = from; i < b.ins.length; i++) {
      const ins = b.ins[i];
      this.origin = ins;
      switch (ins.op) {
        case Op.Nop:
          break;
        case Op.Addr:
        case Op.Borrow:
          if (ins.dst!.isUsed) this.borrow(ins);
          break;
        case Op.Zero:
          if (this.canWaitForList(ins.dst!)) this.s.set(ins.dst!, this.emptyList(ins.dst!));
          else if (ins.dst!.type.kind !== TK.Struct || this.needsStorage(ins.dst!)) this.copy(ins);
          else this.set(ins.dst!, this.structure(ins.dst!, null));
          break;
        case Op.Call:
        case Op.CallSlot:
        case Op.CallValue:
          if (!this.call(ins, b, i)) return null;
          break;
        case Op.Ret:
          this.leaveWith(ins);
          break;
        case Op.Mov:
          if (ins.dst!.original !== null) break;
          if (!this.needsStorage(ins.dst!)) this.set(ins.dst!, this.snapshot(ins.a!));
          else if (this.get(ins.a!).isEmptyList && this.canWaitForList(ins.dst!)) this.s.set(ins.dst!, this.emptyList(ins.dst!));
          else this.copy(ins);
          break;
        case Op.MoveIn:
          if (this.startList(ins)) break;
          this.copy(ins);
          this.s.acts();
          break;
        case Op.Conv:
          if (this.ts.isCopy(ins.dst!.type) && this.get(ins.a!).parts === null) this.traced(ins);
          else this.copy(ins);
          break;
        case Op.Load:
          this.load(ins);
          break;
        case Op.Len:
          this.measure(ins);
          break;
        case Op.Is:
        case Op.Bin:
        case Op.Un:
          this.traced(ins);
          break;
        case Op.Prim:
          if (!this.primitive(ins, b, i)) return null;
          break;
        case Op.Store: {
          const place = ins.place!;
          const base = this.get(place.base);
          if (this.t.notesPosition(ins)) break;
          const part = this.partAt(place, base);
          if (part >= 0) {
            const m = this.s.memory;
            const object = base.listOf ?? base.lore.tailOf ?? base.v;
            const value = this.get(ins.a!);
            this.change(m.unmadeAs(object)!.with(part, value.inRegister(-1)));
            m.forget(l => l.origin === object && l.field === place.projs[0].field);
            if (place.projs[0].field === this.t.path[0]) m.remark(object, m.markOf(value.origin), true);
            this.s.acts(!base.isFresh);
          } else if (base.parts !== null) {
            const changed = this.structure(place.base, base);
            changed.parts!.set(place.projs[0].field!, this.get(ins.a!));
            this.set(place.base, changed);
          } else if (base.role !== Role.Registers) {
            this.beforeStoring(ins, base, b, i);
            this.copy(ins);
            this.stored(ins, base);
            this.s.acts(isOutside(place) && !base.isFresh);
          } else {
            const register = this.get(place.projs[0].index!).v;
            this.noteWrite(register);
            if (!this.write(0 + (register.num as int), this.orReceiver(this.get(ins.a!)), b, i)) return null;
          }
          break;
        }
        case Op.New:
          this.allocation(ins);
          break;
        case Op.Jmp:
          return ins.to;
        case Op.Br:
          return this.conditional(ins);
        case Op.Switch:
          return this.choice(ins);
        default:
          this.copy(ins);
          this.s.acts();
      }
    }
    return null;
  }

  private canWaitForList(v: Var): boolean {
    return v.type.kind === TK.Array && v.type.room === 0 && v.defs === 1 && !v.zeroed && !v.isPinned && !this.discovers && this.s.start >= 0;
  }

  private emptyList(v: Var): Abs {
    const a = new Abs(v);
    a.isEmptyList = true;
    return a;
  }

  private noteWrite(register: Var): void {
    const tracer = this.tracer;
    if (tracer === null) return;
    const name = tracer.name(register, 0);
    tracer.writes(name, 0 + (register.num as int));
    this.s.writtenAs.push(name);
  }

  private traced(ins: Ins): void {
    const x = this.tracer === null ? null : this.get(ins.a!).v;
    const y = this.tracer === null || ins.b === null ? null : this.get(ins.b).v;
    if (ins.op === Op.Conv) this.conversion(ins);
    else if (ins.op === Op.Is) this.test(ins);
    else if (ins.op === Op.Bin) this.binary(ins);
    else this.unary(ins);
    if (x !== null) this.tracer!.computed(ins, this.get(ins.dst!).v, x, y);
  }

  private structure(v: Var, from: Abs | null): Abs {
    const a = new Abs(v);
    const parts = new Map<Field, Abs>();
    if (from !== null) for (const [f, part] of from.parts!) parts.set(f, part);
    a.parts = parts;
    return a;
  }

  // ── calls ──

  private retreats(): boolean {
    if (this.s.retreat !== null) this.jump(this.s.retreat);
    return this.s.retreat !== null;
  }

  /** What it returns is the result of all that has been opened. */
  private comesLast(call: Ins, from: Block, index: int, within: Opened): boolean {
    if (call.dst === null || from.cold) return false;
    let b = from;
    for (let left = 4, first = index + 1; left > 0; left--, first = 0) {
      if (b.ins.slice(first, -1).some(ins => ins.op !== Op.Mov && ins.op !== Op.Conv && ins.op !== Op.Nop)) return false;
      if (b.last().op === Op.Ret) return within.around === null || this.comesLast(within.call, within.block, within.index, within.around);
      if (b.last().op !== Op.Jmp) return false;
      b = b.last().to!;
    }
    return false;
  }

  private plainCall(ins: Ins, target: Fn | null): Ins {
    const isUntouched = this.s.memory.isUntouched;
    const c = this.copy(ins);
    if (target?.directives.includes("use repeatable") === true) this.s.memory.isUntouched = isUntouched;
    if (ins.dst?.type.kind === TK.F64) this.get(ins.dst!).isInexact = ins.args.some(v => this.isFraction(this.get(v))) && ins.fn?.name !== "$remainder";
    this.s.acts((target ?? ins.fn)?.directives.includes("use repeatable") !== true);
    if (target === null) return c;
    c.op = Op.Call;
    c.fn = target;
    c.slot = null;
    c.ty = null;
    return c;
  }

  private isWalked(text: Abs): boolean {
    const seen = this.s.registers.reduce<int>((all, a, r) => (a?.origin === text.origin ? all | this.subject.seen(this.s.start, r) : all), 0);
    const m = this.s.memory, forms = seen & this.subject.forms();
    if (m.find(text.origin, null, BASE) !== null && m.find(text.origin, null, START) !== null) return true;
    if (this.discovers || this.s.world === World.Anything || forms === 0 || this.expected(forms, this.p.classNamed("WideRope")!.type!) !== Answer.No) return false;
    let e: Evaluator = this, s = this.s;
    while (e.flow.step(s.start).peeled === null && e.site?.before != null) [s, e] = [e.site!.before!, e.site!.caller];
    const loop = e.flow.step(s.start).peeled, flow = e.flow;
    if (loop === null || !s.isFirstRound || text.origin.isSetAgain || !s.registers.some((a, r) => a?.origin === text.origin && !flow.writtenIn(loop.pc).has(r))) return false;
    m.loaded = m.loaded.filter(l => !l.isAt(text.origin, null, BASE, null) && !l.isAt(text.origin, null, START, null));
    return true;
  }

  /** Only a string of that length that is no atom can be the same text. */
  private comparesWithLiteral(ins: Ins): boolean {
    const at = this.get(ins.args[0]).isConst() ? 1 : 0, x = this.get(ins.args[at]), y = this.get(ins.args[1 - at]);
    if (!y.isConst() || y.v.type.kind !== TK.Str || !x.v.type.isBoxed()) return false;
    const loads = this.named("$sameText").blocks.flatMap(each => each.ins.filter(one => one.op === Op.Load));
    const result = this.temp(this.ts.bool), after = this.block(this.cur.cold);
    const onlyIf = (c: Var): void => {
      const yes = this.block(this.cur.cold);
      this.branch(c, yes, after);
      this.cur = yes;
    };
    this.mov(result, this.boolean(false).v);
    const test = this.emit(Op.Is, this.ts.bool, x.v, null);
    test.ty = this.ts.str;
    onlyIf(test.dst!);
    const text = this.emit(Op.Conv, this.ts.str, x.v, null).dst!;
    const read = (name: string): Var => {
      const load = loads.find(one => one.place!.projs[0].field!.name === name)!;
      this.sample(load, []);
      this.cur.last().place = new Place(text, true, load.place!.projs.slice(), load.place!.type);
      this.cur.last().isStable = name === "length";
      return this.cur.last().dst!;
    };
    onlyIf(this.integers(B.Lt, read("hash"), this.number(0x80000000).v, this.ts.bool, false).v);
    onlyIf(this.integers(B.Eq, read("length"), this.number(y.v.str.length).v, this.ts.bool, false).v);
    const letters = y.v.str, like = loads.find(one => one.place!.projs[0].kind === PK.Index)!, tail = like.place!.base.def!;
    if (letters !== "" && this.ts.strLit(letters).isNarrow) {
      const [narrow, compares] = [this.block(this.cur.cold), this.block(this.cur.cold)], unit = like.place!.projs[0];
      const isNarrow = this.emit(Op.Is, this.ts.bool, text, null);
      isNarrow.ty = tail.args[0].type;
      this.branch(isNarrow.dst!, narrow, compares);
      this.cur = narrow;
      const units = this.sample(tail, [this.emit(Op.Conv, isNarrow.ty, text, null).dst!])!, last = this.sample(like, [])!;
      this.cur.last().place = new Place(units, true, [new Proj(PK.Index, null, this.number(letters.length - 1).v, unit.from, unit.type)], like.place!.type);
      this.branch(this.integers(B.Eq, last, this.number(letters.charCodeAt(letters.length - 1)).v, this.ts.bool, false).v, compares, after);
      this.cur = compares;
    }
    this.mov(result, this.callOf(this.named("sameChars"), [new Abs(text), y], this.ts.bool));
    this.jump(after);
    this.cur = after;
    this.set(ins.dst!, new Abs(result));
    return true;
  }

  /** Goes on where `c` holds. What else there is to do is left for later. */
  private provided(c: Var, otherwise: () => void): void {
    const yes = this.block(false);
    const no = this.block(true);
    this.branch(c, yes, no);
    const s = this.s;
    this.s = s.copy();
    this.cur = no;
    otherwise();
    this.s = s;
    this.cur = yes;
  }

  /** In place of the test at the start, whether the stack is low. */
  giveWayIfAsked(s: State): void {
    const [asked, otherwise] = [this.block(true), this.block(false)];
    this.branch(this.sample(this.t.asks, this.t.asks.args)!, asked, otherwise);
    this.cur = asked;
    this.s = s.copy();
    this.handOver(this.s, 0);
    this.s = s;
    this.cur = otherwise;
  }

  /** Those who call it by way of its slot have not. */
  askForNeeds(s: State): void {
    this.s = s;
    this.requireKept(this.subject.field("needsAreMet"), () => this.handOver(this.s, 0));
  }

  private open(fn: Fn, call: Ins, b: Block, index: int): boolean {
    const args = call.args.map(a => (a === this.t.fn.params[1] && fn.isCtor ? this.ownClosure() : this.get(a)));
    if (args.length !== fn.params.length) throw new Error(fn.name + " takes other arguments");
    this.s.opened = new Opened(++this.opens, this.t.outlineOf(fn), call, b, index, this.s.env, this.s.opened, this.s.memory.copy(), this.s.native);
    if (call.op === Op.CallValue && this.subject.placeOfNative(fn.origin()) > 0) this.s.native = fn.origin();
    for (const p of fn.params) this.s.set(p, args[p.index]);
    this.work.push(new Work(fn.blocks[0], 0, this.s, this.cur));
    return false;
  }

  private opens = 0;

  private ownClosure(): Abs {
    const own = this.get(this.t.fn.params[1]).inRegister(-1);
    own.tell().callee = this.subject;
    return own;
  }

  /** The instruction has not been seen to run, and there is a way out. */
  private isNew(): boolean {
    return this.form !== Form.General && !this.discovers && this.s.start >= 0 && this.subject.isProfiled() && !this.subject.wasExecuted(this.s.start);
  }

  private isCool(): boolean {
    if (this.form === Form.General) return this.isCoolInGeneral();
    return this.isNew() || (this.s.world === World.Anything && this.s.start >= 0 && !this.discovers && this.root().isLenient);
  }

  private isCoolInGeneral(): boolean {
    if (this.form !== Form.General || this.discovers || this.s.start < 0) return false;
    return !this.subject.isBrisk(this.s.start, this.flow.step(this.s.start).isInLoop);
  }

  /** `shrinks`: it is given something that leaves little of it, and of what follows. */
  private canOpen(fn: Fn, shrinks: boolean = false): boolean {
    const isBrisk = this.form === Form.General && this.s.start >= 0 && (this.s.opened === null ? this.s.retreat !== null : !fn.noinline && !this.cur.cold);
    if (this.discovers || (this.s.world === World.Anything && !isBrisk) || (this.s.isUnseen && fn.noinline) || !(fn.inline || fn.directives.includes("use open")) || fn.cpu !== 0) return false;
    for (let o = this.s.opened; o !== null; o = o.around) if (o.outline.fn === fn) return false;
    if (isBrisk || !fn.directives.includes("use hot")) return true;
    if (shrinks) return (this.site !== null || this.subject.isHot(this.s.start, 1)) && this.fn.vars.length - this.root().wasted <= MANY_VARIABLES * 2;
    return this.isHot(Infinity) && this.affords(0);
  }

  private leaveWith(ins: Ins): void {
    const s = this.s;
    const opened = s.opened;
    if (opened !== null) {
      const value = ins.a === null ? null : this.get(ins.a);
      s.opened = opened.around;
      s.native = opened.native;
      if (value !== null && opened.call.dst !== null) this.set(opened.call.dst, value);
      this.work.push(new Work(opened.block, opened.index + 1, s, this.cur));
    } else if (this.site !== null) {
      this.lower();
      this.site.returns.push(new Return(this.cur, this.get(ins.a!).inRegister(-1), s.world, s.memory, s.isAstray));
    } else {
      this.lower();
      this.copy(ins);
    }
  }

  /** Of an abstract class, if its method can be put in place */
  private onlyClass(t: Type, ins: Ins): Type | null {
    const c = t.kind === TK.Class && t.cls!.isAbstract && t.cls!.subs.length === 1 ? t.cls!.subs[0] : null;
    return c !== null && c.subs.length === 0 && ins.slot!.impls.has(c) && this.canOpen(ins.slot!.impls.get(c)!) ? c.type : null;
  }

  private method(ins: Ins, b: Block, index: int): boolean {
    let self = this.get(ins.args[0]);
    const made = this.s.memory.unmadeAs(self.v) !== null || this.s.memory.madeFor(self.v) !== null ? self.v.type : null;
    const only = this.onlyClass(self.v.type, ins);
    const kind = made === null && this.s.world !== World.Anything && this.s.start >= 0 ? (only ?? this.classOfKinds(this.kindsOf(self))) : null;
    const isGuessed = kind !== null && (kind === only || this.decide(kind, self.v.type) === Answer.Yes) && ins.slot!.impls.has(kind.cls!);
    if (kind !== null && isGuessed && (kind !== self.v.type || kind.cls!.subs.length > 0)) {
      const test = this.emit(Op.Is, this.ts.bool, self.v, null);
      test.ty = kind;
      test.name = kind.cls!.subs.length > 0 ? "exact" : "";
      test.sub = 1;
      this.provided(test.dst!, () => {
        if (this.leave(World.Anything)) this.work.push(new Work(b, index, this.s, this.cur));
      });
      const known = this.narrowed(self, kind);
      this.learn(self, known, true);
      self = known;
    }
    if (kind === null && made === null) this.byClass(ins, self, b, index);
    const c = self.v.type.kind === TK.Class ? self.v.type.cls! : null;
    const target = c !== null && (c.subs.length === 0 || isGuessed || made !== null) ? (ins.slot!.impls.get(c) ?? null) : null;
    if (target !== null && this.canOpen(target)) return this.open(target, ins, b, index);
    this.plainCall(ins, target);
    return true;
  }

  /** Where it has been one of a few. */
  private byClass(ins: Ins, self: Abs, b: Block, index: int): void {
    if (this.s.world === World.Anything || this.s.start < 0 || this.discovers || this.cur.cold || self.v.type.cls?.subs.length === 0 || !this.isHot(SMALL)) return;
    const kinds = this.kindsIn(this.kindsOf(self), self.v.type);
    const all = upTo(31).filter(i => (kinds & (1 << i)) !== 0).map(i => this.classOfKinds(1 << i));
    const opens = (t: Type | null): boolean => t !== null && t.cls!.subs.length === 0 && ins.slot!.impls.has(t.cls!) && this.canOpen(ins.slot!.impls.get(t.cls!)!);
    if (all.length < 2 || all.length > 3 || !all.every(opens)) return;
    for (const t of all) {
      const test = this.emit(Op.Is, this.ts.bool, self.v, null);
      test.ty = t;
      this.guess(test.dst!, () => {
        this.learn(self, this.narrowed(self, t!), true);
        this.work.push(new Work(b, index, this.s, this.cur));
      });
      this.cur.cold = t === all.at(-1);
    }
  }

  private builtin(ins: Ins, b: Block, index: int): void {
    const seen = this.subject.natives(this.s.start);
    const isCold = this.cur.cold;
    let left = seen?.length ?? Infinity;
    for (const cell of (seen ?? [this.subject.builtin(this.s.start)]).flatMap(name => this.closuresNamed(name))) {
      if (!this.canOpen(cell.code!) || cell.fnType !== ins.ty) continue;
      left--;
      const value = this.get(ins.args[0]).v;
      const test = this.emit(Op.Is, this.ts.bool, value, null);
      test.ty = cell.type;
      test.name = "exact";
      this.guess(test.dst!, () => {
        this.s.set(ins.args[0], new Abs(this.emit(Op.Conv, cell.type, value, null).dst!));
        this.open(cell.code!, ins, b, index);
      });
    }
    if (left > 0 && this.subject.isProfiled()) this.cur.cold = isCold;
  }

  /** Does `then` where `c` holds, and goes on where it does not. */
  private guess(c: Var, then: () => void): void {
    const right = this.block(false);
    const wrong = this.block(true);
    this.branch(c, right, wrong);
    const s = this.s;
    this.s = s.copy();
    this.cur = right;
    then();
    this.s = s;
    this.cur = wrong;
  }

  markedType(value: Abs, memory: Memory): Type {
    const mark = value.v.type.kind === TK.Class || this.isNullable(value.v.type) ? memory.markOf(value.origin) : null;
    return mark === null ? value.v.type : withMark(value.v.type, mark.low, mark.high);
  }

  canAsk(given: Type, wanted: Type): boolean {
    if (this.isNullable(wanted) && given.kind !== TK.Any) return !given.isNullish() && this.canAsk(this.isNullable(given) ? this.markedCell(given) : given, this.markedCell(wanted));
    if (this.isNullable(given)) return this.canAsk(this.markedCell(given), wanted) || this.fits(this.markedCell(given), wanted);
    if (given.cls?.isStage === true && given.cls.extendsClass(wanted.cls ?? given.cls) && wanted.kind === TK.Class) return given.lo === 0 || (given.lo <= wanted.hi && wanted.lo <= given.hi);
    if (given.kind !== TK.Class || wanted.kind !== TK.Class) return given.kind === TK.Any && !this.isWord(wanted);
    return wanted.cls!.extendsClass(given.cls!) && (given.lo === 0 || wanted.lo === 0 || (given.lo <= wanted.hi && wanted.lo <= given.hi));
  }

  private canDemand(given: Abs[], types: Type[]): boolean {
    const typeOf = (i: int): Type => (types[i].kind === TK.Int && given[i].v.type.kind === TK.F64 ? this.ts.any : this.markedType(given[i], this.s.memory));
    return types.every((t, i) => this.fits(typeOf(i), t) || this.canAsk(typeOf(i), t));
  }

  /** The values as what `types` says, where they are that. */
  private demand(given: Abs[], types: Type[], otherwise: () => void): Var[] {
    const values = given.map((a, i) => (i < types.length && types[i].kind === TK.Int && a.v.type.kind === TK.F64 ? new Abs(this.as(a, this.ts.any)) : a));
    const typeOf = (i: int): Type => this.markedType(values[i], this.s.memory);
    return types.map((t, i) => {
      if (this.fits(typeOf(i), t)) return this.as(values[i], this.withoutMark(t));
      if (t !== this.withoutMark(t)) return this.real(this.stageRequired(values[i], t, c => this.provided(c, otherwise)).v);
      const test = this.emit(Op.Is, this.ts.bool, values[i].v, null);
      test.ty = t;
      this.provided(test.dst!, otherwise);
      const known = this.narrowed(values[i], t);
      this.learn(values[i], known, true);
      return known.v;
    });
  }

  /** Null if it cannot be called with them. */
  private suits(callee: Subject, count: number): boolean {
    return callee.field("needsArguments") === 0 || count + 1 === callee.signature.length;
  }

  private valuesFor(callee: Subject, params: Abs[], given: Abs[]): Abs[] | null {
    if (callee.direct === null || !this.suits(callee, given.length)) return null;
    const values = [this.t.isPassed(callee, this.t.self) ? params[this.t.self.index] : this.only(this.ts.undef), ...given];
    while (values.length < callee.signature.length) values.push(this.only(this.ts.undef));
    return this.canDemand(values, callee.signature) ? values : null;
  }

  private requireKept(promises: number, otherwise: () => void): void {
    const isOnly = promises === 0 ? this.boolean(true) : this.isClear(promises | 0);
    if (isOnly.isConst()) return;
    this.provided(isOnly.v, otherwise);
    this.s.memory.clear = isOnly.asks.clears;
  }

  private callDirectly(callee: Subject, params: Abs[], given: Abs[], position: number, otherwise: () => void): Ins | null {
    const values = this.valuesFor(callee, params, given);
    if (values === null) return null;
    this.requireKept(callee.field("onlyIf"), otherwise);
    const passed = this.demand(values, callee.signature, otherwise);
    const args: Var[] = [];
    for (const v of this.t.fn.params) if (this.t.isPassed(callee, v)) args.push(v === this.t.self ? passed[0] : this.as(params[v.index], v.type));
    if (position >= 0) this.notePosition(position);
    const deeper = this.integers(B.Add, this.depth().v, this.number(1).v, this.ts.i32, false);
    args.push(this.integers(B.And, deeper.v, this.number(65535).v, this.depth().v.type, false).v);
    this.s.memory.isInnermost = this.s.memory.isUntouched = false;
    this.root().runsScript = true;
    const c = this.emit(Op.Call, this.t.fn.ret, null, null);
    c.fn = callee.direct;
    c.args = args.concat(passed.slice(1));
    c.throws = true;
    this.forgetAll();
    return c;
  }

  /** All that a wrapper does. */
  passOn(s: State): void {
    this.s = s;
    const given = this.subject.field("needsArguments") !== 0 ? this.given.slice() : upTo(this.subject.signature.length - 1).map(r => this.read(r));
    const c = this.callDirectly(this.subject, this.t.fn.params.map(v => this.get(v)), given, -1, () => this.handOver(this.s, 0));
    this.noteDepth();
    this.emit(Op.Ret, null, c!.dst, null);
  }

  /** It has turned out not to return early, and has done nothing yet. */
  callAfterAll(s: State, pc: int): void {
    this.s = s;
    const site = this.site!;
    const given = site.given.map((a, r) => (r < this.subject.field("parameters") && !this.flow.isEverWritten(r) ? (s.registers[r]?.inRegister(-1) ?? a) : a));
    const c = this.callDirectly(this.subject, site.params, given, site.position, () => this.handOver(this.s, pc));
    if (c === null) return this.handOver(s, pc);
    c.handler = site.isProtected ? site.thrown : null;
    site.returns.push(new Return(this.cur, new Abs(c.dst!), s.world, s.memory));
  }

  /** By starting over. */
  abstract canSave(): boolean;
  abstract headOf(callee: Subject): Head | null;

  private guest(ins: Ins, callee: Subject, b: Block, index: int): void {
    const s = this.s;
    const parts = this.get(ins.args[3]).parts;
    const from = parts?.get(ins.args[3].type.cls!.fields[0])?.offset ?? -1;
    const length = parts?.get(ins.args[3].type.cls!.fields[1]);
    const count = length?.isConst() === true ? length.v.num : -1;
    const isKnown = count === 0 || (count > 0 && from >= s.owedFrom && from + count <= s.owedFrom + s.owedCount);
    const plainly = (): void => {
      this.s.world = callee.direct === null || !isKnown || this.s.stays || !this.suits(callee, count) ? this.s.world : World.Anything;
      this.plainCall(ins, callee.fn);
      this.work.push(new Work(b, index + 1, this.s, this.cur));
    };
    if (!isKnown) return plainly();
    const given: Abs[] = [];
    for (let i = 0; i < count; i++) given.push(this.read(from + i));
    this.visit(ins, callee, false, ins.args.map(a => this.get(a)), given, b, index, plainly);
  }

  /** `call1(f, self, a)` and the like. */
  private callWithValues(ins: Ins, callee: Subject, b: Block, index: int): void {
    const [f, self, ...given] = ins.args.map(a => this.get(a));
    const like = this.t.fn.params;
    const args = this.structure(like[3], null);
    for (const field of like[3].type.cls!.fields) args.parts!.set(field, this.number(0));
    const params = [this.only(this.ts.undef), f, self, args, this.only(this.ts.undef), this.only(this.ts.nul)];
    this.visit(ins, callee, false, params, given, b, index, () => {
      this.plainCall(ins, null);
      this.work.push(new Work(b, index + 1, this.s, this.cur));
    });
  }

  private visit(ins: Ins, callee: Subject, resumes: boolean, all: Abs[], given: Abs[], b: Block, index: int, plainly: () => void): void {
    const s = this.s;
    const site = this.site;
    const depth = site === null ? 1 : site.depth + 1;
    const isFork = this.subject.callees(s.start).length > 1;
    const isTiny = callee.weight() <= TINY && this.subject.isProfiled() && this.fn.vars.length - this.root().wasted <= MANY_VARIABLES * 2 && this.forksSince(callee, isFork) < MANY_FORKS;
    const isFrugal = this.root().isFrugal || s.isAstray;
    const shrinks = callee.weight() <= SMALL && !this.isWithin(callee) && this.fn.vars.length - this.root().wasted <= MANY_VARIABLES * 2 && given.some(a => this.isKnownThing(a));
    const isNear = !isFrugal && depth <= (isTiny ? 8 : callee.weight() <= SMALL && this.subject.isProfiled() ? DEEP : 4);
    const isInLoop = isNear && this.flow.step(s.start).isInLoop, share = site?.share ?? 1;
    const isWhole = isNear && !this.isBetterApart(callee) && (shrinks ? this.subject.inlines(s.start, callee, isInLoop, share) : this.isWorthIt(this.subject, s.start, callee, isInLoop, share)) && (isTiny || shrinks || this.spend(callee));
    const isWarm = !isWhole && !isFrugal && !resumes && HEADS && this.subject.isProfiled() && this.isHot(0) && this.valuesFor(callee, all, given) !== null;
    const head = isWarm ? this.headOf(callee) : null;
    const restart = (): void => (this.leave(World.Anything) ? plainly() : undefined);
    if (!isWhole && head === null) {
      if (TELLS) console.error("not inlined", this.fn.name, callee.fn?.name, "weight", callee.weight(), "depth", depth, "share", site?.share ?? 1, "thrift", this.root().thrift, "budget", this.root().budget - this.root().lent, "variables", this.fn.vars.length);
      const anyway = (): void => {
        this.s.stays = true;
        plainly();
      };
      const c = resumes ? null : this.callDirectly(callee, all, given, this.position(), this.root().isLenient ? anyway : restart);
      if (c === null) return plainly();
      s.isOwed = false;
      s.acts();
      const after = this.cur;
      c.handler = this.isProtected() ? this.handlerOf(ins) : null;
      this.cur = after;
      if (this.form === Form.General) this.storeDepth();
      this.set(ins.dst!, new Abs(c.dst!));
      return void this.work.push(new Work(b, index + 1, s, after));
    }
    const isReady = all[1].lore.number === 0, isAwaited = !isReady && site?.isAwaited !== false;
    const areMet = isReady || isAwaited ? this.boolean(true) : this.areKept(callee.field("needsAreMet") | 0);
    if (!areMet.isConst()) this.provided(areMet.v, restart);
    this.requireKept(callee.field(isReady ? "opensIf" : isAwaited ? "opensOnceReady" : "onlyIf"), restart);
    for (let i = 0; i < given.length; i++) given[i] = given[i].inRegister(-1);
    const canStartOver = !s.hasActed && s.start >= 0;
    s.isOwed = false;
    s.acts();
    this.pinForHandlers(ins, [...given, ...all]);
    const before = this.cur;
    const atCall = s.copy();
    s.memory.isUntouched = canStartOver;
    const blocks = this.fn.blocks.length, thrown = this.handlerOf(ins)!, passed = s.memory.reachedFrom([...given, ...all]);
    if (thrown.id >= blocks) this.root().trail.beginWith(thrown, s.memory.unmade.filter(u => !passed.has(u.v)));
    const params = all.map(a => (a.parts === null ? a.inRegister(-1) : a));
    const inner = new Site(this, params, given.slice(), thrown, s.memory, this.depth(), this.position(), depth);
    inner.isFork = isFork;
    inner.share = this.subject.shareOf(s.start, callee, site?.share ?? 1);
    inner.isAwaited = isAwaited;
    inner.head = head;
    inner.before = atCall;
    inner.isProtected = this.isProtected();
    inner.isFirstRound = s.isFirstRound || s.otherCase > 0 || site?.isFirstRound === true;
    inner.isInLoop = this.flow.step(s.start).isInLoop || site?.isInLoop === true;
    inner.isCalm = this.isInCalmLoop(s.start);
    const entry = this.inline(callee, inner, resumes ? Form.Resumed : Form.Whole);
    this.cur = before;
    this.jump(entry);
    for (const r of inner.returns) {
      const after = s.copy();
      if (r.world > after.world) after.world = r.world;
      after.isAstray ||= r.isAstray;
      after.set(ins.dst!, r.value);
      after.memory = r.memory.copy();
      if (r.world === World.Anything) after.memory.losses = atCall.memory.losses + atCall.memory.loaded.length;
      after.memory.isUntouched &&= atCall.memory.isUntouched;
      after.registers = after.registers.map((a, i) => (a === null ? a : this.asFoundOut(a, i, r.memory)));
      this.work.push(new Work(b, index + 1, after, r.from));
    }
  }

  /** It is called once, and has use for a budget of its own. */
  private isBetterApart(callee: Subject): boolean {
    if (this.flow.step(this.s.start).isInLoop || this.site?.isInLoop === true || !callee.callsInLoop()) return false;
    return this.foreseen([callee], 1, OWN_BUDGET) > OWN_BUDGET;
  }

  /** With what a function that ran in place has learnt. */
  private asFoundOut(a: Abs, register: int, memory: Memory): Abs {
    const better = memory.typedFor(a.origin);
    if (better === null || better.type === a.v.type || better.type.kind !== TK.Class || !this.fits(better.type, a.v.type)) return a;
    const known = new Abs(better).knowsAs(a);
    known.boxed = this.boxedOf(a);
    return known.inRegister(register);
  }

  budget = 0;
  isShort = false;
  /** The variables of what has been written in vain. */
  wasted = 0;
  thrift = 0;
  /** It is large enough without others. */
  isFrugal = false;
  /** It goes on after a call that was not expected, where that costs nothing. */
  isLenient = false;

  /** Up to this much thrift, all would have been decided in the same way. */
  alike = 0;

  /** The share of the calls that counts. Large functions are the first to do without. */
  private counted(share: number, size: number, thrift: int): number {
    return share / 4 ** (size > SMALL ? thrift : Math.max(thrift - 3, 0));
  }

  protected isWorthIt(caller: Subject, pc: int, callee: Subject, isInLoop: boolean, share: number): boolean {
    const root = this.root(), size = callee.weight();
    if (!caller.inlines(pc, callee, isInLoop, this.counted(share, size, root.thrift))) return false;
    while (root.alike > root.thrift && !caller.inlines(pc, callee, isInLoop, this.counted(share, size, root.alike))) root.alike--;
    return true;
  }

  private isHot(size: number): boolean {
    const root = this.root(), share = this.site?.share ?? 1;
    if (!this.subject.isHot(this.s.start, this.counted(share, size, root.thrift))) return false;
    while (root.alike > root.thrift && !this.subject.isHot(this.s.start, this.counted(share, size, root.alike))) root.alike--;
    return true;
  }

  /** What the first round of a loop has taken, which the other rounds pay for. */
  lent = 0;

  private isWithin(callee: Subject): boolean {
    return this.subject === callee || this.site?.caller.isWithin(callee) === true;
  }

  /** From the outermost copy of the function, or -1 if this is not within one. */
  private forksSince(callee: Subject, isFork: boolean): int {
    const above = this.site === null ? -1 : this.site.caller.forksSince(callee, this.site.isFork);
    return above < 0 && this.subject !== callee ? -1 : Math.max(above, 0) + (isFork ? 1 : 0);
  }

  private isKnownThing(a: Abs): boolean {
    return a.lore.thing !== null || this.s.memory.unmadeAs(a.v)?.parts.some(part => part !== null && part.lore.thing !== null) === true;
  }

  private affords(size: int): boolean {
    const root = this.root();
    const can = root.budget - root.lent >= size && this.fn.vars.length - root.wasted <= MANY_VARIABLES;
    root.isShort ||= !can;
    if (!can && root.canSave()) throw new Shortage();
    return can;
  }

  /** What it takes to run in place all that the last of `within` has been seen to call, if each call is written once. Up to `most`. */
  foreseen(within: Subject[], share: number, most: number, forks: int[] = within.map<int>(() => 0)): number {
    const caller = within[within.length - 1];
    let sum: number = 0;
    for (const pc of caller.callsAt()) {
      const callees = caller.callees(pc), forked = forks[forks.length - 1] + (callees.length > 1 ? 1 : 0);
      for (const callee of callees) {
        const size = callee.weight(), first = within.indexOf(callee);
        if (sum > most || within.length > (size <= TINY ? 8 : size <= SMALL ? DEEP : 4)) continue;
        if ((size <= SMALL && callee.onlyComputes(0)) || !this.isWorthIt(caller, pc, callee, false, share)) continue;
        if (first >= 0 && size > RECURSIVE && (size > TINY || forked - forks[first] >= MANY_FORKS)) continue;
        within.push(callee);
        forks.push(forked);
        sum += (size <= TINY ? 0 : size) + this.foreseen(within, caller.shareOf(pc, callee, share), most - sum, forks);
        within.pop();
        forks.pop();
      }
    }
    return sum;
  }

  private spend(callee: Subject): boolean {
    const root = this.root();
    const size = callee.weight();
    if (size > RECURSIVE && this.isWithin(callee)) return false;
    if (size <= SMALL && callee.onlyComputes(0)) return this.fn.vars.length - root.wasted <= MANY_VARIABLES * 2;
    if (!this.affords(size + (size > SMALL ? RESERVE : 0))) return false;
    if (this.s.isFirstRound || this.s.otherCase > 0 || this.site?.isFirstRound === true) root.lent += size;
    else root.budget -= size;
    return true;
  }

  /** False if what follows is left for later. */
  private call(ins: Ins, b: Block, index: int): boolean {
    if (ins.fn?.name === "handlerFor") {
      this.set(ins.dst!, this.number(this.s.handler));
      return true;
    }
    if (ins.fn?.name === "differentWords" && (ins.args.every(a => this.get(a).v.type.isSingleton() || this.get(a).v.type === this.ts.atom) || ins.args.some(a => this.isOnlyItself(this.get(a).v.type)))) {
      this.set(ins.dst!, this.boolean(false));
      return true;
    }
    if (ins.op === Op.CallSlot) return this.method(ins, b, index);
    if (ins.op === Op.Call && (this.putOff(ins) || this.tellsOfGrowth(ins) || this.tellsOfParts(ins))) return true;
    if (ins.fn?.name === "staysApart") {
      this.s.rejoins = true;
      this.set(ins.dst!, this.boolean(false));
      return true;
    }
    if (ins.fn?.name === "isWorthATry") {
      const same = new Abs(this.sameWord(this.get(ins.args[0]), this.get(ins.args[1]), this.ts.any).v);
      same.ask().isTrial = true;
      this.set(ins.dst!, same);
      return true;
    }
    if (ins.fn?.name === "picks" && !this.discovers) {
      this.set(ins.dst!, this.boolean(this.get(ins.args[1]).v.num !== 0 && !this.get(ins.args[0]).isConst()));
      return true;
    }
    if (ins.fn?.name === "isKnownNumber" || ins.fn?.name === "isKnownInt32") {
      const t = this.get(ins.args[0]).v.type;
      this.set(ins.dst!, this.boolean(ins.fn!.name === "isKnownNumber" ? t.isNumber() : t.kind === TK.Int && this.fitsI32(t)));
      return true;
    }
    if (ins.fn?.name === "isWalked") {
      this.set(ins.dst!, this.boolean(this.isWalked(this.get(ins.args[0]))));
      return true;
    }
    if ((ins.fn?.name === "baseOfWalk" || ins.fn?.name === "startOfWalk") && !this.discovers) {
      const text = this.get(ins.args[0]).origin, which = ins.fn!.name === "baseOfWalk" ? BASE : START, known = this.s.memory.find(text, null, which);
      if (known !== null) this.set(ins.dst!, known);
      else this.plainCall(ins, ins.fn);
      if (known === null) this.s.memory.note(new Loaded(text, null, which, this.get(ins.dst!), true));
      return true;
    }
    if (ins.fn?.name === "isKnownBoolean") {
      this.set(ins.dst!, this.boolean(this.get(ins.args[0]).v.type.kind === TK.Bool));
      return true;
    }
    if (ins.fn?.name === "hasBeenBoolean" || ins.fn?.name === "hasBeenText" || ins.fn?.name === "hasBeenObject") {
      const a = this.get(ins.args[0]), t = ins.fn.name === "hasBeenBoolean" ? this.ts.bool : ins.fn.name === "hasBeenText" ? this.ts.str : this.p.classNamed("JSObject")!.type!;
      const kinds = this.discovers || this.s.start < 0 || this.s.world === World.Anything ? 0 : this.kindsOf(a);
      this.set(ins.dst!, this.boolean(kinds === 0 || this.expected(kinds, t) !== Answer.No || this.decide(a.v.type, t) === Answer.Yes));
      return true;
    }
    if (ins.fn?.name === "isQuotient") {
      this.set(ins.dst!, this.boolean(this.get(ins.args[0]).quotientOf !== null && this.s.world !== World.Anything && (this.yieldsIntegers() || this.yieldsLarge())));
      return true;
    }
    if (ins.fn?.name === "longRemainder" && this.remainder(ins)) return true;
    if (ins.fn?.name === "divisorIn") {
      const by = this.get(ins.args[0]), n = by.isConst() && by.v.type.isNumber() ? by.v.num : 0;
      this.set(ins.dst!, this.number(Number.isInteger(n) && n > 0 && n < LONG ? n : 0));
      return true;
    }
    if (ins.fn?.name === "isKnownWhole" || ins.fn?.name === "yieldsLarge") {
      this.set(ins.dst!, this.boolean(ins.fn.name === "yieldsLarge" ? this.yieldsLarge() : !this.discovers && this.get(ins.args[0]).whole !== null));
      return true;
    }
    if (ins.fn?.name === "wholeRemainder") {
      this.wholeRemainder(ins);
      return true;
    }
    if (ins.fn?.name === "isConstant" || ins.fn?.name === "isDecided" || ins.fn?.name === "isLiteral") {
      this.set(ins.dst!, this.boolean(this.get(ins.args[0]).isConst()));
      return true;
    }
    if (ins.fn?.name === "longest" || ins.fn?.name === "lengthOfText") {
      const text = this.get(ins.args[0]);
      if (ins.fn.name !== "longest" && this.piecesOf(text).some(piece => piece.v.type.kind === TK.Int)) this.real(text.v);
      const length = this.lengthOfSum(this.piecesOf(text), ins.fn.blocks[0].ins.find(each => each.op === Op.Load)!);
      const isWide = ins.fn.name !== "longest" && !this.fitsI32(length.v.type);
      this.set(ins.dst!, isWide ? new Abs(this.emit(Op.Conv, ins.dst!.type, length.v, null).dst!) : length);
      if (isWide) this.cur.last().checked = true;
      return true;
    }
    if (ins.fn?.name === "$sameText" && ins.args.every(a => this.get(a).v.type.lit || this.get(a).v.type === this.ts.atom)) {
      this.set(ins.dst!, this.sameWord(this.get(ins.args[0]), this.get(ins.args[1]), this.ts.any));
      return true;
    }
    if (ins.fn?.name === "$compare" && ins.args.every(a => this.unitOf(this.get(a)) !== null)) {
      this.set(ins.dst!, this.integers(B.Sub, this.unitOf(this.get(ins.args[0]))!, this.unitOf(this.get(ins.args[1]))!, ins.dst!.type, false));
      return true;
    }
    if (ins.fn?.name === "keyOfString" && this.get(ins.args[0]).isConst() && (this.get(ins.args[0]).v.str + "a").charCodeAt(0) > 57) {
      this.set(ins.dst!, this.get(ins.args[0]));
      return true;
    }
    const known = ins.op === Op.Call && ins.fn!.directives.includes("use values") && !this.discovers && this.s.world !== World.Anything ? this.get(ins.args[0]).lore.callee : null;
    if (known !== null && known.field("isPlain") !== 0 && known.field("needsArguments") === 0) {
      this.callWithValues(ins, known, b, index);
      return false;
    }
    const isVague = ins.fn?.name === "differentWords" && ins.args.some(a => !this.isPlain(this.get(a).v.type));
    if (isVague && !this.discovers && this.comparesWithLiteral(ins)) return true;
    const shrinks = ins.args.some(a => this.isKnownThing(this.get(a)));
    if (ins.op === Op.Call && !isVague && this.canOpen(ins.fn!, shrinks)) return this.open(ins.fn!, ins, b, index);
    if (ins.fn?.module.isLib === true && ins.args.some(a => this.get(a).role === Role.Registers)) throw new Error(ins.fn.name + " would look for registers in memory");
    if (ins.throws && ins.fn?.directives.includes("use repeatable") !== true && this.s.opened !== null && !this.comesLast(ins, b, index, this.s.opened) && this.retreats()) return false;
    if (ins.op === Op.Call || this.discovers || this.s.start < 0 || (this.s.world === World.Anything && this.form !== Form.General)) {
      if (ins.op === Op.CallValue && !this.discovers && this.s.start >= 0 && this.get(ins.args[0]).field === "body") this.callNative(ins, null);
      else this.plainCall(ins, null);
      return true;
    }
    const value = this.get(ins.args[0]);
    const native = value.lore.native?.fnType === ins.ty ? value.lore.native!.code : null;
    if (native !== null) {
      let cell: Var | null = null;
      if (this.t.outlineOf(native).fn.params[0].isUsed) {
        const test = this.emit(Op.Is, this.ts.bool, value.v, null);
        test.ty = native.params[0].type;
        test.name = "exact";
        this.provided(test.dst!, () => this.trap("another function"));
        cell = this.emit(Op.Conv, native.params[0].type, value.v, null).dst;
      }
      if (cell !== null) this.s.set(ins.args[0], new Abs(cell));
      if (this.canOpen(native)) return this.open(native, ins, b, index);
      const c = this.callNative(ins, native);
      c.args[0] = cell ?? c.args[0];
      return true;
    }
    if (value.field === "body") this.builtin(ins, b, index);
    const code = this.s.isUnready ? null : value.owner;
    if (code?.lore.code != null && value.field === "resumed") {
      this.visit(ins, code.lore.code, true, ins.args.map(a => this.get(a)), [], b, index, () => {
        this.plainCall(ins, code.lore.code!.resumed);
        this.work.push(new Work(b, index + 1, this.s, this.cur));
      });
      return false;
    }
    if (code?.lore.code != null && (value.field !== "call" || code.lore.code.field("isPlain") !== 0)) {
      this.guest(ins, code.lore.code, b, index);
      return false;
    }
    if (this.cur.cold && this.subject.isProfiled() && !this.s.stays) this.s.world = World.Anything;
    if (value.field === "body") this.callNative(ins, null);
    else this.plainCall(ins, null);
    return true;
  }

  // ── from block to block ──

  /** Something has to be done about an exception that has been through another function. */
  private isProtected(): boolean {
    return this.s.opened !== null || this.subject.handlerFor(this.s.start) >= 0 || this.site?.isProtected === true;
  }

  /** What deals with an exception from `ins` is written before what `ins` does to objects is known. */
  private pinForHandlers(ins: Ins, given: (Abs | null)[]): void {
    const passed = this.s.memory.reachedFrom(given);
    const seen = new Set<Var>();
    const own = this.subject.handlerFor(this.s.start);
    const live = own < 0 ? null : this.flow.step(0 + (this.subject.element("handlers", own + 2) as int)).live;
    for (let r = 0; live !== null && r < live.length; r++) if (live[r] !== 0 && this.s.registers[r] !== null) seen.add(this.s.registers[r]!.v);
    for (const u of this.s.memory.unmade) if (own >= 0 && this.isOuter(u.v)) seen.add(u.v);
    const see = (a: Abs): void => {
      seen.add(a.listOf ?? a.lore.tailOf ?? a.v);
      if (a.parts !== null) for (const part of a.parts.values()) seen.add(part.lore.tailOf ?? part.v);
    };
    let handler = ins.handler;
    for (let o = this.s.opened; ; o = o.around) {
      if (handler !== null && (o !== null || this.t.isInside(handler))) for (const v of (o?.outline ?? this.t).live.get(handler)!) see(this.get(v));
      if (o === null) break;
      handler = o.call.handler;
    }
    const reached = this.s.memory.reachedFrom([...seen].map<Abs | null>(v => new Abs(v)));
    this.pin(v => passed.has(v) && reached.has(v));
  }

  private handlerOf(ins: Ins): Block | null {
    const s = this.s;
    let handler = ins.handler;
    let opened = s.opened;
    let native = s.native;
    for (; handler === null && opened !== null; opened = opened.around) [handler, native] = [opened.call.handler, opened.native];
    if (handler === null || s.start === BAILING) return this.site?.thrown ?? null;
    const [inner, own] = [s.opened, s.native];
    [s.opened, s.native] = [opened, native];
    const pad = this.pad(handler);
    [s.opened, s.native] = [inner, own];
    return pad;
  }

  private pad(handler: Block): Block {
    const s = this.s;
    const isCatch = s.opened === null && !this.t.isInside(handler) && s.start >= 0;
    if (isCatch && this.site !== null && this.subject.handlerFor(s.start) < 0) return this.site.thrown;
    const rethrows = isCatch && this.subject.handlerFor(s.start) < 0 ? this.outside.shared.get("catch-1") : undefined;
    if (rethrows !== undefined) return rethrows;
    const key = "pad" + handler.id + ":" + s.registers.map(a => a?.v.spelled() ?? "").join();
    const canShare = isCatch && !s.memory.hasObjects();
    const known = canShare ? s.instance.shared.get(key) : undefined;
    if (known !== undefined) return known;
    const pad = this.block(true);
    pad.isUnsettled = true;
    this.cur = pad;
    this.s = s.copy();
    this.s.isDisturbed = true;
    this.s.memory.fetched = [];
    this.forgetAll();
    if (!isCatch) {
      if (this.enters(handler)) this.work.push(new Work(handler, 0, this.s, this.cur));
    } else {
      if (canShare) s.instance.shared.set(key, pad);
      this.toCatch(handler);
    }
    this.s = s;
    return pad;
  }

  private toCatch(handler: Block): void {
    const s = this.s;
    const h = this.subject.handlerFor(s.start);
    const inCatch = new State(this.number(0));
    for (let r = 0; r < s.registers.length; r++) inCatch.registers.push(null);
    if (h >= 0) {
      const target = 0 + (this.subject.element("handlers", h + 2) as int);
      const thrown = (this.subject.element("handlers", h + 3) as int) & 0xffff;
      if (this.discovers) this.flow.link(s.start, target, [thrown]);
      this.tracer?.throws();
      this.tracer?.reads(LAST, s.registers.length - 1, s.writtenAs);
      const live = this.flow.step(target).live;
      this.writeThrough(s, target);
      for (let r = 0; r < live.length; r++) {
        if (live[r] === 0 || r === thrown || this.isResident(r)) continue;
        this.store(this.read(r), r, this.widest(r));
        inCatch.registers[r] = this.atHome(r, this.widest(r));
      }
    }
    if (h >= 0) this.pin(v => this.isOuter(v));
    const isUsual = h >= 0 && this.subject.isProfiled() && s.world !== World.Anything && this.subject.wasExecuted(this.subject.element("handlers", h + 2) as int);
    const key = "catch" + h + (h < 0 ? "" : ":" + this.variant) + (isUsual ? s.isFirstRound + ":" + s.round + ":" + s.otherCase + ":" + this.flow.step(s.start).peeled?.pc : "");
    let into = this.outside.shared.get(key);
    if (into === undefined) {
      into = this.block(true);
      into.isUnsettled = inCatch.isDisturbed = true;
      this.outside.shared.set(key, into);
      inCatch.start = OUTSIDE;
      inCatch.from = s.start;
      inCatch.isFirstRound = s.isFirstRound;
      inCatch.round = s.round;
      inCatch.otherCase = s.otherCase;
      inCatch.world = isUsual ? s.world : World.Anything;
      inCatch.handler = h;
      if (h >= 0) inCatch.caught = into.id;
      this.work.push(new Work(handler, 0, inCatch, into));
    }
    this.jump(into);
  }

  entries(): int[] {
    return this.piece?.entries.slice() ?? this.subject.reentries();
  }

  private resume(): void {
    if (this.form === Form.Resumed) return this.goOn();
    const places = this.form === Form.Reentry ? this.entries() : [...new Set<int>([...this.flow.resumes, ...this.subject.handovers])];
    const window = this.registerWindow();
    this.caseByCase(this.s.pc.v, places.slice(), (s, into, pc) => {
      this.cur = into;
      const live = this.flow.step(pc).live;
      for (let r = 0; r + 1 < live.length; r++) {
        if (live[r] !== 0 && !this.isResident(r)) s.registers[r] = this.fromMemory(this.inMemory(window, r), r);
      }
      const walks = this.form !== Form.Reentry || this.piece !== null ? [] : this.flow.loopsAround(pc).map(loop => this.subject.walks(loop));
      for (const r of walks) if (r >= 0 && live[r] !== 0) this.takeApart(s, r, pc);
      this.arrive(s, pc);
    });
  }

  /** Nothing but the register has the record of where a loop is in an array. */
  private takeApart(s: State, r: int, pc: int): void {
    const before = this.s, given = s.registers[r]!, type = this.subject.kindsOfValues().find(t => t.cls?.name === "ArrayIter")!;
    this.s = s;
    const test = this.emit(Op.Is, this.ts.bool, given.v, null);
    test.ty = type;
    this.provided(test.dst!, () => this.handOver(this.s, pc));
    const record = this.narrowed(given, type).v, v = this.temp(type);
    const parts = type.cls!.fields.map<Abs | null>(f => {
      const load = this.emit(Op.Load, f.type, null, null);
      load.place = new Place(record, true, [new Proj(PK.Field, f, null, type, f.type)], f.type);
      return new Abs(load.dst!);
    });
    this.letWait(new Unmade(v, test, "", null, parts, 0, 0));
    s.registers[r] = new Abs(v).inRegister(r);
    this.s = before;
  }

  /** After a stop. */
  private goOn(): void {
    const at = (s: State, into: Block, pc: int): void => {
      const live = this.flow.step(pc).live;
      this.s = s;
      this.cur = into;
      for (let r = 0; r + 1 < live.length; r++) {
        const sent = r - this.flow.step(pc).into;
        if (live[r] !== 0) s.registers[r] = (sent === 0 || sent === 1 ? this.saved[1 + sent] : this.restore(this.saved[0], r)).inRegister(r);
      }
      this.arrive(s, pc);
    };
    if (this.s.pc.isConst()) at(this.s, this.cur, 0 + (this.s.pc.v.num as int));
    else this.caseByCase(this.s.pc.v, [...new Set<int>(this.flow.resumes)], at);
  }

  private isUnderControl(loop: Block): boolean {
    const isPure = loop.ins.every(ins => ins.op <= Op.Load || ins.op === Op.Len || ins.op === Op.Bin || ins.op === Op.Un || ins.op >= Op.Jmp || ins.name === "isSpecialized");
    if (!isPure || loop.last().op !== Op.Br) return isPure;
    const s = this.s;
    const cur = this.cur;
    this.s = s.copy();
    this.cur = new Block(-1);
    const known = this.endsKnown(loop);
    this.s = s;
    this.cur = cur;
    return known;
  }

  private endsKnown(loop: Block): boolean {
    const head = new Block(-1);
    head.ins = loop.ins.slice(0, -1);
    this.rest(head, 0);
    return this.get(loop.last().a!).isConst();
  }

  /** False if the code that `b` stands for is, or will be, written elsewhere. */
  private enters(b: Block): boolean {
    const s = this.s;
    if (b === this.t.head) {
      this.lower();
      if (this.form === Form.General && s.start === ENTRY && !this.discovers) {
        this.noteFrame();
        this.storeDepth();
      }
      const goesOn = this.form === Form.Resumed && s.start === ENTRY && !this.discovers;
      if (goesOn && s.pc.isConst() && s.pc.v.num === 0) this.trap("it has not been started");
      else if (s.pc.isConst() && !goesOn) this.arrive(s, 0 + (s.pc.v.num as int));
      else this.resume();
      return false;
    }
    if (!this.outline().isJoin(b)) return true;
    const isInside = s.opened !== null || this.t.isInside(b);
    const leaves = !isInside && (s.start >= 0 || s.start === BAILING);
    if (leaves) this.lower();
    if (leaves && this.site !== null) return true;
    if (leaves) {
      s.start = OUTSIDE;
      s.world = World.Anything;
      s.acts();
      s.registers.fill(null);
      if (s.memory.hasObjects()) s.memory.prune(this.outline().live.get(b)!.map(v => this.get(v)), () => false);
    }
    const unrolls = b.isLoop && this.isUnderControl(b);
    if (s.hasStrayed && isInside && !unrolls) return this.share(b, s.instance, false);
    const copies = (s.instance.copies.get(b) ?? 0) + 1;
    s.instance.copies.set(b, copies);
    const rejoins = s.rejoins && copies <= MOST_COPIES;
    s.rejoins = false;
    if (!rejoins && (unrolls || (!b.isLoop && (isInside ? copies <= MOST_COPIES && (this.form !== Form.General || !s.hasBranched || (s.staysApart && s.opened === null) || this.hasParts(b)) : s.start === ENTRY && !s.hasBranched)))) return true;
    return this.share(b, isInside ? s.instance : this.outside, rejoins);
  }

  private hasParts(b: Block): boolean {
    return this.outline().live.get(b)!.some(v => v.defs > 1 && v !== this.t.scope && this.get(v).parts !== null);
  }

  private nameOfParts(a: Abs): string {
    let name = "";
    if (a.parts !== null) for (const part of a.parts.values()) name += "(" + part.spelled() + this.nameOfParts(part) + ")";
    return name;
  }

  /** `isExact`: only ways meet that agree in all that is set once. */
  private share(b: Block, within: Instance, isExact: boolean): boolean {
    const s = this.s;
    const live = this.outline().live.get(b)!;
    if (s.isOwed && s.opened === null && live.some(v => !v.lasts && v !== this.t.scope && this.pointsToStack(v))) this.settle();
    let key = b.id + ":" + s.native + ":" + (s.opened?.id ?? 0) + s.isOwed + (s.retreat === null) + (s.raisedFrom?.id ?? "") + ":" + s.world + ":" + s.hasActed + s.hasEffects + s.hasStrayed + s.caught + ":" + (s.pc.isConst() && (s.opened !== null || live.includes(this.t.pc)) ? s.pc.v.num : "");
    key += this.tracer?.describe(s.pc.v) ?? "";
    if (!s.pc.isConst() && s.start === ENTRY) {
      this.mov((this.where ??= this.temp(this.t.pc.type)), s.pc.v);
      s.pc = new Abs(this.where);
    }
    const names: Var[] = [], values: Abs[] = [];
    const moves: Var[] = [];
    const isReset = this.form === Form.General && !this.discovers && s.start >= 0;
    const unchanged = isReset ? [...this.flow.step(s.start).reads].filter(r => r < s.given.length && s.given[r] !== null && !s.written.includes(r)) : [];
    const reread = new Map<Var, int>();
    const before = isExact ? (s.opened?.atStart ?? s.atStart) : within === this.outside ? BLANK : s.atStart.objects();
    for (const u of s.memory.unmade.slice()) if (!before.unmade.includes(u)) this.real(u.v);
    for (const v of live) {
      if (v.lasts || v === this.t.scope) continue;
      if (this.get(v).isEmptyList) this.makeList(v);
      const a = this.get(v);
      const from = v.defs === 1 ? unchanged.find(r => s.registers[r]?.origin === a.origin && (v.type.has(TK.Any) || this.fits(s.given[r]!.v.type, v.type))) : undefined;
      if (from !== undefined) {
        key += ",r" + from;
        reread.set(v, from);
        continue;
      }
      const isGiven = ((isExact || (s.opened !== null && (v.kind === VK.Param || a.lore.callee !== null))) && v.defs === 1) || (v.type.kind === TK.Fixed && this.root().names.has(a.v));
      if (!isGiven && s.memory.unmadeAs(a.v) !== null) {
        key += "," + a.v.spelled();
        names.push(v);
        values.push(new Abs(a.v));
        continue;
      }
      if (isGiven || a.parts !== null || this.needsStorage(v) || a.role !== Role.None || (a.owner?.role === Role.Cache && ["plan", "fitted", "steps"].includes(a.field)) || (a.isConst() && (v.type.kind === TK.Int || v.type.kind === TK.Bool || ((a.v.type.isNullish() || a.v.type.lit) && this.form === Form.General)) && ((!b.isLoop && !isExact) || v.defs === 1))) {
        key += a.isConst() ? "," + a.v.spelled() + (this.tracer?.describe(a.v) ?? "") : isGiven || this.needsStorage(v) || v.type.kind === TK.Fixed || a.owner?.role === Role.Cache ? "," + a.spelled() : ",";
        key += this.nameOfParts(a);
        names.push(v);
        values.push(a);
        continue;
      }
      let kept = within.owned.get(v);
      if (kept === undefined) {
        kept = this.temp(v.type);
        kept.isSetAgain = true;
        within.owned.set(v, kept);
      }
      if (a.v !== kept) moves.push(kept, this.emit(Op.Mov, v.type, this.as(a, v.type), null).dst!);
      names.push(v);
      values.push(new Abs(kept).at(a.offset));
      key += "," + (a.offset < 0 ? "" : "@" + a.offset);
    }
    if (isReset) for (let r = 0; r < s.given.length; r++) if (!s.written.includes(r)) s.registers[r] = s.given[r];
    for (const a of s.registers) key += "," + (a?.spelled() ?? "");
    this.pin(v => s.memory.unmadeAs(v) === null);
    s.memory = s.memory.leftOf(before);
    key += ":" + s.memory.nameIn(before);
    this.recall(s.memory);
    if (!isExact && within !== this.outside) s.memory.loaded = s.atStart.loaded.filter(l => l.isStable);
    for (let i = 0; i < moves.length; i += 2) this.mov(moves[i], moves[i + 1]);
    s.env = s.opened?.env ?? NOTHING;
    for (let i = 0; i < names.length; i++) s.set(names[i], values[i]);
    s.hasBranched &&= s.start !== ENTRY;
    const known = within.shared.get(key);
    this.jump(known ?? this.block(b.cold || s.hasStrayed));
    if (known !== undefined) return false;
    this.cur = this.cur.last().to!;
    within.shared.set(key, this.cur);
    this.root().trail.expect(this.cur, s.memory);
    if (within.shared.size > 2000) throw new Error(this.fn.name + " does not come to an end");
    for (const [v, r] of reread) s.set(v, this.read(r & 0xffff));
    for (const v of live) {
      const kept = within.owned.get(v);
      if (kept !== undefined && s.env.get(v)?.v === kept && !this.needsStorage(v)) s.set(v, new Abs(this.emit(Op.Mov, v.type, kept, null).dst!).at(s.env.get(v)!.offset));
    }
    return true;
  }

  /** By block: the first way from one instruction to the next that ends in it. */
  readonly ways = new Map<Block, Way>();

  private wayFrom(b: Block): Way | null {
    for (let left = 6; left > 0 && !this.ways.has(b); left--) {
      const end = b.last();
      if (end.op === Op.Jmp || (end.op === Op.Br && end.other!.cold)) b = end.to!;
      else if (end.op === Op.Br && end.to!.cold) b = end.other!;
      else return null;
    }
    return this.ways.get(b) ?? null;
  }

  /** Other than by handing over, be it ever so rarely. */
  runsScript = false;

  /** Of instructions. */
  readonly beginnings = new Set<Block>();

  finish(): void {
    for (const b of this.fn.blocks) {
      if (!b.ended() || b.last().op !== Op.Br) continue;
      const [yes, no] = [this.wayFrom(b.last().to!), this.wayFrom(b.last().other!)];
      if (yes !== null && no !== null && yes.from === no.from && yes.to !== no.to) b.last().chance = yes.share;
    }
    if (this.form === Form.General) spreadCold(this.fn, this.beginnings);
    const calls = (b: Block): boolean => !b.cold && b.last().op !== Op.Trap && b.ins.some(ins => ins.op >= Op.Call && ins.op <= Op.CallValue);
    layOut(this.fn);
    const guard = this.fn.blocks[0].last(), isGuard = this.fn.blocks[0].ins.some(ins => ins.name === "stackIsLow" && ins.dst === guard.a);
    if (this.form === Form.Direct && isGuard && !this.runsScript && !this.fn.blocks.some(calls)) guard.a = this.boolean(false).v;
    echoed(this.fn, this.facts, "", () => tidy(this.fn, this.p, this.subject.jams ? this.facts : null));
  }
}
