"use dough";
import { allOf, Alone } from "./alone.ts";
import { Beside } from "./beside.ts";
import { allocates } from "./contracts.ts";
import { Facts } from "./facts.ts";
import { countDefinitions, isFiller } from "./inline.ts";
import { Block, Diag, Fn, Ins, isOfCrew, Op, PK, Place, VK, Var, lineOf, successors } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { Sight } from "./showing.ts";
import { plaits } from "./plaits.ts";
import { braids, weaves } from "./stencils.ts";
import { ClassInfo, TK, Type } from "./types.ts";

/** For lib/, which answers for what it writes with them. */
export const UNGUARDED = ["vecPut", "moveHere", "compareExchange", "atomicLoad", "exchange", "atomicAdd", "changeOwner"];
const OF_THE_SYSTEM = ["borrowedChild", "fork", "load", "welcome", "askBun", "admitAt", "askAfter", "allowStack", "leaveTerminal", "preserve", "makePattern", "startAfresh", "mindCalls", "mayGoOver", "goOver", "madeBy", "forbid", "valueAt", "callForeign", "callQuickly", "callWords", "callReals", "linger", "foreignPlace", "foreignView", "foreignBytes"];
const CALLS = "A task cannot call the system";
const CLOCK = "A task cannot read the clock";
const ADDED = "A task cannot call code that is added later";
const LOOKING = [5, 17, 39, 63, 79, 102, 104, 110, 138, 193, 196, 262, 267, 269, 318, 332];
const CHANGING = [0, 1, 3, 8, 16, 18, 20, 40, 72, 74, 75, 77, 91, 93, 217, 257, 258, 263, 264, 265, 266, 268, 280, 285, 316, 319, 326, 327, 328, 437, 452];

export function onlyLooks(call: Ins): boolean {
  return LOOKING.includes(parseInt(call.name.slice(4)) | 0);
}

function isAboutFiles(ins: Ins): boolean {
  const number = parseInt(ins.name.slice(4)) | 0, readsWhatItWrites = (number === 40 || number === 72) && ins.cases.some(c => c !== 0);
  return ins.name.startsWith("SYS(") && !readsWhatItWrites && (onlyLooks(ins) || CHANGING.includes(number));
}

/** Nobody works ahead when it returns. */
function sendsAway(fn: Fn): boolean {
  return fn.directives.includes("use meanwhile") || fn.directives.includes("use standstill");
}

/** These can be seen without what they lie in. */
function pinsIn(place: Place | null): string {
  return place === null ? "" : place.projs.map(s => (s.field?.isPinned === true ? s.field.key + "." : "")).join("");
}

export class Step {
  constructor(
    readonly from: Fn,
    readonly call: Ins,
  ) {}
}

function holdsAny(t: Type): boolean {
  const all = new Set<Type>([t]);
  for (const each of all) {
    for (const m of each.members) all.add(m);
    if (each.kind === TK.Struct) for (const f of each.cls!.fields) all.add(f.type);
    if (each.kind === TK.Box) all.add(each.elem!);
  }
  return [...all].some(each => each.kind === TK.Any);
}

/** The types of what is made `unknown` somewhere. */
function madeUnknown(reach: Reach): Set<Type> {
  const all = new Set<Type>();
  const flows = (from: Var | null, to: Type): void => void (from !== null && from.type !== to && holdsAny(to) && all.add(from.type));
  for (const fn of reach.fns) {
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (ins.op === Op.Mov || ins.op === Op.Conv) flows(ins.a, ins.dst!.type);
        else if (ins.op === Op.Store || ins.op === Op.MoveIn) flows(ins.a, ins.place!.type);
        else if (ins.op === Op.Ret) flows(ins.a, fn.ret!);
        else if (ins.op === Op.Throw) all.add(ins.a!.type);
        else if (ins.op === Op.Prim) for (const a of ins.args) for (const to of [ins.ty ?? a.type, ins.dst?.type ?? a.type]) flows(a, to);
        else for (const t of reach.targets(ins)) for (let i = 0; i < Math.min(ins.args.length, t.params.length); i++) flows(ins.args[i], t.params[i].type);
      }
    }
  }
  return all;
}

/** What can be got at from what exists before a fork. */
export class Common {
  private readonly classes = new Set<ClassInfo>();
  private readonly above = new Set<ClassInfo>();
  private readonly types = new Set<int>();

  constructor(
    private readonly reach: Reach,
    private readonly facts: Facts,
    private readonly isHost: boolean,
    private readonly sight: Sight | null = null,
  ) {}

  /** What is pinned is seen without what is around it. */
  get isMarked(): boolean {
    return this.sight !== null;
  }

  addClass(c: ClassInfo): void {
    if (this.classes.has(c) || this.sight?.passed.has(c) === true) return;
    this.classes.add(c);
    for (let at: ClassInfo | null = c; at !== null; at = at.base) this.above.add(at);
    for (const f of c.fields) if (this.sight?.follows(f) !== false) this.add(f.type);
  }

  private addInstances(fits: (c: ClassInfo) => boolean): void {
    for (const c of this.reach.liveClasses) if (fits(c)) this.addClass(c);
  }

  add(t: Type): void {
    const id = this.facts.idOf(t);
    if (this.types.has(id)) return;
    this.types.add(id);
    if (t.elem !== null) this.add(t.elem);
    for (const m of t.members) this.add(m);
    if (t.kind === TK.Struct) this.addClass(t.cls!);
    else if (t.kind === TK.Class || t.kind === TK.Str) this.addInstances(c => c.extendsClass(t.cls!));
    else if (t.kind === TK.Iface) this.addInstances(c => t.cls!.implementers.some(i => c.extendsClass(i)));
    else if (t.kind === TK.Any && this.isHost) this.addInstances(c => !c.isClosure);
    else if (t.kind === TK.Any) for (const each of madeUnknown(this.reach)) this.add(each);
    if (t.kind !== TK.Fn) return;
    this.addInstances(c => c.fnType === t);
    const code = this.reach.closures.get(t);
    if (code !== undefined) for (const fn of code) if (fn.resumable) for (const v of fn.vars) this.add(v.type);
  }

  /** Whether an address of this type can lead there. */
  has(t: Type): boolean {
    if (t.kind === TK.Ref) return this.types.has(this.facts.idOf(t.elem!));
    if (t.kind === TK.Fixed || t.kind === TK.Slice) return this.types.has(this.facts.idOf(t));
    return (t.kind !== TK.Class && t.kind !== TK.Str) || this.above.has(t.cls!);
  }
}

/**
 * A function that says "use parallel" is run by several threads at once. It may only write what its thread has made. That is proved from the types
 * where nothing of the type exists beforehand, or from where an address comes, and is tested otherwise.
 */
export class Tasks {
  tests = 0;
  proved = 0;

  /** While these run, threads that work ahead may get to see more. */
  readonly showing = new Set<Fn>();
  readonly alone: Alone;

  constructor(
    readonly p: Program,
    readonly reach: Reach,
    readonly facts: Facts,
    /** What the nucleus calls anywhere. */
    readonly fromC: Gc<Fn[]>,
  ) {
    this.alone = new Alone(p, reach);
  }

  /** All that `roots` can call, or only what does not depend on the class of an object. */
  calledBy(roots: Fn[], isSure: boolean, isTried: boolean, endsAt: (fn: Fn) => boolean = fn => fn.directives.includes("use alone")): Map<Fn, Step | null> {
    const found = new Map<Fn, Step | null>();
    for (const root of roots) found.set(root, null);
    for (const fn of found.keys()) {
      if (endsAt(fn) || this.p.isPolicy(fn.module)) continue;
      for (const ins of isTried ? this.alone.before(fn, true) : allOf(fn)) {
        const targets = this.reach.targets(ins);
        if (!isSure || targets.length === 1) for (const t of targets) if (!found.has(t)) found.set(t, new Step(fn, ins));
      }
    }
    return found;
  }

  report(message: string, fn: Fn, ins: Ins, paths: Map<Fn, Step | null>): void {
    const notes: string[] = [];
    let at = ins;
    let within = fn;
    for (;;) {
      if (!(at.module ?? within.module).isLib) return void this.p.diags.push(new Diag("task", message, at.module ?? within.module, at.pos, notes));
      if (at.askedIn?.isLib === false) return void this.p.diags.push(new Diag("task", message, at.askedIn!, at.askedAt, notes));
      notes.push("in " + lineOf(at.module ?? within.module, at.pos));
      const step = paths.get(within) ?? null;
      const near = step !== null ? ins : (within.blocks.flatMap(b => b.ins.slice()).find(each => each.module?.isLib === false) ?? at);
      if (step === null) return void this.p.diags.push(new Diag("task", message, near.module ?? within.module, near.pos, notes));
      at = step.call;
      within = step.from;
    }
  }

  define(fn: Fn): void {
    for (const v of fn.vars) v.defs = v.kind === VK.Param ? 1 : 0;
    for (const v of fn.vars) v.def = null;
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (ins.op === Op.Addr && !ins.place!.deref) ins.place!.base.defs += 2;
        if (ins.dst === null) continue;
        ins.dst.defs++;
        ins.dst.def = ins;
      }
    }
  }

  /** The step that starts from the address of what holds the place, -1 for the base, or -2 if that is a variable. */
  holder(place: Place): int {
    for (let i = place.projs.length - 1; i >= 0; i--) {
      const s = place.projs[i];
      if (s.kind === PK.Index && (s.from.kind === TK.Fixed || s.from.kind === TK.Slice)) return i === 0 && place.base.type === s.from ? -1 : i;
    }
    return place.deref ? -1 : -2;
  }

  /** This function has made it, or it is part of one of its variables, or of what only the task can have made. */
  private isFresh(fn: Fn, v: Var, common: Common): boolean {
    if (fn.isCtor && v === fn.params[0]) return true;
    const def = v.defs === 1 ? v.def : null;
    if (def === null) return false;
    if (allocates(def)) return def.op !== Op.Prim || def.name.endsWith("New") || def.name === "typedLarger" || def.name === "typedWider" || def.name === "typedMoved";
    if (def.op === Op.Mov || def.op === Op.Conv) return (def.a!.type.kind >= TK.Array && def.a!.type.kind <= TK.Box) || this.isFresh(fn, def.a!, common);
    if (def.name === "lendPart") return true;
    if (def.op === Op.Prim) return ["tail", "bytesOf", "bytesOfUnits", "typedSub", "atLeast"].includes(def.name) && this.isFresh(fn, def.args[0], common);
    if (def.op !== Op.Borrow && def.op !== Op.Addr) return false;
    const holder = this.holder(def.place!);
    const base = def.place!.base;
    if (holder === -2) return base.kind !== VK.Global || base.isPerThread;
    const pinned = def.place!.projs.slice(0, common.isMarked ? Math.max(def.place!.innermostPin(0, this.p.types), 0) : 0);
    const isSeen = common.has(base.type) || pinned.some(s => common.has(this.p.types.borrowed(s.type)));
    return holder === -1 && (!isSeen || this.isFresh(fn, base, common));
  }

  needsTest(fn: Fn, v: Var | null, type: Type, common: Common): boolean {
    const needs = common.has(type) && (v === null || !this.isFresh(fn, v, common));
    if (needs) this.tests++;
    else this.proved++;
    return needs;
  }

  /** The parameters that get nothing but what existed before the fork. */
  private readonly given = new Set<Var>();

  private isOld(v: Var): boolean {
    if (this.given.has(v)) return true;
    const def = v.defs === 1 ? v.def : null;
    if (def === null || allocates(def)) return false;
    if (def.op === Op.Mov || def.op === Op.Conv) return this.isOld(def.a!);
    if (def.op !== Op.Load && def.op !== Op.Borrow && def.op !== Op.Addr) return false;
    const base = def.place!.base;
    return base.kind === VK.Global ? !base.isCache : this.holder(def.place!) !== -2 && this.isOld(base);
  }

  private passOn(fn: Fn, ins: Ins): void {
    if (ins.op !== Op.Call || this.reach.callers.get(ins.fn!)!.length > 1 || ins.fn!.indirect) return;
    if (fn.blocks.some(b => b.ins.some(other => other !== ins && other.fn === ins.fn))) return;
    for (let i = 0; i < ins.args.length; i++) if (this.isOld(ins.args[i])) this.given.add(ins.fn!.params[i]);
  }

  private changesOld(ins: Ins): boolean {
    if (ins.op === Op.Prim) return !UNGUARDED.includes(ins.name) && ins.cases.some((c, i) => c !== 0 && this.isOld(ins.args[i]));
    return (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) && this.holder(ins.place!) !== -2 && this.isOld(ins.place!.base);
  }

  callsUnknown(ins: Ins): boolean {
    if (!this.p.isHost) return false;
    return ins.op === Op.CallValue ? this.reach.open.has(ins.ty!) : this.reach.targets(ins).some(t => t.directives.includes("use replaceable"));
  }

  /** What a task must not do at all. */
  private forbidden(fn: Fn, ins: Ins): string {
    if (this.callsUnknown(ins)) return ADDED;
    const isAsked = !(ins.module ?? fn.module).isLib || (ins.name.startsWith("vec") && ins.askedIn?.isLib === false);
    if (isAsked && this.changesOld(ins)) return "A task cannot change what was there before it";
    if ((ins.name === "clock" || ins.name === "ticks") && (ins.module ?? fn.module).path.endsWith("/system.ts")) return CLOCK;
    if (ins.op === Op.Prim && ins.name === "units" && (weaves(fn) || braids(fn) || plaits(fn))) return "A task cannot run what can be woven";
    if (ins.op === Op.Prim) return ins.name.startsWith("SYS(") || OF_THE_SYSTEM.includes(ins.name) ? CALLS : "";
    if (ins.op !== Op.Store && ins.op !== Op.MoveIn && ins.op !== Op.MoveOut) return "";
    const place = ins.place!;
    if (place.base.kind !== VK.Global || this.holder(place) !== -2 || place.base.isPerThread || (place.base.isCache && place.isVar() && ins.op !== Op.MoveOut)) return "";
    return "A task cannot change '" + place.base.name + "', which all can see";
  }

  private guard(fn: Fn, ins: Ins, common: Common): void {
    if (ins.op === Op.Prim && !UNGUARDED.includes(ins.name)) {
      for (let i = 0; i < ins.cases.length; i++) if (ins.cases[i] !== 0 && this.needsTest(fn, ins.args[i], ins.args[i].type, common)) ins.guarded |= 1 << i;
    }
    if (ins.op !== Op.Store && ins.op !== Op.MoveIn && ins.op !== Op.MoveOut) return;
    const place = ins.place!;
    const holder = this.holder(place);
    if (holder === -2) ins.sparesOld ||= place.base.isCache && !place.base.isPerThread;
    else if (this.needsTest(fn, holder < 0 ? place.base : null, holder < 0 ? place.base.type : place.projs[holder].from, common)) ins.guarded = 1 << (holder + 1);
  }

  /** Nothing is taken out of it, so it leads nowhere. */
  private isOnlyFilled(fn: Fn, v: Var, copies: int = 0): boolean {
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (isFiller(ins) || (ins.a !== v && ins.b !== v && ins.place?.base !== v && !ins.args.includes(v))) continue;
        const isPut = ins.op === Op.Prim && ins.name === "vecPut" && ins.args.lastIndexOf(v) === 0;
        if (!isPut && !(ins.op === Op.Mov && ins.dst!.kind === VK.Temp && copies < 4 && this.isOnlyFilled(fn, ins.dst!, copies + 1))) return false;
      }
    }
    return true;
  }

  private check(root: Fn): void {
    if (!root.module.isLib || root.throws) this.p.fail("trusted", "This cannot be run by several threads", root.module, root.pos);
    const sure = this.calledBy([root], true, false);
    const isTried = [...sure.keys()].some(fn => fn.directives.includes("use attempt") && sure.get(fn)!.from === root);
    if (isTried) sure.clear();
    const isAttempt = (fn: Fn): boolean => isTried && fn.directives.includes("use attempt");
    const around = [...this.calledBy([root], false, false, fn => isAttempt(fn) || fn.directives.includes("use alone")).keys()];
    for (const fn of around) this.firm.add(fn);
    const within = [...this.calledBy(around.filter(isAttempt), false, true).keys()].filter(fn => !fn.keepsAway);
    const all = [...new Set<Fn>([...around, ...within])].filter(fn => !this.p.isPolicy(fn.module));
    const common = new Common(this.reach, this.facts, this.p.isHost);
    this.given.clear();
    for (const v of root.params) this.given.add(v);
    for (const v of root.params) if (!this.isOnlyFilled(root, v)) common.add(v.type);
    for (const fn of all) for (const b of fn.blocks) for (const ins of b.ins) if (ins.place?.base.kind === VK.Global && !ins.place.base.isPerThread) common.add(ins.place.base.type);
    for (const fn of all) for (const b of fn.blocks) for (const ins of b.ins) if (ins.place !== null) ins.place.base.isSeenByTasks = true;
    common.add(this.p.types.str);
    this.restrict(all, common, sure);
  }

  restrict(all: Fn[], common: Common, sure: Map<Fn, Step | null> | null): void {
    if (sure === null) this.given.clear();
    for (const fn of all) {
      fn.testsFrame ||= fn.resumable;
      if (fn.directives.includes("use alone") || (fn.module.isLib && fn.directives.includes("use shared"))) continue;
      this.define(fn);
      for (const b of fn.blocks) {
        if (!b.reachable) continue;
        for (const ins of b.ins) {
          if (this.p.isPolicy(ins.module ?? fn.module)) continue;
          this.passOn(fn, ins);
          const why = this.forbidden(fn, ins);
          if (why !== "" && sure !== null && sure.has(fn)) this.report(why, fn, ins, sure);
          else if (why !== "" && !(this.hasCrews && (why === CLOCK || (why === CALLS && isAboutFiles(ins))))) ins.alone = true;
          else this.guard(fn, ins, common);
          ins.isRecorded ||= (why === CALLS || why === ADDED) && this.hasCrews;
        }
      }
    }
  }

  /** The variable with the address of the cell that `v` leads into, if neither ever changes. */
  private cellOf(v: Var): Var | null {
    if (v.defs !== 1 || v.zeroed || v.addressed || v.kind >= VK.Global) return null;
    const def = v.def;
    if (def === null) return v;
    if (def.op === Op.Mov || (def.op === Op.Conv && [TK.Class, TK.Slice].includes(v.type.kind) && def.a!.type.kind === v.type.kind && def.a!.type.elem === v.type.elem)) return this.cellOf(def.a!) ?? v;
    const place = def.op === Op.Borrow || def.op === Op.Addr ? def.place! : null;
    if (place === null || !place.deref || place.base.type.kind !== TK.Class || v.type.kind !== TK.Ref || place.type !== v.type.elem) return v;
    return place.projs.every(s => s.kind === PK.Field) ? (this.cellOf(place.base) ?? v) : v;
  }

  private pinsTo(v: Var, whole: Var): string {
    return v === whole ? "" : this.pinsTo(v.def!.place?.base ?? v.def!.a!, whole) + pinsIn(v.def!.place);
  }

  /** What a task may write, it may write until it ends, and its parent until it shows it. */
  private testOnce(fn: Fn, isForParent: boolean): void {
    countDefinitions(fn);
    const entry = new Map<Block, Gc<Set<Var>>>([[fn.blocks[0], new Set<Var>(fn.isCtor ? [fn.params[0]] : [])]]);
    const parts = new Map<Var, Gc<Map<string, Var>>>();
    const partOf = (whole: Var, pins: string): Var => {
      if (!parts.has(whole)) parts.set(whole, new Map<string, Var>());
      if (!parts.get(whole)!.has(pins)) parts.get(whole)!.set(pins, new Var(-1, VK.Temp, whole.type));
      return parts.get(whole)!.get(pins)!;
    };
    const walk = (b: Block, edits: boolean): Block[] => {
      const known = new Set<Var>(entry.get(b)!);
      const changed: Block[] = [];
      const flow = (to: Block): void => {
        const there = entry.get(to);
        const size = there?.size ?? -1;
        if (there === undefined) entry.set(to, new Set<Var>(known));
        else for (const v of [...there]) if (!known.has(v)) there.delete(v);
        if (entry.get(to)!.size !== size) changed.push(to);
      };
      const test = (ins: Ins, v: Var, bit: i32): void => {
        const whole = ((isForParent ? ins.watched : ins.guarded) & bit) === 0 ? null : this.cellOf(v);
        if (whole === null) return;
        const cell = isForParent ? partOf(whole, this.pinsTo(v, whole) + pinsIn(ins.place)) : whole, isKnown = known.has(cell) || known.has(whole);
        if (edits && isKnown && isForParent) ins.watched &= ~bit;
        else if (edits && isKnown) ins.guarded &= ~bit | ins.watched;
        known.add(cell);
      };
      for (const ins of b.ins) {
        if (isForParent && this.reach.targets(ins).some(t => this.showing.has(t) && !sendsAway(t))) known.clear();
        if (ins.handler !== null) flow(ins.handler);
        if (ins.op === Op.Prim) for (let i = 0; i < ins.args.length; i++) test(ins, ins.args[i], 1 << i);
        else if (ins.place !== null) test(ins, ins.place.base, 1);
        if (ins.dst !== null) known.delete(ins.dst);
        if (ins.dst !== null && parts.has(ins.dst)) for (const part of parts.get(ins.dst)!.values()) known.delete(part);
        if (ins.op === Op.New) known.add(ins.dst!);
      }
      successors(b.last(), flow);
      return changed;
    };
    for (const work = [fn.blocks[0]]; work.length > 0; ) work.push(...walk(work.pop()!, false));
    for (const b of entry.keys()) walk(b, true);
  }

  /** What tasks run that cannot be given up */
  private readonly firm = new Set<Fn>();

  /** For numbers that every round of a loop writes to. It can be too soon: then a task is given up, or those that work ahead are stopped, for nothing. */
  private testAhead(fn: Fn): void {
    layOut(fn);
    countDefinitions(fn);
    const from = new Map<Block, Gc<Block[]>>(fn.blocks.map<[Block, Gc<Block[]>]>(b => [b, []])), home = new Map<Var, Block>();
    for (const b of fn.blocks) eachNext(b, to => void from.get(to)!.push(b));
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.dst !== null) home.set(ins.dst, b);
    const leads = (start: Block, goal: Block, without: Block, first: int, end: int): boolean => {
      const seen = new Set<Block>(start === without ? [] : [start]);
      let does = false;
      for (const b of seen) eachNext(b, to => void (to === goal ? (does = true) : to !== without && to.order >= first && to.order < end && seen.add(to)));
      return does;
    };
    for (const head of fn.blocks.filter(b => b.isLoop && b.loopEnd - b.order <= 256).reverse()) {
      const body = fn.blocks.slice(head.order, head.loopEnd), isOutside = (b: Block): boolean => b.order < head.order;
      const ways = body.flatMap(b => from.get(b)!.filter(isOutside)), way = ways.at(0);
      if (ways.length !== 1 || way!.last().op !== Op.Jmp || way!.last().to !== head) continue;
      if (body.some(b => b.ins.some(ins => this.reach.targets(ins).some(t => this.showing.has(t) && !sendsAway(t))))) continue;
      const tests = new Map<Var, Ins>();
      const move = (b: Block, ins: Ins, v: Var, bit: i32): void => {
        const whole = (ins.guarded & bit) === 0 || v.type.kind !== TK.Slice || this.p.types.holdsAddress(v.type.elem!) ? null : this.cellOf(v);
        if (whole === null || whole.type.kind !== TK.Slice || leads(head, head, b, head.order, head.loopEnd)) return;
        const at = home.get(whole) ?? null, first = fn.blocks[0];
        if (at === null ? whole.kind !== VK.Param : at !== way && (!isOutside(at) || way === first || leads(first, way!, at, 0, fn.blocks.length))) return;
        const test = tests.get(whole) ?? new Ins(Op.Prim, ins.pos);
        if (!tests.has(whole)) test.module = ins.module;
        if ((ins.watched & bit) !== 0) test.watched = 1;
        tests.set(whole, test);
      };
      for (const b of body) {
        for (const ins of b.ins) {
          if (ins.op === Op.Prim) for (let i = 0; i < ins.args.length; i++) move(b, ins, ins.args[i], 1 << i);
          else if (ins.place !== null) move(b, ins, ins.place.base, 1);
        }
      }
      for (const [whole, test] of tests) {
        test.name = "willWrite";
        test.args.push(whole);
        test.cases.push(0);
        test.guarded = 1;
        way!.ins.splice(way!.ins.length - 1, 0, test);
      }
    }
  }

  private hasCrews = false;

  private findEndsOfRecords(): void {
    const all = new Set(this.reach.fns.filter(fn => fn.blocks.some(b => b.ins.some(ins => !this.p.isPolicy(ins.module ?? fn.module) && (UNGUARDED.includes(ins.name) || [CALLS, ADDED].includes(this.forbidden(fn, ins)))))));
    for (const fn of all) for (const c of this.reach.callers.get(fn)!) if (!this.p.isPolicy(c.module)) all.add(c);
    for (const fn of all) fn.endsRecord = true;
  }

  run(): void {
    this.hasCrews = this.reach.fns.some(fn => fn.directives.includes("use beside"));
    for (const fn of this.reach.fns) if (fn.directives.includes("use beside") || fn.blocks.some(b => b.ins.some(ins => ins.name === "show"))) this.showing.add(fn);
    for (const fn of this.reach.fns) if (fn.directives.includes("use attempt") && (!fn.module.isLib || fn.throws)) this.p.fail("trusted", "This cannot be given up", fn.module, fn.pos);
    for (const fn of this.reach.fns) {
      if (!isOfCrew(fn) && ["use beside", "use meanwhile"].some(d => fn.directives.includes(d))) this.p.fail("trusted", "Only the library knows who is at work", fn.module, fn.pos);
    }
    for (const fn of this.reach.fns) if (fn.directives.includes("use parallel")) this.check(fn);
    for (const fn of this.showing) if (!sendsAway(fn)) for (const c of this.reach.callers.get(fn)!) this.showing.add(c);
    for (const fn of this.reach.fns) if (fn.directives.includes("use beside")) new Beside(this, fn).run();
    const between = this.reach.fns.filter(fn => fn.directives.includes("use beside"));
    for (const fn of this.calledBy([...between, ...this.fromC], false, false, it => ["use attempt", "use alone"].some(d => it.directives.includes(d))).keys()) this.firm.add(fn);
    if (this.hasCrews) this.findEndsOfRecords();
    if (this.reach.fns.some(fn => fn.directives.includes("use attempt"))) for (const fn of this.reach.fns) fn.saysThatItRuns = fn.testsFrame;
    for (const fn of this.reach.fns) if (!fn.resumable && !this.firm.has(fn) && fn.blocks.length < 2048 && fn.blocks.some(b => b.ins.some(ins => ins.guarded !== 0))) this.testAhead(fn);
    for (const fn of this.reach.fns) if (!fn.resumable && fn.blocks.some(b => b.ins.some(ins => ins.watched !== 0))) this.testOnce(fn, true);
    for (const fn of this.reach.fns) if (!fn.resumable && fn.blocks.some(b => b.ins.some(ins => ins.guarded !== 0))) this.testOnce(fn, false);
  }
}
