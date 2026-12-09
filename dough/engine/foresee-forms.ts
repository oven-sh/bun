"use dough";
"use on demand";
import { Code, Op, opAt, textOfKey } from "./index.ts";
import type { Key } from "./index.ts";

/** By operand. w: is written, r: read, m: both, p: it and the next are read, s: the first of as many as the next says, j: a position, -: something else. */
const forms: string[] = [];
for (let op = 0; op <= Op.Profile; op++) forms.push("");

function say(form: string, ops: Op[]): void {
  for (const op of ops) forms[op] = form;
}

function sayOfRange(form: string, first: Op, last: Op): void {
  for (let op: int = first; op <= last; op++) forms[op] = form;
}

sayOfRange("w", Op.LoadK, Op.GetScoped);
sayOfRange("wrr", Op.Add, Op.Xor);
sayOfRange("wr", Op.AddI, Op.OrI);
sayOfRange("wr", Op.Neg, Op.TypeOf);
sayOfRange("wrr", Op.Lt, Op.In);
sayOfRange("rj", Op.JTrue, Op.JNeNull);
sayOfRange("rrj", Op.JLt, Op.JStrictNe);
sayOfRange("r-j", Op.JLtI, Op.JNotTypeOf);
say("w", [Op.GetScopedWide, Op.SaveScope, Op.GetGlobal, Op.HasGlobal, Op.GetImport, Op.Resolve, Op.GetAdded, Op.HolderOfAdded, Op.DeleteName, Op.NewPrivateName, Op.NewObject]);
say("w", [Op.CopyArray, Op.NewClosure, Op.NewRegExp, Op.Template, Op.Arguments, Op.MappedArguments, Op.Rest, Op.Async, Op.NewDisposer, Op.ImportMeta]);
say("r", [Op.CheckTDZ, Op.SetScopedWide, Op.RestoreScope, Op.Switch, Op.ArrayHole, Op.BindThis, Op.Return, Op.Throw, Op.RequireCoercible, Op.RequireObject, Op.IterSetDone]);
say("m", [Op.DerefImport, Op.Inc, Op.Dec, Op.RestArray, Op.ArgumentsObject, Op.IterExpose]);
say("p", [Op.IterClose, Op.IterCloseQuietly]);
say("-r", [Op.SetScoped0, Op.PushWith, Op.SetGlobal, Op.InitGlobalLexical, Op.SetVar]);
say("--r", [Op.SetScoped, Op.Changes]);
say("wr", [Op.Mov, Op.GetResolved, Op.ThisOfResolved, Op.StrictEqI, Op.StrictNeI, Op.GetProp, Op.GetLength, Op.SuperHome, Op.SuperBase, Op.RestLength, Op.ArgumentCount]);
say("wr", [Op.ForIn, Op.GetIter, Op.GetAsyncIter, Op.PatternIter, Op.IterStep, Op.IterRest, Op.IterParts, Op.IterDone, Op.Yield, Op.Await, Op.YieldResult, Op.GetMethod, Op.DisposeMethod, Op.Delegates]);
say("rr", [Op.ArrayPush, Op.ArraySpread, Op.SetProtoOf, Op.SetName, Op.SetHome, Op.SetFields, Op.InitFields, Op.Fulfil, Op.Fail, Op.AddDisposable]);
say("r-r", [Op.SetResolved, Op.SetProp, Op.InitProp, Op.DefineProp]);
say("wrr", [Op.StepInner, Op.GetElem, Op.Delete, Op.RestAt, Op.ArgumentAt, Op.DerivedResult, Op.ImportCall]);
say("rrr", [Op.SetElem, Op.InitElem, Op.DefineMethod]);
say("wr-r", [Op.PrivateIn, Op.GetKeyed, Op.GetPrivate, Op.GetSuperProp]);
say("r-rr", [Op.SetKeyed, Op.InitKeyed, Op.SetPrivate, Op.AddPrivate]);
say("wrrr", [Op.GetSuper, Op.CallSpread, Op.CallEval, Op.NewSpread]);
say("rrrr", [Op.SetSuper]);
say("wrrrr", [Op.SliceArguments, Op.CallForward, Op.ForwardRest]);
say("ws", [Op.Join, Op.NewArray, Op.LiteralIter]);
say("ms", [Op.LiteralArray]);
say("rrs", [Op.CopyProps]);
say("p", [Op.NewClass]);
say("w-s", [Op.Decorate]);
say("w-rrr", [Op.Inner]);
say("wrs", [Op.Call, Op.New]);
say("wrrs", [Op.CallMethod, Op.CallTwin]);
say("wrrs-r", [Op.SuperCall]);
say("wrrp", [Op.CallApply]);
say("wrp", [Op.Wait]);
say("j", [Op.Jump]);
say("rrj", [Op.JInstanceOf, Op.JNotInstanceOf]);
say("r--j", [Op.JAnd, Op.JNotAnd]);
say("-rj", [Op.JNotRest]);
say("-j", [Op.JNotCount]);
say("r--", [Op.Pick]);
say("wrj", [Op.ForInNext, Op.IterNext]);
say("wr-j", [Op.IterNextPair]);

const OPERANDS_OF_INNER = "2321111231111111122222111211";

export function positionAt(code: Code, at: int): int {
  return code.ops[at] + code.ops[at + 1] * 65536;
}

export function hasForm(op: Op): boolean {
  return forms[op] !== "";
}

export function writesFirst(op: Op): boolean {
  return forms[op].startsWith("w") || forms[op].startsWith("m");
}

export function registersRead(code: Code, pc: int): int[] {
  const op = opAt(code, pc);
  const form = forms[op];
  const all: int[] = [];
  for (let k = 0; k < form.length; k++) {
    const r = code.ops[pc + 1 + k];
    if (form[k] === "r" || form[k] === "m" || form[k] === "p") all.push(r);
    if (form[k] === "p") all.push(r + 1);
    if (form[k] === "s") for (let i = 0; i < code.ops[pc + 2 + k]; i++) all.push(r + i);
  }
  if (op === Op.NewClass && code.ops[pc + 4] !== 0) all.push(code.ops[pc + 2]);
  if (op === Op.NewClass && code.ops[pc + 3] !== 0xffff) all.push(code.ops[pc + 3]);
  if (op === Op.Inner) all.length = OPERANDS_OF_INNER.charCodeAt(code.ops[pc + 2]) - 48;
  return op === Op.NewClass ? all.slice(1) : all;
}

export function isRegister(op: Op, k: int): boolean {
  return k > forms[op].length || !"-j".includes(forms[op][k - 1]);
}

/** Besides the first operand. */
export function othersWritten(code: Code, pc: int): int[] {
  const op = opAt(code, pc);
  const a = code.ops[pc + 1];
  if (op === Op.NewClass) return [a, a + 1];
  if (op === Op.IterNextPair || op === Op.PatternIter || op === Op.LiteralIter || op === Op.IterParts || op === Op.Async) return [a + 1];
  if (op === Op.IterStep) return [code.ops[pc + 2] + 1];
  if (op === Op.IterRest || op === Op.RestAt) return [code.ops[pc + 2]];
  if (op === Op.SuperCall) return [code.ops[pc + 6]];
  return op === Op.SliceArguments || op === Op.CallForward || op === Op.ForwardRest ? [code.ops[pc + 5]] : [];
}

/** What is done with a value. To pass it on says nothing. */
export const enum Use {
  /** To 32 bits. */
  Cuts = 1,
  Computes = 2,
  Tests = 4,
  Other = 8,
  Counts = 16,
  /** Numbers or texts. */
  Adds = 32,
}

const FURTHEST = 400;

export function isNumeric(use: int): boolean {
  return (use & (Use.Cuts | Use.Computes | Use.Counts)) !== 0 && (use & Use.Other) === 0;
}

export const THIS = -2;

/** An expression that yields the same every time, for a while. */
export class Path {
  constructor(
    readonly text: string,
    /** If that is all, or else -1. */
    readonly register: int,
    /** The registers that it depends on. */
    readonly from: int[],
    readonly key: Key | null,
  ) {}
}

/** The lie of the land. */
export class Terrain {
  /** By position: that of the next instruction. */
  readonly after: Int32Array;
  /** By position: where the innermost loop around it starts, or -1. By that: where it ends. */
  readonly loop: Int32Array;
  readonly ends = new Map<int, int>();
  readonly isTarget: Uint8Array;
  /** All ways from there end with a `throw`. */
  readonly isDoomed: Uint8Array;
  private readonly uses = new Map<int, int>();

  /** The parameters that say which property is meant, or are compared with names. */
  readonly naming = new Set<int>();

  /** The parameter that says which property is assigned, or -1. */
  assigned = -1;
  /** The parameter that is called, or -1. */
  called = -1;

  /** By position: how to get at what it reads first, and at what it yields. */
  readonly source = new Map<int, Path>();
  readonly yielded = new Map<int, Path>();

  private findPaths(): void {
    const code = this.code;
    const known = new Map<string, Path>();
    const holds = new Map<int, Path>();
    const path = (text: string, register: int, from: int[], key: Key | null): Path => {
      if (!known.has(text)) known.set(text, new Path(text, register, from.slice(), key));
      return known.get(text)!;
    };
    const inRegister = (r: int): Path => holds.get(r) ?? path("r" + r, r, [r], null);
    const property = (r: int, cache: int): Path => path(inRegister(r).text + "." + textOfKey(code.caches[cache].key), -1, inRegister(r).from, code.caches[cache].key);
    for (const pc of code.starts) {
      if (this.isTarget[pc] !== 0) holds.clear();
      const op = opAt(code, pc);
      if (op === Op.SetProp) this.yielded.set(pc, property(code.ops[pc + 1], code.ops[pc + 2]));
      if (op === Op.SetProp) this.source.set(pc * 8, inRegister(code.ops[pc + 1]));
      if (!writesFirst(op)) continue;
      const reads = this.reads(pc);
      const [a, b, c] = [code.ops[pc + 1], code.ops[pc + 2], code.ops[pc + 3]];
      let made: Path | null = null;
      if (op === Op.Mov) made = inRegister(b);
      if (op === Op.This || op === Op.StrictThis) made = path("this", THIS, [], null);
      if (op === Op.GetScoped0 || op === Op.GetScoped1 || op === Op.GetScoped) made = path("s" + op + ":" + b + ":" + (op === Op.GetScoped ? c : 0), -1, [], null);
      if (op === Op.GetProp) made = property(b, c);
      if (op === Op.GetElem) made = path(inRegister(b).text + "[" + inRegister(c).text + "]", -1, [...inRegister(b).from, ...inRegister(c).from], null);
      for (let k = 0; k < Math.min(reads.length, 7); k++) this.source.set(pc * 8 + k, inRegister(reads[k]));
      if (made !== null && made.register === -1) this.yielded.set(pc, made);
      for (const r of [a, ...othersWritten(code, pc)]) {
        holds.delete(r);
        for (const [other, p] of holds) if (p.from.includes(r)) holds.delete(other);
      }
      if (made !== null && !made.from.includes(a) && made.text.length < 80) holds.set(a, made);
    }
  }

  /** The parameter with a property that decides what happens to it, or -1. */
  sorted = -1;

  private findSorted(): void {
    const code = this.code;
    const tags = new Map<int, int>();
    for (const pc of code.starts) {
      const op = opAt(code, pc);
      const key = tags.get(code.ops[pc + (op === Op.GetElem ? 3 : 1)]);
      if (key !== undefined && (op === Op.GetElem || op === Op.JStrictEqK || op === Op.JStrictNeK || op === Op.Switch)) return void (this.sorted = key);
      if (op >= Op.Eq && op <= Op.StrictNe && tags.has(code.ops[pc + 2])) return void (this.sorted = tags.get(code.ops[pc + 2])!);
      if (!writesFirst(op)) continue;
      const from = code.ops[pc + 2];
      if (op === Op.GetProp && from < code.parameters) tags.set(code.ops[pc + 1], from);
      else if ((op === Op.Mov || op === Op.ToKey) && tags.has(from)) tags.set(code.ops[pc + 1], tags.get(from)!);
      else tags.delete(code.ops[pc + 1]);
    }
  }

  /** The first thing that it does is to look whether it has already done what it is there for. */
  remembers = false;

  private findRemembering(): void {
    const code = this.code;
    const from = new Map<int, string>();
    let tested = "";
    for (let i = 0; i < code.starts.length && (tested !== "" || i < 8); i++) {
      const pc = code.starts[i];
      const op = opAt(code, pc);
      if (pc + 3 >= code.ops.length) return;
      const [a, b, c] = [code.ops[pc + 1], code.ops[pc + 2], code.ops[pc + 3]];
      if (op === Op.GetScoped0 || op === Op.GetScoped1 || op === Op.GetScoped) from.set(a, op === Op.GetScoped ? b + ":" + c : (op === Op.GetScoped0 ? "0:" : "1:") + b);
      else if ((op === Op.GetElem || op === Op.GetProp) && from.has(b)) from.set(a, from.get(b) + ".");
      else if (tested === "" && ((op >= Op.JTrue && op <= Op.JNeNull) || (op >= Op.JEq && op <= Op.JStrictNe))) tested = from.get(a) ?? "-";
      else if (op === Op.SetScoped0 || op === Op.SetScoped) this.remembers ||= tested === (op === Op.SetScoped ? a + ":" + b : "0:" + a);
      else if (op === Op.SetElem || op === Op.SetProp) this.remembers ||= tested === from.get(a) + ".";
      else if (tested === "" && op >= Op.Call && op <= Op.SuperCall) return;
      else if (writesFirst(op)) from.delete(a);
    }
  }

  /** It adds to an array that has just been made empty. */
  isFirstPart(pc: int): boolean {
    const { ops, starts } = this.code;
    const made = starts.findLast(at => at < pc && ops[at + 1] === ops[pc + 1]);
    return made !== undefined && opAt(this.code, made) === Op.NewArray && ops[made + 3] === 0;
  }

  /** How large an index that is counted up is at the least. */
  leastIndex(pc: int, register: int): int {
    const { ops, starts } = this.code;
    const before = starts.at(starts.indexOf(pc >>> 0) - 1) ?? 0;
    const isSum = opAt(this.code, before) === Op.AddI && ops[before + 1] === register;
    const counter = isSum ? ops[before + 2] : register;
    const first = starts.findLast(at => at < this.loop[pc] && writesFirst(opAt(this.code, at)) && ops[at + 1] === counter);
    const from = first !== undefined && opAt(this.code, first) === Op.LoadI ? ops[first + 2] : 0;
    return Math.min(from + (isSum ? ops[before + 3] : 0), 16) & 15;
  }

  /** The places of arguments whose type matters to it, or to what it hands them on to. */
  readonly discerned = new Set<int>();
  lists = false;
  listsItself = false;

  /** The first thing that a loop does is to read the name of the property that it assigns. */
  copiesByName(pc: int): boolean {
    const code = this.code;
    const loop = this.loop[pc];
    const end = this.ends.get(loop)!;
    const within = code.starts.filter(at => at >= loop && at <= end);
    if (within.length > 120 || opAt(code, end) === Op.Jump || within.some(at => at < pc && opAt(code, at) !== Op.Mov && opAt(code, at) !== Op.GetScoped0 && opAt(code, at) !== Op.CheckTDZ)) return false;
    return within.some(at => opAt(code, at) === Op.SetElem && code.ops[at + 2] === code.ops[pc + 1]);
  }

  /** The names of its properties are gone through. */
  private findListed(): void {
    const code = this.code;
    const copies = new Map<int, int>();
    let lister = -1;
    for (const pc of code.starts) {
      const op = opAt(code, pc);
      const read = registersRead(code, pc);
      const listed = op === Op.ForIn ? read[0] : op === Op.CallMethod && read[0] === lister && read.length === 3 ? read[2] : -1;
      if (copies.get(listed) === -1) return void (this.lists = this.listsItself = true);
      this.lists = listed >= 0 && (copies.get(listed) ?? listed) < code.parameters;
      if (this.lists) return void (this.sorted = copies.get(listed) ?? listed);
      if (op === Op.GetProp && code.caches[code.ops[pc + 3]].key === "keys") lister = code.ops[pc + 1];
      if (op === Op.Mov) copies.set(code.ops[pc + 1], copies.get(code.ops[pc + 2]) ?? code.ops[pc + 2]);
      else if (op === Op.This || op === Op.StrictThis) copies.set(code.ops[pc + 1], -1);
      else if (writesFirst(op)) copies.delete(code.ops[pc + 1]);
    }
  }

  constructor(readonly code: Code) {
    const { starts } = code;
    if (starts.length < 200) this.findListed();
    if (!code.isResumable) this.findRemembering();
    if (starts.length < 64 && !this.lists) this.findSorted();
    const copies = new Map<int, int>();
    for (const pc of starts) {
      const op = opAt(code, pc);
      const named = code.ops[pc + (op === Op.GetElem ? 3 : op === Op.SetElem || op === Op.In ? 2 : 1)];
      const r = copies.get(named) ?? named;
      if (op === Op.Mov) copies.set(named, code.ops[pc + 2]);
      else if (writesFirst(op)) copies.delete(code.ops[pc + 1]);
      if (op === Op.SetElem && r < code.parameters && starts.length < 64) this.assigned = r;
      if ((op === Op.JTypeOf || op === Op.JNotTypeOf) && r < code.parameters) this.discerned.add(r + 1);
      const callee = op === Op.Call || op === Op.CallMethod ? code.ops[pc + 2] : op === Op.GetProp && ["call", "apply"].includes(code.caches[code.ops[pc + 3]].key as string) ? code.ops[pc + 2] : 0xffff;
      if ((copies.get(callee) ?? callee) < code.parameters && starts.length < 100 && this.called < 0) this.called = copies.get(callee) ?? callee;
      if (op === Op.SetProp && registersRead(code, pc)[1] < code.parameters) this.naming.add(registersRead(code, pc)[1]);
      if (starts.length < 16 && (op === Op.CallMethod || op === Op.Call)) for (let p = 0; p < code.parameters; p++) this.naming.add(p);
      if (r < code.parameters && (op === Op.GetElem || op === Op.SetElem || op === Op.In || op === Op.JStrictEqK || op === Op.JStrictNeK)) this.naming.add(r);
    }
    this.after = new Int32Array(code.ops.length);
    this.loop = new Int32Array(code.ops.length);
    this.loop.fill(-1);
    this.isTarget = new Uint8Array(code.ops.length);
    this.isDoomed = new Uint8Array(code.ops.length);
    for (let i = 0; i < starts.length; i++) this.after[starts[i]] = i + 1 < starts.length ? starts[i + 1] : -1;
    for (const pc of starts) {
      for (const to of this.targets(pc)) {
        this.isTarget[to] = 1;
        if (to <= pc) this.ends.set(to, pc);
      }
    }
    for (let i = 2; i < code.handlers.length; i += 4) this.isTarget[code.handlers[i]] = 1;
    this.findPaths();
    const open: int[] = [];
    for (const pc of starts) {
      while (open.length > 0 && this.ends.get(open.at(-1)!)! < pc) open.pop();
      if (this.ends.has(pc)) open.push(pc);
      this.loop[pc] = open.at(-1) ?? -1;
    }
    for (let i = starts.length - 1; i >= 0; i--) {
      const op = opAt(code, starts[i]);
      const next = this.findSuccessors(starts[i]);
      this.isDoomed[starts[i]] = op === Op.Throw || op === Op.ThrowError || (next.length > 0 && next.every(to => to > starts[i] && this.isDoomed[to] !== 0)) ? 1 : 0;
    }
  }

  /** What is thrown there gets to a `catch`. */
  catches(pc: int): boolean {
    const { handlers, ops } = this.code;
    for (let i = 0; i < handlers.length; i += 4) {
      const next = this.after[handlers[i + 2]];
      const isFinally = next >= 0 && opAt(this.code, next) === Op.LoadI && ops[next + 1] + 1 === handlers[i + 3];
      if (pc >= handlers[i] && pc < handlers[i + 1] && next >= 0 && this.isDoomed[next] === 0 && !isFinally && opAt(this.code, handlers[i + 2]) !== Op.Fail) return true;
    }
    return false;
  }

  /** All that the loop around does with the register is to add to it. */
  accumulates(pc: int): boolean {
    const r = this.code.ops[pc + 1];
    const loop = this.loop[pc];
    if (loop < 0 || r >= this.code.locals || this.code.ops[pc + 2] !== r) return false;
    return this.code.starts.every(at => !this.isIn(at, loop) || !registersRead(this.code, at).includes(r) || (opAt(this.code, at) === Op.Add && this.code.ops[at + 1] === r));
  }

  /** The calls whose result `yield*` goes through. */
  get delegated(): Gc<Set<int>> {
    if (this.calls !== null) return this.calls;
    const all = new Set<int>();
    let waits = false;
    for (const pc of this.code.starts) {
      const op = opAt(this.code, pc);
      const isCall = (op >= Op.Call && op <= Op.CallApply) || op === Op.CallTwin;
      if (waits && isCall) all.add(pc);
      waits = op === Op.Delegates || (waits && !isCall);
    }
    return (this.calls = all);
  }

  private calls: Gc<Set<int>> | null = null;

  targets(pc: int): int[] {
    const code = this.code;
    const op = opAt(code, pc);
    if (op === Op.GetAdded) return [pc + code.ops[pc + 4]];
    if (op === Op.IterNext || op === Op.StepInner) return [positionAt(code, pc + (op === Op.IterNext ? 3 : 4)), positionAt(code, pc + (op === Op.IterNext ? 5 : 6))];
    if (op === Op.NextDisposable) return [positionAt(code, pc + 3)];
    const all: int[] = [];
    if (op === Op.Switch) for (let i = 0; i <= code.ops[pc + 3]; i++) all.push(positionAt(code, pc + 4 + 2 * i));
    const at = forms[op].indexOf("j");
    if (at >= 0) all.push(positionAt(code, pc + 1 + at));
    return all;
  }

  private findSuccessors(pc: int): int[] {
    const op = opAt(this.code, pc);
    if ((op >= Op.Return && op <= Op.ThrowError) || op === Op.Fulfil || op === Op.Fail) return [];
    const all = [...new Set<int>(this.targets(pc))];
    if (op !== Op.Jump && op !== Op.Switch && this.after[pc] >= 0 && !all.includes(this.after[pc])) all.push(this.after[pc]);
    return all;
  }

  private readonly read = new Map<int, Gc<int[]>>();

  reads(pc: int): Gc<int[]> {
    if (!this.read.has(pc)) this.read.set(pc, registersRead(this.code, pc));
    return this.read.get(pc)!;
  }

  private readonly next = new Map<int, Gc<int[]>>();

  successors(pc: int): Gc<int[]> {
    if (!this.next.has(pc)) this.next.set(pc, this.findSuccessors(pc));
    return this.next.get(pc)!;
  }

  /** Of the result of the instruction, or from -1 down of a parameter. */
  useOf(pc: int): int {
    if (this.uses.has(pc)) return this.uses.get(pc)!;
    this.uses.set(pc, 0);
    const r = pc < 0 ? -1 - pc : this.code.ops[pc + 1];
    const seen = new Set<int>(pc < 0 ? [0] : this.successors(pc));
    let use = 0;
    for (const at of seen) {
      const reads = registersRead(this.code, at);
      for (let k = 0; k < reads.length; k++) if (reads[k] === r) use |= this.useBy(at, k);
      const isReplaced = (writesFirst(opAt(this.code, at)) && this.code.ops[at + 1] === r) || othersWritten(this.code, at).includes(r);
      if (!isReplaced && seen.size < FURTHEST) for (const to of this.successors(at)) seen.add(to);
    }
    this.uses.set(pc, use);
    return use;
  }

  /** Whether the result gets to such an operand, by way of copies and of what `passes` says. */
  private getsTo(pc: int, isWanted: (at: int, k: int) => boolean, passes: (op: Op) => boolean): boolean {
    let left = 4 * FURTHEST;
    const results = new Set<int>([pc]);
    for (const from of results) {
      const r = from < 0 ? -1 - from : this.code.ops[from + 1];
      const seen = new Set<int>(from < 0 ? [0] : this.successors(from));
      for (const at of seen) {
        if (--left < 0) return false;
        const op = opAt(this.code, at), reads = this.reads(at);
        if (reads.some((each, k) => each === r && isWanted(at, k))) return true;
        if (reads.includes(r) && (op === Op.Mov || passes(op))) results.add(at);
        if (!(writesFirst(op) && this.code.ops[at + 1] === r) && !othersWritten(this.code, at).includes(r)) for (const to of this.successors(at)) seen.add(to);
      }
    }
    return false;
  }

  private readonly indices = new Map<int, boolean>();

  /** The result says which element, or how many. */
  isIndex(pc: int): boolean {
    const looksUp = (at: int): boolean => opAt(this.code, at) === Op.CallMethod && ["charCodeAt", "charAt", "codePointAt"].includes(this.code.at.calleeNames.get(at) ?? "");
    const isPlace = (at: int, k: int): boolean => (k === 1 ? opAt(this.code, at) === Op.GetElem || opAt(this.code, at) === Op.SetElem : k === 2 && looksUp(at));
    if (!this.indices.has(pc)) this.indices.set(pc, this.getsTo(pc, isPlace, op => (op >= Op.Add && op <= Op.Mul) || (op >= Op.AddI && op <= Op.MulI) || op === Op.Inc || op === Op.Dec || op === Op.ToNumeric));
    return this.indices.get(pc)!;
  }

  private readonly reduced = new Map<int, boolean>();

  /** The result of a multiplication is taken apart, or multiplied again and again. */
  isReduced(pc: int): boolean {
    const reduces = (at: int, k: int): boolean => {
      const op = opAt(this.code, at);
      return op === Op.And || op === Op.AndI || op === Op.UShrI || (k === 0 && (op === Op.UShr || ((op === Op.Div || op === Op.Mod) && !this.isSpelt(at, this.code.ops[at + 3]))));
    };
    const getsTo = (isWanted: (at: int, k: int) => boolean): boolean => this.getsTo(pc, isWanted, op => op === Op.Add || op === Op.Sub || op === Op.AddI || op === Op.SubI);
    const grows = (): boolean => getsTo(at => at === pc) && getsTo(at => at !== pc && opAt(this.code, at) === Op.Mul);
    if (!this.reduced.has(pc)) this.reduced.set(pc, (getsTo(reduces) || grows()) && !this.isIndex(pc));
    return this.reduced.get(pc)!;
  }

  lastWrite(pc: int, r: int): u32 | undefined {
    return this.code.starts.findLast(at => at < pc && writesFirst(opAt(this.code, at)) && this.code.ops[at + 1] === r);
  }

  private madeAt(pc: int, r: int): int {
    const set = this.lastWrite(pc, r);
    return set === undefined ? -1 : opAt(this.code, set) === Op.Mov ? this.madeAt(set, this.code.ops[set + 2]) : set;
  }

  /** `(x - x % k) / k` */
  dividesEvenly(pc: int): boolean {
    const ops = this.code.ops, less = this.madeAt(pc, ops[pc + 2]);
    const rest = less >= 0 && opAt(this.code, less) === Op.Sub ? this.madeAt(less, ops[less + 3]) : -1;
    if (rest < 0 || opAt(this.code, rest) !== Op.Mod) return false;
    const [k, m] = [this.madeAt(pc, ops[pc + 3]), this.madeAt(rest, ops[rest + 3])];
    if (k === m) return k >= 0 || ops[pc + 3] === ops[rest + 3];
    return k >= 0 && m >= 0 && opAt(this.code, k) <= Op.GetScoped1 && opAt(this.code, k) === opAt(this.code, m) && ops[k + 2] === ops[m + 2];
  }

  /** A property has been put in the register. */
  isSetting(pc: int, r: int): boolean {
    const set = this.lastWrite(pc, r);
    return set !== undefined && opAt(this.code, set) === Op.GetProp;
  }

  /** A few of the bits of something have been put in the register. */
  isPiece(pc: int, r: int): boolean {
    const { ops, starts } = this.code;
    const set = this.lastWrite(pc, r);
    const op = set === undefined ? Op.Jump : opAt(this.code, set);
    if (op === Op.Mov) return this.isPiece(set!, ops[set! + 2]);
    if (op !== Op.And) return op === Op.AndI || ((op === Op.ShrI || op === Op.UShrI) && ops[set! + 3] >= 8);
    const mask = starts.findLast(at => at < set!)!;
    return (opAt(this.code, mask) === Op.LoadK && (this.code.constants[ops[mask + 2]] as number) < 65536) || opAt(this.code, mask) === Op.LoadI;
  }

  /** Something is multiplied or divided by the result. */
  scales(pc: int): boolean {
    return !this.isIndex(pc) && this.getsTo(pc, at => opAt(this.code, at) === Op.Mul || opAt(this.code, at) === Op.Div, op => op === Op.Add || op === Op.Sub);
  }

  /** The last argument. */
  endsNegated(pc: int): boolean {
    const before = this.code.starts.findLast(at => at < pc);
    return before !== undefined && opAt(this.code, before) === Op.Neg;
  }

  /** Whether it is even is asked of the result. */
  isCounted(pc: int): boolean {
    const isCompared = (at: int): boolean => [Op.StrictEqI, Op.StrictNeI, Op.JStrictEqI, Op.JStrictNeI, Op.JTrue, Op.JFalse, Op.JEq, Op.JNe].includes(opAt(this.code, this.after[at]));
    return this.getsTo(pc, (at, k) => k === 0 && opAt(this.code, at) === Op.Mod && isCompared(at), () => false);
  }

  private useBy(pc: int, k: int): int {
    const op = opAt(this.code, pc);
    const isIn = (first: Op, last: Op): boolean => op >= first && op <= last;
    if (op === Op.Mov || op === Op.CheckTDZ) return op === Op.Mov ? this.useOf(pc) : 0;
    if (op === Op.Add || op === Op.AddI) return isNumeric(this.useOf(pc)) ? Use.Computes : Use.Adds;
    if (isIn(Op.Shl, Op.Xor) || isIn(Op.ShlI, Op.OrI) || op === Op.BitNot || isIn(Op.JAnd, Op.JNotAnd)) return Use.Cuts;
    if (op === Op.Inc || op === Op.Dec || op === Op.ToNumeric) return Use.Counts;
    if (isIn(Op.Sub, Op.Neg) || isIn(Op.JLtI, Op.JNGeI)) return Use.Computes;
    if (op === Op.GetElem && k === 1) return 0;
    if (isIn(Op.Lt, Op.Ge) || isIn(Op.JLt, Op.JNGe) || isIn(Op.SetScoped0, Op.SetScopedWide) || op === Op.Changes || op === Op.Tail) return 0;
    if (op === Op.Return || op === Op.SetGlobal || op === Op.NewArray || op === Op.ToKey || op === Op.ToText) return 0;
    if (op === Op.Not || isIn(Op.Eq, Op.StrictNe) || isIn(Op.StrictEqI, Op.JNeNull) || isIn(Op.JEq, Op.JStrictNe) || isIn(Op.JStrictEqI, Op.JStrictNeI)) return Use.Tests;
    if (isIn(Op.SetProp, Op.InitElem) || op === Op.ArrayPush || op === Op.Call || op === Op.New) return k === 0 ? Use.Other : 0;
    return op === Op.CallMethod && k > 1 ? 0 : Use.Other;
  }

  /** Of the loop that starts there, if it counts from one constant to another. Otherwise -1. */
  roundsOf(loop: int): int {
    const { ops, starts } = this.code;
    const end = this.ends.get(loop)!, test = opAt(this.code, end);
    const signed = (at: int): int => (ops[at] << 16) >> 16;
    const [first, last] = [starts.indexOf(loop as u32), starts.indexOf(end as u32)];
    const held = opAt(this.code, starts[last - 1]) === Op.LoadI ? ops[starts[last - 1] + 1] : -1;
    const isPlain = test >= Op.JLtI && test <= Op.JGeI, isTurned = !isPlain && ops[end + 1] === held;
    if (first < 2 || !(isPlain || (test >= Op.JLt && test <= Op.JGe && (isTurned || ops[end + 2] === held)))) return -1;
    const counter = ops[end + (isTurned ? 2 : 1)], limit = signed(isPlain ? end + 2 : starts[last - 1] + 2);
    const how = (test - (isPlain ? Op.JLtI : Op.JLt)) ^ (isTurned ? 2 : 0);
    const sets = (pc: int): boolean => (writesFirst(opAt(this.code, pc)) && ops[pc + 1] === counter) || othersWritten(this.code, pc).includes(counter);
    const steps = starts.slice(first, last).filter(sets);
    let start = first - 2;
    while (start > 0 && !sets(starts[start]) && this.isTarget[starts[start]] === 0) start--;
    if (steps.length !== 1 || opAt(this.code, starts[first - 1]) !== Op.Jump || !sets(starts[start]) || opAt(this.code, starts[start]) !== Op.LoadI) return -1;
    const by = opAt(this.code, steps[0]), isOwn = ops[steps[0] + 2] === counter;
    const step = by === Op.Inc ? 1 : by === Op.Dec ? -1 : by === Op.AddI && isOwn ? signed(steps[0] + 3) : by === Op.SubI && isOwn ? 0 - signed(steps[0] + 3) : 0;
    if (step === 0 || step > 0 !== how < 2) return -1;
    const way = (limit - signed(starts[start] + 2)) * Math.sign(step) + (how & 1);
    return Math.max(Math.ceil(way / Math.abs(step)), 0) | 0;
  }

  private readonly detours = new Map<number, boolean>();

  /** Of the instructions that have been seen to choose. */
  private readonly ways = new Map<int, Gc<int[]>>();

  noteWay(from: int, to: int): void {
    if (!this.ways.has(from)) this.ways.set(from, this.successors(from).length > 1 ? [] : this.successors(from).slice());
    if (this.ways.get(from)!.includes(to)) return;
    this.ways.get(from)!.push(to);
    this.detours.clear();
  }

  /** On some way from `from` to a `return`. */
  canBeAvoided(pc: int, from: int): boolean {
    const key = pc * 2 ** 24 + from;
    if (this.detours.has(key)) return this.detours.get(key)!;
    const seen = new Set<int>([from]);
    let returns = false;
    for (const at of seen) {
      if (at === pc || this.isDoomed[at] !== 0) continue;
      returns ||= this.successors(at).length === 0;
      for (const to of (this.ways.get(at) ?? this.successors(at)).slice()) seen.add(to);
    }
    this.detours.set(key, returns);
    return returns;
  }

  /** The loop that starts there is entered at its condition, which does more than compare two numbers. */
  searches(loop: int): boolean {
    const { starts } = this.code, end = this.ends.get(loop)!;
    if (loop < 3 || !starts.includes((loop - 3) as u32) || opAt(this.code, loop - 3) !== Op.Jump) return false;
    const compares = (op: Op): boolean => (op >= Op.JLt && op <= Op.JGe) || (op >= Op.JLtI && op <= Op.JGeI);
    return !compares(opAt(this.code, end)) || starts.some(pc => pc >= this.targets(loop - 3)[0] && pc < end && this.targets(pc).length > 0);
  }

  /** The register has been given a number that is written in the program. */
  isSpelt(pc: int, r: int): boolean {
    const set = this.lastWrite(pc, r);
    if (set === undefined || r < this.code.locals || opAt(this.code, set) !== Op.LoadI) return false;
    const end = [...this.ends].reduce<int>((last, [from, to]) => (from > set && from <= pc && to > last ? to : last), -1);
    return !this.code.starts.some(at => at > pc && at <= end && writesFirst(opAt(this.code, at)) && this.code.ops[at + 1] === r);
  }

  /** In the loop around `pc`. */
  goesDown(pc: int, r: int): boolean {
    const { ops, starts } = this.code, loop = this.loop[pc];
    const inside = loop < 0 ? [] : starts.filter(at => this.isIn(at, loop));
    const names = [r, ...inside.filter(at => opAt(this.code, at) === Op.Mov && ops[at + 1] === r).map<int>(at => ops[at + 2])];
    return inside.some(at => (opAt(this.code, at) === Op.Dec || opAt(this.code, at) === Op.SubI) && names.includes(ops[at + 1]));
  }

  isIn(pc: int, loop: int): boolean {
    return pc >= loop && pc <= this.ends.get(loop)!;
  }

  /** Where the loop around the one that starts there starts. */
  around(loop: int): int {
    let found = -1;
    for (const [start, end] of this.ends) if (start < loop && end >= this.ends.get(loop)! && start > found) found = start;
    return found;
  }
}

const terrains = new Map<Code, Terrain>();

export function terrainOf(code: Code): Terrain {
  if (!terrains.has(code)) terrains.set(code, new Terrain(code));
  return terrains.get(code)!;
}
