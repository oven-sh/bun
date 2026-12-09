"use dough";
import { getenv } from "dough";
import { countDefinitions } from "./inline.ts";
import { Fn, Ins, Op, PK, Place, VK, Var, lineOf } from "./ir.ts";
import { Layout } from "./layout.ts";
import { Origins } from "./origins.ts";
import { Reach } from "./reach.ts";
import { ClassInfo, Field, TK, Type, Types } from "./types.ts";

/** What they return is new, or is found by way of their arguments. */
const DERIVED = new Set(
  "vecPop vecRemove vecDrain elementsOf typedNew typedStale typedSub typedLarger typedWider typedMoved typedNear typedOne fixedNew frame tail atLeast typedLoadNow typedPeekNow typedExchangeNow typedReplaceNow".split(" "),
);
/** They touch nothing but elements of their type, and the headers of arrays of them. */
const OF_ROWS = new Set(
  (
    "vecPush vecPop vecReserve vecTruncate vecSwap vecInsert vecRemove vecDrain vecInsertAll vecAppendCopies vecMove vecPut elementsOf fixedLoad " +
    "typedNew typedSub typedCopy typedLarger typedWider typedMoved typedNear typedOne typedOffset fixedNew fixedCopy"
  ).split(" "),
);

/** They keep nothing of what they are given, and return none of it. */
const LOOK = new Set(
  ("typedCopy typedWider typedMoved typedOffset typedApart typedSame typedAddress addressHash load16 load32 load64 store16 store32 store64 v_load v_loadBlock v_loadPart v_store v_storePart willWrite " +
    ["Load", "Peek", "Add", "Sub", "And", "Or", "Xor"].map(how => "typed" + how + "Now").join(" ")).split(" "),
);

const IDLE = [Op.Nop, Op.Is, Op.Bin, Op.FactDef, Op.FactUse, Op.Assume, Op.Require, Op.Touch, Op.Br, Op.Switch];

export function runsAmongThreads(fn: Fn): boolean {
  return fn.blocks.some(b => b.ins.some(ins => ins.races));
}

function goesOnAmongThreads(fn: Fn): boolean {
  return fn.resumable && (fn.races || runsAmongThreads(fn));
}

class Finding {
  constructor(
    readonly type: Type,
    readonly from: string,
    /** The functions that are said to get there, or all */
    readonly code: Gc<Set<Fn>> | null = null,
  ) {}
}

/**
 * Which memory two threads can get at, by its type. A thread comes by an address by making something, by going on from what it has,
 * or by loading it from where others can store. The nucleus leaves cells of the other kinds to one thread.
 */
export class Shared {
  /** Values of these types can lie where others get at them, */
  private values = new Map<string, string>();
  /** elements of arrays among them, */
  private rows = new Map<string, string>();
  /** and these by an address that may lead into the middle of a cell. */
  private parts = new Set<string>();
  private objects = new Map<ClassInfo, string>();
  /** With the classes above them */
  private families = new Set<ClassInfo>();
  private readonly todo: Finding[] = [];
  private readonly narrowed: Ins[] = [];
  private readonly globals = new Set<Var>();
  private readonly ones = new Set<string>();
  private readonly read = new Set<string>();
  private readonly written = new Set<string>();
  private readonly origins: Origins;
  /** The code of closures that go from thread to thread. That of others tests whose they are. */
  private readonly travelling = new Set<Fn>();
  private readonly opened = new Set<Fn>();

  constructor(
    private readonly reach: Reach,
    private readonly l: Layout,
    private readonly roots: Gc<Fn[]>,
  ) {
    for (const fn of reach.fns) for (const b of fn.blocks) for (const ins of b.ins) this.seeAnywhere(ins);
    this.origins = new Origins(reach, false);
    const among = reach.fns.filter(runsAmongThreads);
    for (const fn of among) {
      countDefinitions(fn);
      for (const v of fn.vars) if (v.type.has(TK.Any) && (v.addressed || (v.kind === VK.Param && this.isOpen(fn)))) this.loaded.add(v);
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.races) this.see(fn, ins);
    }
    for (const g of this.globals) this.copied(new Finding(g.type, "global " + g.name, this.origins.inVariable(g)), !g.isRaced);
    for (const fn of roots) for (const v of fn.params) this.todo.push(new Finding(v.type, "given to " + fn.name));
    this.todo.push(new Finding(l.ts.str, "strings"));
    for (let i = 0, before = -1; before !== this.values.size; this.findNarrowed()) {
      before = this.values.size;
      while (i < this.todo.length) this.value(this.todo[i++]);
    }
    this.findLent(among, false);
    this.findLent(among, true);
    this.findHarmless(among);
    this.findLater(among);
    if (!this.tells) return;
    for (const f of this.lent) console.error("lent\t" + f);
    for (const [c, why] of this.objects) console.error("object\t" + c.name + "\t" + why);
    for (const [, why] of this.values) console.error("value\t" + why);
    for (const [, why] of this.rows) console.error("rows\t" + why);
  }

  get types(): Types {
    return this.l.ts;
  }

  private readonly keys = new Map<Type, string>();
  private readonly keysOfFields = new Map<Field, string>();

  key(type: Type): string {
    let key = this.keys.get(type);
    if (key === undefined) this.keys.set(type, (key = this.spell(this.l.ts.plain(type))));
    return key;
  }

  private spell(t: Type): string {
    if (t.kind === TK.Struct || t.kind === TK.Union) return "c" + this.l.canonical(t).id;
    if (t.kind === TK.Int) return t.lo + ".." + t.hi;
    return t.elem === null ? String(t.id) : t.kind + "," + t.room + "[" + this.key(t.elem);
  }

  keyOfField(f: Field | null): string {
    if (f === null) return "";
    let key = this.keysOfFields.get(f);
    if (key === undefined) this.keysOfFields.set(f, (key = (f.owner.isValue ? this.key(f.owner.type!) : "o" + f.owner.id) + "." + f.name));
    return key;
  }

  /** Of the variables that can hold anything: not those that have it from a `catch` or from a known type */
  private readonly loaded = new Set<Var>();
  private readonly passedOn = new Map<Var, Gc<Var[]>>();
  /** They stand for a field of all objects, and for what a function returns. */
  private readonly ofField = new Map<Field, Var>();
  private readonly ofResult = new Map<Fn, Var>();

  private pass(from: Var, to: Var): void {
    if (!from.type.has(TK.Any)) return;
    if (this.passedOn.has(from)) this.passedOn.get(from)!.push(to);
    else this.passedOn.set(from, [to]);
  }

  private standIn(place: Place): Var | null {
    if (place.isVar()) return place.base.kind < VK.Global ? place.base : null;
    const f = place.base.type.kind === TK.Class && place.projs.length === 1 ? place.projs[0].field : null;
    if (f !== null && !this.ofField.has(f)) this.ofField.set(f, new Var(-1, VK.Temp, f.type));
    return f === null ? null : this.ofField.get(f)!;
  }

  private resultOf(fn: Fn): Var {
    if (!this.ofResult.has(fn)) this.ofResult.set(fn, new Var(-1, VK.Temp, fn.ret!));
    return this.ofResult.get(fn)!;
  }

  private seeAnything(fn: Fn, ins: Ins): void {
    const targets = this.reach.targets(ins), place = ins.place?.type.has(TK.Any) === true ? this.standIn(ins.place!) : null;
    for (const t of targets) for (const [i, v] of t.params.entries()) if (i < ins.args.length) this.pass(ins.args[i], v);
    if (ins.op === Op.Ret && ins.a !== null) this.pass(ins.a, this.resultOf(fn));
    if ((ins.op === Op.Store || ins.op === Op.MoveIn) && place !== null) this.pass(ins.a!, place);
    if (ins.op === Op.Throw || (ins.op === Op.Conv && ins.a!.type.has(TK.Any))) this.narrowed.push(ins);
    if (ins.dst?.type.has(TK.Any) !== true || ins.op === Op.Catch || ins.op === Op.Zero) return;
    if (ins.op === Op.Mov || ins.op === Op.Conv) this.pass(ins.a!, ins.dst!);
    else if ((ins.op === Op.Load || ins.op === Op.MoveOut) && place !== null) this.pass(place, ins.dst!);
    else if (ins.op === Op.Call && !ins.fn!.resumable && runsAmongThreads(ins.fn!)) this.pass(this.resultOf(ins.fn!), ins.dst!);
    else this.loaded.add(ins.dst!);
  }

  private findNarrowed(): void {
    for (const [f, v] of this.ofField) if (this.hasObjects(f.owner)) this.loaded.add(v);
    for (const v of this.loaded) this.passedOn.get(v)?.forEach(w => void this.loaded.add(w));
    const thrown = this.narrowed.find(ins => ins.op === Op.Throw && this.loaded.has(ins.a!));
    if (this.tells && thrown?.module != null) console.error("throws anything\t" + lineOf(thrown.module!, thrown.pos));
    if (!this.values.has(this.key(this.l.ts.any))) return;
    for (const ins of this.narrowed) if (ins.op === Op.Conv && (thrown !== undefined || this.loaded.has(ins.a!))) this.todo.push(new Finding(ins.dst!.type, "unknown"));
  }

  /** It has callers that are not looked at. */
  private isOpen(fn: Fn): boolean {
    return fn.isEntry || fn.resumable || this.roots.includes(fn) || fn.directives.includes("use together") || this.reach.isCalledBlindly(fn) || this.reach.callers.get(fn)!.some(c => this.reach.p.isPolicy(c.module));
  }

  /** An address can be older than the threads. */
  private seeAnywhere(ins: Ins): void {
    if (ins.name === "typedOne") this.ones.add(this.key(ins.ty!));
    if (ins.op !== Op.Addr && ins.op !== Op.Borrow) return;
    for (const s of ins.place!.projs) if (s.field !== null) this.read.add(this.keyOfField(s.field));
    const place = ins.place!.type.has(TK.Any) ? this.standIn(ins.place!) : null;
    if (place !== null) this.loaded.add(place);
  }

  private see(fn: Fn, ins: Ins): void {
    const g = ins.place?.base, steps = ins.place?.projs ?? [];
    if (g?.kind === VK.Global && !g!.isPerThread && g!.isSeenByOthers) this.globals.add(g!);
    for (const [i, s] of steps.entries()) if (s.field !== null && (ins.op !== Op.Store || i < steps.length - 1)) this.read.add(this.keyOfField(s.field));
    if (ins.op === Op.Store) this.written.add(this.keyOfField(steps.at(-1)?.field ?? null));
    if (ins.dst?.type.cls?.isStage === true) this.todo.push(new Finding(ins.dst!.type, "a stage"));
    if (ins.name === "tail") this.read.add(this.keyOfField(ins.args[0].type.cls!.tail!));
    if (!IDLE.includes(ins.op)) this.seeAnything(fn, ins);
    if (ins.op === Op.Conv && ins.a!.type.has(TK.Fn) && ins.dst!.type.cls?.isClosure === true) this.opened.add(ins.dst!.type.cls!.code!);
    if (ins.op === Op.Prim && ins.dst !== null && !DERIVED.has(ins.name)) this.todo.push(new Finding(ins.dst.type, "from " + ins.name));
    for (const v of [ins.a, ins.b, g ?? null, ...ins.args]) if (v?.kind === VK.Const && v!.cell !== null) this.todo.push(new Finding(v!.cell!.type!, "constant in " + fn.name));
  }

  /** Each thread has a copy, which leads to the same. */
  private copied(it: Finding, isCopied: boolean): void {
    const t = it.type;
    if (isCopied && t.room > 0) this.copied(new Finding(t.elem!, it.from), true);
    else if (isCopied && t.kind === TK.Struct) for (const f of t.cls!.fields) this.copied(new Finding(f.type, it.from, f.type.has(TK.Fn) ? this.origins.inField(f) : null), true);
    else if (isCopied && t.kind === TK.Union) for (const m of t.members) this.copied(new Finding(m, it.from, it.code), true);
    else this.todo.push(it);
  }

  private travel(next: Finding, name: string): void {
    this.reach.closures.get(next.type)?.forEach(code => {
      if (this.isLater) return this.travelLater(code, next, name);
      if (!runsAmongThreads(code) || code.resumable || this.travelling.has(code) || (next.code?.has(code) === false && !this.opened.has(code))) return;
      this.travelling.add(code);
      this.todo.push(new Finding(code.params[0].type, name + " in " + next.from));
    });
  }

  private value(next: Finding): void {
    const t = next.type, key = this.key(t);
    if (t.kind <= TK.Simd) return;
    const name = t.toString().slice(0, 60);
    if (t.kind === TK.Fn) this.travel(next, name);
    if (t.kind === TK.Union) for (const m of t.members) if (m.kind === TK.Fn) this.todo.push(new Finding(m, next.from, next.code));
    if (this.values.has(key)) return;
    this.values.set(key, name + "\t" + next.from);
    if (this.ones.has(key)) this.row(t, name);
    if (t.kind === TK.Iface) for (const c of t.cls!.implementers) this.object(c, name);
    if (t.kind === TK.Class || t.kind === TK.Str) this.object((t.cls ?? this.l.ts.str.cls)!, name);
    if (t.kind === TK.Struct) this.fields(t.cls!, name);
    if (t.kind === TK.Union) for (const m of t.members) if (m.kind !== TK.Fn) this.todo.push(new Finding(m, name));
    if (t.kind === TK.Ref || t.kind === TK.Slice) this.parts.add(this.key(t.elem!));
    if (t.elem !== null) this.row(t.elem, name);
  }

  private fields(c: ClassInfo, name: string): void {
    for (const f of c.fields) if (f.type.kind === TK.Struct || this.read.has(this.keyOfField(f)) || (this.isLater && this.isFilled(c, f))) this.todo.push(new Finding(f.type, name + "." + f.name, f.type.has(TK.Fn) ? this.origins.inField(f) : null));
  }

  /** A thread may have put something there. */
  private isFilled(c: ClassInfo, f: Field): boolean {
    return c.isValue || f.isTail || this.madeAmong.has(c) || this.written.has(this.keyOfField(f));
  }

  private row(t: Type, from: string): void {
    if (!this.rows.has(this.key(t))) this.rows.set(this.key(t), t.toString().slice(0, 60) + "\t" + from);
    this.todo.push(new Finding(t, from, t.has(TK.Fn) ? this.origins.inRowsOrCells() : null));
  }

  private object(c: ClassInfo, from: string): void {
    if (this.objects.has(c)) return;
    this.objects.set(c, from);
    for (let up: ClassInfo | null = c; up !== null; up = up.base) this.families.add(up);
    this.fields(c, c.name);
    for (const sub of c.subs) this.object(sub, c.name);
  }

  private isLater = false;
  private readonly madeAmong = new Set<ClassInfo>();
  private readonly later = new Set<string>();
  private readonly laterObjects = new Set<ClassInfo>();

  /** Where the first thread can get when the others have ended, and it runs any code. */
  private findLater(among: Fn[]): void {
    const seen = this.todo.splice(0), tests = among.filter(fn => this.staysHome(fn));
    const values = new Map(this.values), rows = new Map(this.rows), objects = new Map(this.objects), families = new Set(this.families), parts = new Set(this.parts);
    for (const fn of this.reach.fns) for (const b of fn.blocks) for (const ins of b.ins) {
      if (ins.op === Op.New && ins.races) this.madeAmong.add(ins.dst!.type.cls!);
      if (ins.op === Op.Conv && ins.a!.type.has(TK.Fn) && ins.dst!.type.cls?.isClosure === true) this.todo.push(new Finding(ins.dst!.type, "opened"));
      if (ins.op === Op.Prim && ins.dst !== null && !DERIVED.has(ins.name)) this.todo.push(new Finding(ins.dst.type, "from " + ins.name));
    }
    this.todo.push(...seen, ...this.madeUnknown(among));
    for (const fn of tests) this.tests.add(fn);
    this.values.clear();
    this.objects.clear();
    this.travelling.clear();
    this.isLater = true;
    this.rowsAmong = new Set(rows.keys());
    for (let i = 0; i < this.todo.length; ) {
      while (i < this.todo.length) this.value(this.todo[i++]);
      for (const key of [...this.values.keys(), ...this.rows.keys()]) this.later.add(key);
      for (const key of this.parts) this.laterParts.add(key);
      const clean = new Set<string>();
      for (const code of [...this.believed]) if (this.leadsToLater(code.params[0].type, new Set(), clean, objects, rows)) this.travelLater(code, new Finding(this.l.ts.any, "what it has"), code.name);
    }
    for (const [c, why] of this.objects) if (this.laterObjects.add(c).size > 0 && this.tells && !objects.has(c)) console.error("later\t" + c.name + "\t" + why);
    for (const [key, why] of this.values) if (this.tells && !values.has(key)) console.error("later\t" + why);
    this.values = values;
    this.rows = rows;
    this.objects = objects;
    this.families = families;
    this.parts = parts;
  }

  private readonly laterParts = new Set<string>();
  private rowsAmong = new Set<string>();
  private readonly tests = new Set<Fn>();

  private travelLater(code: Fn, next: Finding, name: string): void {
    const cell = code.params.at(0)?.type;
    if (goesOnAmongThreads(code) && this.frames.size < this.frames.add(code).size) for (const v of code.vars) this.todo.push(new Finding(v.type, "in " + code.name));
    if (cell?.cls?.code !== code || !this.madeAmong.has(cell!.cls!) || this.travelling.has(code)) return;
    if (this.tests.has(code) && next.code?.has(code) === false) return void this.believed.add(code);
    this.travelling.add(code);
    this.believed.delete(code);
    this.todo.push(new Finding(cell!, name + " in " + next.from));
  }

  /** Of the functions with which the first thread can go on */
  readonly frames: Gc<Set<Fn>> = new Set<Fn>();
  /** The next thread in that context passes their test. */
  private readonly believed = new Set<Fn>();

  /** To what is not shared, without a test that fails */
  private leadsToLater(start: Type, seen: Set<string>, clean: Set<string>, objects: Map<ClassInfo, string>, rows: Map<string, string>): boolean {
    const todo = [start];
    for (const t of todo) {
      const key = t.kind === TK.Fn ? "f" + t.id : this.key(t), classes = t.kind === TK.Iface ? t.cls!.implementers.slice() : t.kind === TK.Class || t.kind === TK.Struct ? [t.cls!] : [];
      todo.push(...t.members.filter(m => m.kind === TK.Fn));
      if (t.kind <= TK.Simd || clean.has(key) || seen.size === seen.add(key).size) continue;
      this.reach.closures.get(t)?.forEach(code => {
        const cell = code.params.at(0)?.type;
        if (goesOnAmongThreads(code) && !this.frames.has(code)) todo.push(...code.vars.map(v => v.type));
        if (cell?.cls?.code === code && this.madeAmong.has(cell!.cls!) && !(this.tests.has(code) && this.travelling.has(code))) todo.push(cell!);
      });
      if (t.kind === TK.Fn) continue;
      if (t.kind === TK.Any || (t.elem !== null && t.elem.kind > TK.Simd && !rows.has(this.key(t.elem)) && this.mayOutlive(t.elem))) return true;
      for (const c of classes) {
        if (objects.has(c)) continue;
        if (this.objects.has(c) || (!c.isValue && this.isOpenLater(c))) return true;
        classes.push(...c.subs);
        for (const f of c.fields) todo.push(f.type);
      }
      todo.push(...t.members);
      if (t.elem !== null) todo.push(t.elem);
    }
    for (const key of seen) clean.add(key);
    return false;
  }

  /** The first thread may have an address in it. */
  private isOpenLater(c: ClassInfo): boolean {
    const isLent = (f: Field): boolean => f.isPinned && this.everLent.has(this.keyOfField(f)) && !this.lent.has(this.keyOfField(f));
    const isOpen = (f: Field): boolean => {
      const isRow = f.isTail || f.type.room > 0, key = this.key(isRow ? f.type.elem! : f.type);
      return !(isRow && f.type.elem!.kind <= TK.Simd) && (f.isTail ? !this.rowsAmong.has(key) : isLent(f)) && (isRow ? this.later : this.laterParts).has(key);
    };
    return c.fields.some(f => isOpen(f) || this.hasOpening(f.type)) || (c.base !== null && this.isOpenLater(c.base));
  }

  private hasOpening(t: Type): boolean {
    return t.room > 0 ? this.hasOpening(t.elem!) : t.kind === TK.Struct ? this.isOpenLater(t.cls!) : t.kind === TK.Union && t.members.some(m => this.hasOpening(m));
  }

  /** And gets further than into variables */
  private madeUnknown(among: Fn[]): Finding[] {
    const from = new Map<Var, Gc<Var[]>>(), gone = new Set<Var>(), thrown = new Var(-1, VK.Temp, this.l.ts.any), made: Ins[] = [];
    const flows = (v: Var | null, to: Var | null): void => {
      if (v?.type.has(TK.Any) !== true) return;
      if (to === null || to.addressed) gone.add(v!);
      else if (from.has(to)) from.get(to)!.push(v!);
      else from.set(to, [v!]);
    };
    for (const fn of among) for (const ins of fn.blocks.flatMap(b => b.ins.filter(each => each.races && !IDLE.includes(each.op)))) {
      const local = ins.place?.isVar() === true && ins.place!.base.kind < VK.Global && !fn.resumable ? ins.place!.base : null, isCall = ins.op >= Op.Call && ins.op <= Op.CallValue;
      const targets = !isCall || (ins.op === Op.CallValue && this.reach.open.has(ins.ty!)) ? [] : this.reach.targets(ins);
      if (ins.op === Op.Conv && ins.dst!.type.has(TK.Any) && ins.a!.type !== this.l.ts.any) made.push(ins);
      if (ins.op === Op.Catch) flows(thrown, ins.dst);
      else if (ins.op === Op.Throw) flows(ins.a, thrown);
      else if (ins.op === Op.Ret) flows(ins.a, this.isOpen(fn) ? null : this.resultOf(fn));
      else if (ins.op === Op.Mov || ins.op === Op.Conv) flows(ins.dst!.type.has(TK.Any) ? ins.a : null, fn.resumable ? null : ins.dst);
      else flows(ins.a, ins.op === Op.Store || ins.op === Op.MoveIn ? local : null);
      if (ins.op !== Op.Store && ins.op !== Op.MoveIn) flows(ins.place?.base ?? null, local !== null && (ins.op === Op.Load || ins.op === Op.MoveOut) ? ins.dst : null);
      for (const t of targets) if (t.ret !== null) flows(this.resultOf(t), ins.dst);
      for (const [i, a] of ins.args.entries()) {
        if (targets.length === 0) flows(a, null);
        for (const t of targets) flows(a, runsAmongThreads(t) && !t.resumable ? (t.params.at(i) ?? null) : null);
      }
    }
    for (const v of gone) from.get(v)?.forEach(w => void gone.add(w));
    return made.filter(ins => gone.has(ins.dst!) || ins.dst!.addressed).map(ins => new Finding(ins.a!.type, "made unknown"));
  }

  outlives(c: ClassInfo): boolean {
    return this.laterObjects.has(c) || this.isOpenLater(c);
  }

  /** The address of one of `ownBoxes`. It has only been followed if threads share such addresses. */
  staysInVariables(t: Type): boolean {
    return !this.hasOpening(t) && (this.parts.has(this.key(t)) || !this.laterParts.has(this.key(t)));
  }

  mayOutlive(t: Type): boolean {
    return this.later.has(this.key(t)) || this.hasOpening(t);
  }

  /** `fn` runs a closure that only the thread that has made it may call. */
  staysHome(fn: Fn): boolean {
    const c = fn.params.at(0)?.type.cls;
    return runsAmongThreads(fn) && fn.indirect && c?.code === fn && c!.fields.length > 0 && !this.objects.has(c!);
  }

  hasValues(t: Type): boolean {
    return t.kind <= TK.Simd || this.values.has(this.key(t));
  }

  hasRows(t: Type): boolean {
    return t.kind <= TK.Simd || this.rows.has(this.key(t));
  }

  hasObjects(c: ClassInfo): boolean {
    return this.families.has(c);
  }

  hasExactly(c: ClassInfo): boolean {
    return this.objects.has(c);
  }

  /** The fields whose address gets further than into variables */
  private readonly lent = new Set<string>();

  private readonly everLent = new Set<string>();

  private findLent(among: Fn[], isEver: boolean): void {
    const from = new Map<Var, Gc<Var[]>>(), gone = new Set<Var>(), taken: Ins[] = [], pins: Ins[] = [];
    const isPart = (t: Type): boolean => t.lasts && (isEver || this.parts.has(this.key(t.elem!)));
    const counts = (v: Var | null): boolean => v !== null && (v.type.kind === TK.Union ? v.type.members.some(isPart) : isPart(v.type));
    const flows = (v: Var, to: Var | undefined): void => {
      if (to === undefined) gone.add(v);
      else if (from.has(to)) from.get(to)!.push(v);
      else from.set(to, [v]);
    };
    for (const fn of this.reach.fns) for (const b of fn.blocks) for (const ins of b.ins) {
      const place = ins.place, isCall = ins.op >= Op.Call && ins.op <= Op.CallValue;
      if (IDLE.includes(ins.op)) continue;
      if ((ins.op === Op.Addr || ins.op === Op.Borrow) && counts(ins.dst)) taken.push(ins);
      if (ins.op === Op.Conv && ins.dst!.type.isPinned() && ins.a!.type.kind === TK.Box && this.hasValues(ins.dst!.type.elem!)) pins.push(ins);
      if (place !== null && counts(place.base) && place.projs.length === 0 && ins.op !== Op.Store && ins.op !== Op.Len && (!place.deref || ins.op !== Op.Load)) flows(place.base, place.deref || ins.op === Op.Load ? (ins.dst ?? undefined) : undefined);
      if (counts(ins.a) && !(ins.op === Op.Conv && ins.dst!.type.isView() && !counts(ins.dst))) flows(ins.a!, ins.op <= Op.Conv && counts(ins.dst) ? ins.dst! : undefined);
      for (const [i, a] of ins.args.entries()) {
        if (!counts(a) || (ins.op === Op.Prim && LOOK.has(ins.name))) continue;
        if (ins.op === Op.Prim && i === 0 && ins.name === "typedSub") flows(a, ins.dst!);
        else if (!isCall || (ins.op === Op.CallValue && this.reach.open.has(ins.ty!))) flows(a, undefined);
        else for (const t of this.reach.targets(ins)) flows(a, t.blocks.length === 0 || t.resumable || t.isElsewhere ? undefined : t.params.at(i));
      }
    }
    for (const v of gone) from.get(v)?.forEach(w => void gone.add(w));
    for (const ins of taken) if (gone.has(ins.dst!)) (isEver ? this.everLent : this.lent).add(this.keyOfField(ins.place!.projs.findLast(s => s.from.room === 0)?.field ?? null));
    if (isEver) return;
    for (const ins of pins) if (!gone.has(ins.dst!) && !this.isExposed(ins.dst!.type.elem!)) this.ownPins.add(ins);
    for (const fn of among) this.findBoxesOfPins(fn);
  }

  private findBoxesOfPins(fn: Fn): void {
    if (fn.resumable) return;
    const made = new Map<Var, Ins>(), uses = new Map<Var, int>();
    for (const b of fn.blocks) {
      const all = b.ins.filter(ins => ins.op !== Op.Nop && ins.op !== Op.FactDef && ins.op !== Op.FactUse);
      for (const [i, ins] of all.entries()) {
        for (const v of [ins.a, ins.b, ins.place?.base ?? null, ...ins.args]) if (v?.type.kind === TK.Box) uses.set(v!, (uses.get(v!) ?? 0) + 1);
        if (!this.ownPins.has(ins)) continue;
        const before = all.at(i - 1)!;
        if (i > 0 && before.op === Op.Conv && before.dst === ins.a && before.a!.type === ins.a!.type.elem && ins.a!.type.elem === ins.dst!.type.elem && ins.a!.defs === 1) made.set(ins.a!, before);
        else this.ownPins.delete(ins);
      }
    }
    for (const b of fn.blocks) for (const ins of b.ins) if (this.ownPins.has(ins) && uses.get(ins.a!) !== 1) this.ownPins.delete(ins);
    for (const [box, ins] of made) if (uses.get(box) === 1) this.ownBoxes.add(ins);
  }

  /** They make a cell, */
  readonly ownBoxes: Gc<Set<Ins>> = new Set<Ins>();
  /** and these give the address, which gets no further than into variables. */
  private readonly ownPins = new Set<Ins>();
  /** Of the variables that could lead to what is shared: those that do not */
  private readonly harmless = new Set<Var>();

  private isInDoubt(v: Var): boolean {
    return v.kind < VK.Global && (v.type.kind === TK.Union ? v.type.members.slice() : [v.type]).some(t => t.kind === TK.Ref && this.hasValues(t.elem!));
  }

  private findHarmless(among: Fn[]): void {
    const to = new Map<Var, Gc<Var[]>>(), spoilt = new Set<Var>();
    const flows = (from: Var, v: Var): void => {
      if (!this.harmless.has(from)) return void (from.type.isUnit() || spoilt.add(v));
      if (to.has(from)) to.get(from)!.push(v);
      else to.set(from, [v]);
    };
    for (const fn of among) for (const v of fn.vars) if (this.isInDoubt(v)) this.harmless.add(v);
    for (const fn of among) {
      const isOpen = this.isOpen(fn);
      for (const v of fn.vars) if (this.harmless.has(v) && (v.addressed || fn.resumable || (isOpen && v.kind === VK.Param))) spoilt.add(v);
      for (const ins of fn.blocks.flatMap(b => b.ins.filter(each => each.races && !IDLE.includes(each.op)))) {
        for (const t of this.reach.targets(ins)) for (const [i, v] of t.params.entries()) if (this.harmless.has(v)) flows(ins.args.at(i) ?? v, v);
        const place = ins.place, v = ins.dst ?? (place?.isVar() === true && ins.op !== Op.Len ? place!.base : null);
        if (v === null || !this.harmless.has(v) || ins.op === Op.Zero || this.ownPins.has(ins)) continue;
        if (ins.op === Op.Mov || ins.op === Op.Conv) {
          flows(ins.a!, v);
        } else if ((ins.op !== Op.Addr && ins.op !== Op.Borrow) || v.type.elem !== place!.type || ((this.stepsApart(place!) >> place!.projs.length) & 1) === 0) {
          spoilt.add(v);
        } else if (place!.deref && this.harmless.has(place!.base)) {
          flows(place!.base, v);
        }
      }
    }
    for (const v of spoilt) to.get(v)?.forEach(w => void spoilt.add(w));
    for (const v of spoilt) this.harmless.delete(v);
  }

  private isPart(f: Field): boolean {
    return f.isPinned && this.lent.has(this.keyOfField(f)) && !(f.type.room > 0 && this.l.isRaw(f.type.elem!));
  }

  private readonly exposed = new Map<Type, boolean>();

  /** Others may have the address of something in it. */
  private isExposed(t: Type): boolean {
    if (t.kind !== TK.Struct && t.kind !== TK.Union) return t.room > 0 && this.isExposed(t.elem!);
    if (!this.exposed.has(t)) this.exposed.set(t, t.kind === TK.Union ? t.members.some(m => this.isExposed(m)) : this.exposes(t.cls!));
    return this.exposed.get(t)!;
  }

  private exposes(c: ClassInfo): boolean {
    return c.fields.some(f => this.isPart(f) || this.isExposed(f.type));
  }

  leadsApart(v: Var): boolean {
    return v.type.kind === TK.Class ? !this.hasObjects(v.type.cls!) : v.type.kind === TK.Ref && (!this.hasValues(v.type.elem!) || this.harmless.has(v));
  }

  /** Bit `n`: the first `n` steps lead to what no other thread gets at. */
  private stepsApart(place: Place): i32 {
    if (place.projs.length > 29) return 0;
    let isApart = place.deref ? this.leadsApart(place.base) : !place.base.isRaced, bits: i32 = +isApart;
    for (const [i, s] of place.projs.entries()) {
      if (s.kind === PK.Field) isApart &&= (i === 0 || s.from.kind === TK.Struct) && !this.isPart(s.field!);
      else isApart = (s.from.room === 0 || isApart) && !this.hasRows(s.type);
      bits |= +isApart << (i + 1);
    }
    return bits;
  }

  private isApart(ins: Ins): boolean {
    if (ins.op === Op.New) return !this.hasObjects(ins.dst!.type.cls!) && !this.exposes(ins.dst!.type.cls!);
    const makes = (t: Type): boolean => t.kind === TK.Box || (t.isPinned() && ins.a!.type === t.elem);
    if (ins.op === Op.Conv) return this.ownBoxes.has(ins) || [ins.dst!.type, ...ins.dst!.type.members].every(t => !makes(t) || !(this.hasValues(t.elem!) || this.isExposed(t.elem!)));
    if (ins.op !== Op.Prim || !OF_ROWS.has(ins.name) || this.hasRows(ins.ty!) || this.isExposed(ins.ty!)) return false;
    return ins.args.every(a => a.type.kind !== TK.Ref || a.type === ins.ty || this.leadsApart(a));
  }

  private readonly tells: boolean = getenv("DOUGH_DUMP") === ":shared";

  private tell(fn: Fn, ins: Ins): void {
    const place = ins.place, bits = place === null || ins.op === Op.Addr ? -1 : this.stepsApart(place);
    if (place === null || ((bits >> place.projs.length) & 1) !== 0 || place.type.kind <= TK.Simd) return;
    let at = place.projs.length;
    while (at > 0 && ((bits >> (at - 1)) & 1) === 0 && place.projs[at - 1].kind === PK.Field) at--;
    console.error("raced\t" + fn.name + "\t" + (at === 0 ? place.base.type : place.projs[at - 1].kind === PK.Field ? place.projs[at - 1].type : place.projs[at - 1].from).toString().slice(0, 60));
  }

  /** For the audit: others can get at something in a cell for a `t`, whoever it is for. */
  isVisited(t: Type): boolean {
    const isOpen = (f: Field): boolean => (f.isPinned && this.lent.has(this.keyOfField(f))) || (f.isTail && this.hasRows(f.type.elem!)) || (f.type.kind !== TK.Class && this.isVisited(f.type));
    if (t.room > 0) return t.elem!.kind !== TK.Class && this.isVisited(t.elem!);
    return t.kind === TK.Class || t.kind === TK.Struct ? t.cls!.fields.some(isOpen) : t.members.some(m => m.kind === TK.Struct && this.isVisited(m));
  }

  readonly apart: Gc<Set<Ins>> = new Set<Ins>();

  mark(fn: Fn): void {
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (!ins.races) continue;
        if (this.tells && !b.cold && !fn.cold) this.tell(fn, ins);
        if (ins.place === null && this.isApart(ins)) this.apart.add(ins);
        if (ins.place === null) ins.races = !this.apart.has(ins);
        else ins.place.apart = this.stepsApart(ins.place) & ~(+this.isExposed(ins.place.type) << ins.place.projs.length);
      }
    }
  }
}
