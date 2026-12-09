"use dough";
"use on demand";
// The instructions of a function, and behind them those of small functions that it calls, which use its registers.
import { fixed, isSameWord } from "dough";
import { AT_FIRST, Cache, Closure, Code, countedCall, dependOnProtos, hasNotRun, Import, IN_COPY, interpret, isCallable, NO_CACHE, noteKnowing, noteSlots, Op, opAt, realm, Scope, throughGate } from "./index.ts";
import type { JS } from "./index.ts";

/** By operand. w: a register that is written, r: another one, k: a constant, c: a cache, s: one that can be shared, j: a position. */
const shapes: string[] = [];
for (let op = 0; op < 256; op++) shapes.push("?");

function say(shape: string, ...ops: Op[]): void {
  for (const op of ops) shapes[op] = shape;
}

function sayOfRange(shape: string, first: Op, last: Op): void {
  for (let op: int = first; op <= last; op++) shapes[op] = shape;
}

sayOfRange("w", Op.LoadUndefined, Op.LoadTDZ);
sayOfRange("wrr", Op.Add, Op.Xor);
sayOfRange("wr-", Op.AddI, Op.OrI);
sayOfRange("wr", Op.Neg, Op.TypeOf);
sayOfRange("wrr", Op.Lt, Op.In);
sayOfRange("rj", Op.JTrue, Op.JNeNull);
sayOfRange("rrj", Op.JLt, Op.JStrictNe);
sayOfRange("r-j", Op.JLtI, Op.JStrictNeI);
sayOfRange("rkj", Op.JStrictEqK, Op.JNotTypeOf);
say("r", Op.Inc, Op.Dec, Op.RequireCoercible, Op.RequireObject, Op.ArrayHole, Op.DerefImport, Op.Return);
say("w", Op.This, Op.StrictThis, Op.Callee, Op.NewTarget);
say("", Op.ReturnUndefined, Op.Here);
say("wr", Op.Mov);
say("rr", Op.ArrayPush);
say("wk", Op.LoadK, Op.NewRegExp);
say("rk", Op.CheckTDZ);
say("w-", Op.LoadI, Op.GetScoped0, Op.GetScoped1, Op.GetImport);
say("w--", Op.NewObject, Op.GetScoped);
say("-r", Op.SetScoped0);
say("--r", Op.SetScoped, Op.Changes);
say("wr-", Op.StrictEqI, Op.StrictNeI, Op.Join);
say("wr--", Op.NewArray);
say("wk-", Op.CopyArray);
say("j", Op.Jump);
say("rrj", Op.JInstanceOf, Op.JNotInstanceOf);
say("r--j", Op.JAnd, Op.JNotAnd, Op.Switch);
say("wrc", Op.GetProp);
say("wrs", Op.GetLength);
say("rcr-", Op.SetProp);
say("rsr", Op.InitProp);
say("wrr", Op.GetElem);
say("rrr", Op.InitElem);
say("rrr-", Op.SetElem);
say("wrsr", Op.GetKeyed, Op.GetPrivate);
say("rsrr-", Op.SetKeyed);
say("rsrr", Op.SetPrivate);
say("ws-", Op.GetGlobal);
say("sr-", Op.SetGlobal);
say("wrr-", Op.Call);
say("wrrr-", Op.CallMethod);
say("wrr--", Op.New);
say("---", Op.Pick);
say("----", Op.Tail);
say("w--", Op.GetFrom);
say("--r", Op.SetFrom, Op.ChangesIn);
say("wr", Op.ThisOf);

export const enum Writes {
  Nothing,
  First,
  Anything,
}
export const writes = new Uint8Array(shapes.map<u8>(shape => (shape === "?" ? Writes.Anything : shape.startsWith("w") ? Writes.First : Writes.Nothing)));
for (const op of [Op.Inc, Op.Dec, Op.DerefImport, Op.NewClosure, Op.SaveScope]) writes[op] = Writes.First;
for (const op of [Op.PushScope, Op.PopScope]) writes[op] = Writes.Nothing;

const sizes = new Uint8Array(shapes.map<u8>(shape => (shape.length + shape.split("j").length) & 255));
/** One more than the number of the operand that is a position, or 0 */
const jumpsBy = new Uint8Array(shapes.map<u8>(shape => (shape.indexOf("j") + 1) & 255));
const isKnown = new Uint8Array(shapes.map<u8>(shape => (shape === "?" ? 0 : 1)));
const PADDING = 8;
const NO_THIS = 0x8000;
const MOST_UNITS = 60000;
const MOST_REGISTERS = 2000;
const DEEPEST = 3;

export class Body {
  /** From `start` on: the position in the function. */
  readonly origins: u16[] = [];
  isStale = false;

  constructor(
    readonly fn: Closure,
    /** Of the call. */
    readonly site: u32,
    readonly start: u32,
    readonly outer: Body | null,
    readonly level: u8,
    /** Of its registers, among those of the host */
    readonly first: u16,
  ) {}

  get end(): u32 {
    return (this.start + this.origins.length) >>> 0;
  }

  origin(at: u32): u32 {
    return this.origins[at - this.start];
  }
}

function copyOf(c: Cache, usedAt: u32): Cache {
  const it = new Cache(c.key);
  if (usedAt < 65536) it.usedAt = usedAt & 0xffff;
  it.isUsed = c.isUsed;
  it.column = c.column;
  if (c.isFull) noteSlots(c);
  [it.usual, it.second] = [c.usual, c.second];
  if (c.isFull) return it;
  it.findsIn(c.own, c.slot);
  it.knowsLike(c);
  if (c.isDependent) dependOnProtos(it);
  if (c.isListed) noteKnowing(it);
  it.more = c.more?.copy() ?? null;
  return it;
}

function joined<T extends Copy>(first: Fixed<T>, more: T[], zero: T, padding: int): Fixed<T> {
  const all = fixed<T>(first.length + more.length + padding, zero);
  for (let i = 0; i < first.length; i++) all[i] = first[i];
  for (let i = 0; i < more.length; i++) all[first.length + i] = more[i];
  return all;
}

export function above(scope: Scope | null, hops: int): Scope | null {
  for (; scope !== null && hops > 0; hops--) scope = scope.parent;
  return scope;
}

/** It may soon be of no more use, with all that it keeps alive. */
export function isMadeAnew(f: Closure): boolean {
  for (let scope: Scope | null = f.scope; scope !== null; scope = scope.parent) if (scope.info.made > 1) return true;
  return false;
}

const isReached = new Uint8Array(1024);
const isAimedAt = new Uint8Array(1024);
const work: u32[] = [];
const movedTo = new Uint16Array(1024);
const positionAt = (ops: Fixed<u16>, at: int): u32 => (ops[at] + ops[at + 1] * 65536) >>> 0;
/** What is still to be observed is left to the interpreter. */
const opIn = (code: Code, pc: u32): u16 => ((code.observed?.counts[pc] ?? AT_FIRST) < AT_FIRST ? Op.Profile : opAt(code, pc) & 255);
const canStay = (code: Code, pc: u32, op: u16): boolean => isKnown[op] !== 0 && !hasNotRun(code.ops, code.caches, code.lessons, pc, op);
const sizeAt = (code: Code, pc: u32, op: u16): int => sizes[op] + (op === Op.Switch ? 2 * code.ops[pc + 3] : 0);
const ends = (op: u16): boolean => op === Op.Return || op === Op.ReturnUndefined || op === Op.Jump || op === Op.Switch;

/** How many instructions can be reached, up to one more than `enough`, or -1 if that is not worth it. */
function survey(code: Code, enough: int): int {
  const ops = code.ops;
  for (let pc: u32 = 0, op = opIn(code, 0); jumpsBy[op] === 0 && !ends(op); op = opIn(code, (pc += sizes[op]))) {
    if (!canStay(code, pc, op)) return -1;
  }
  isReached.fill(0, 0, ops.length);
  isAimedAt.fill(0, 0, ops.length);
  work.length = 0;
  work.push(0);
  let count = 0;
  while (work.length > 0 && count <= enough) {
    const pc = work.pop()!;
    if (isReached[pc] !== 0) continue;
    isReached[pc] = 1;
    count++;
    if (opAt(code, pc) === Op.Loop) return -1;
    const op = opIn(code, pc);
    if (!canStay(code, pc, op)) continue;
    const end = pc + sizeAt(code, pc, op);
    if (!ends(op)) work.push(end >>> 0);
    for (let at = pc + jumpsBy[op]; jumpsBy[op] !== 0 && at < end; at += 2) {
      isAimedAt[positionAt(ops, at)] = 1;
      work.push(positionAt(ops, at));
    }
  }
  return count;
}

export class Text {
  ops: Fixed<u16>;
  constants: Fixed<JS>;
  caches: Fixed<Cache>;
  /** The size of the smallest that has been too large. */
  putOff: int = MOST_UNITS;
  private readonly units: u16[] = [];
  private readonly moreConstants: JS[] = [];
  private readonly moreCaches: Cache[] = [];
  private readonly bodies: Body[] = [];
  private readonly bySite = new Map<u32, Body>();
  /** What has been woven refers to them. */
  private readonly formerOps: Fixed<u16>[] = [];
  private readonly formerConstants: Fixed<JS>[] = [];
  private readonly formerCaches: Fixed<Cache>[] = [];

  constructor(readonly code: Code) {
    [this.ops, this.constants, this.caches] = [code.ops, code.constants, code.caches];
  }

  opAt(pc: u32): u16 {
    return pc < this.code.ops.length ? opAt(this.code, pc) & 255 : this.ops[pc];
  }

  bodyAt(at: u32): Body | null {
    if (at < this.code.ops.length || at >= IN_COPY) return null;
    return this.bodies.findLast(it => it.start <= at) ?? null;
  }

  bodyOf(site: u32): Body | null {
    return this.bySite.get(site) ?? null;
  }

  forgetHosts(): void {
    for (const it of this.bodies) it.fn.code.hosts = null;
  }

  noteHost(number: u32): void {
    for (const it of this.bodies) if (!it.isStale && it.fn.code.hosts?.at(-1) !== number) (it.fn.code.more().hosts ??= []).push(number);
  }

  /** What `Back` has stood for */
  restore(pc: u32): void {
    for (const ops of [this.ops, ...this.formerOps]) if (ops[pc] === Op.Back) ops[pc] = this.code.ops[pc];
  }

  /** Whether there are any. */
  forget(code: Code): boolean {
    const all = this.bodies.filter(it => it.fn.code === code && !it.isStale);
    for (const it of all) it.isStale = true;
    return all.length > 0;
  }

  refresh(): void {
    const code = this.code;
    if (this.units.length === 0) return;
    this.ops = joined<u16>(code.ops, this.units, 0, PADDING);
    for (let pc = 0; code.observed !== null && pc < code.ops.length; pc++) if (code.observed!.sizes[pc] !== 0 && (code.ops[pc] & 255) === Op.Profile) this.ops[pc] = Op.Back;
    this.constants = joined<JS>(code.constants, this.moreConstants, undefined, 0);
    this.caches = joined<Cache>(code.caches, this.moreCaches, NO_CACHE, 0);
  }

  get hasWaste(): boolean {
    return this.bodies.some(it => isMadeAnew(it.fn));
  }

  keepWorn(units: Fixed<u16>, constants: Fixed<JS>): void {
    this.formerOps.push(units);
    this.formerConstants.push(constants);
  }

  forgetFormer(): void {
    this.formerOps.length = this.formerConstants.length = this.formerCaches.length = 0;
  }

  keep(): void {
    this.formerOps.push(this.ops);
    this.formerConstants.push(this.constants);
    this.formerCaches.push(this.caches);
  }

  private constant(v: JS): u16 {
    const at = this.moreConstants.findLastIndex(it => isSameWord(it, v));
    return (this.code.constants.length + (at < 0 ? this.moreConstants.push(v) - 1 : at)) & 0xffff;
  }

  /** What is to run in place of the call at `site`, of `f` if that is known. */
  bodyFor(site: u32, f: JS, outer: Body | null, level: u8, most: int, mostEver: int): Body | null {
    const known = this.bySite.get(site);
    if (known !== undefined && !known.isStale && known.level === level && (known.fn === f || !isCallable(f))) return known;
    if (!(f instanceof Closure) || f.realm !== realm || f.code === this.code || isMadeAnew(f)) return null;
    const code = f.code;
    let depth = 0;
    for (let it = outer; it !== null; it = it.outer) depth += it.fn.code === code ? DEEPEST : 1;
    if (depth >= DEEPEST || code.pending !== null || !code.isPlain || code.isResumable || code.needsArguments || code.notesArguments) return null;
    if (code.handlers.length > 0 || code.ops.length >= isReached.length || code.general !== interpret) return null;
    if (code.entry !== interpret && code.entry !== countedCall && code.entry !== code.cloth && code.entry !== throughGate) return null;
    const first = this.ops[site + (this.opAt(site) === Op.Call ? 3 : 4)];
    const start = this.code.ops.length + this.units.length;
    const longest = Math.max(start, this.code.constants.length + this.moreConstants.length, this.caches.length + this.moreCaches.length);
    if (first + code.registers > MOST_REGISTERS || longest > MOST_UNITS || this.units.length > 8 * this.code.ops.length + 1000) return null;
    const count = survey(code, mostEver);
    this.putOff = Math.min(this.putOff, count > most ? count : this.putOff);
    if (count < 0 || count > most) return null;
    const body = new Body(f, site, start >>> 0, outer, level, first);
    this.write(body, first);
    this.bodies.push(body);
    this.bySite.set(site, body);
    this.code.extent = Math.max(this.code.extent, this.code.registers, first + code.registers) >>> 0;
    return body;
  }

  private write(body: Body, first: int): void {
    const [f, site] = [body.fn, body.site];
    const units = this.units;
    const [code, from, isMethod] = [f.code, f.code.ops, this.opAt(site) === Op.CallMethod];
    const [result, self, count] = [this.ops[site + 1], this.ops[site + 3], this.ops[site + (isMethod ? 5 : 4)]];
    const [behind, ahead] = [site + (isMethod ? 6 : 5), this.code.ops.length];
    const jumps: int[] = [];
    let pc: u32 = 0;
    /** Where the last instruction has the register that it writes, or 0. */
    let written = 0;
    const put = (...all: int[]): void => {
      for (const it of all) units.push(it & 0xffff);
      while (body.end < ahead + units.length) body.origins.push(pc & 0xffff);
    };
    const scope = (hops: int): u16 => this.constant(above(f.scope, hops)!);
    for (let r = Math.min(count, code.parameters); r < code.locals; r++) put(Op.LoadUndefined, first + r);
    for (; pc < from.length; pc++) {
      if (isReached[pc] === 0) continue;
      const [op, a, b, c, here, last] = [opIn(code, pc), from[pc + 1], from[pc + 2], from[pc + 3], ahead + units.length, written];
      movedTo[pc] = here;
      written = here + 1 - ahead;
      if (!canStay(code, pc, op)) {
        put(Op.Out, result, this.constant(f), self, first, isMethod ? count : count + NO_THIS, pc, site, Op.Jump, behind, 0);
        written = 0;
      } else if (op === Op.Return || op === Op.ReturnUndefined) {
        if (op === Op.ReturnUndefined) put(Op.LoadUndefined, result);
        else if (last !== 0 && isAimedAt[pc] === 0 && units[last] === first + a) units[last] = result;
        else put(Op.Mov, result, first + a);
        put(Op.Jump, behind, 0);
        written = 0;
      } else if (op === Op.StrictThis && isMethod) put(Op.Mov, first + a, self);
      else if (op === Op.This && isMethod) put(Op.ThisOf, first + a, self);
      else if (op === Op.This) put(Op.LoadK, first + a, this.constant(realm.global));
      else if (op === Op.StrictThis || op === Op.NewTarget) put(Op.LoadUndefined, first + a);
      else if (op === Op.Callee) put(Op.LoadK, first + a, this.constant(f));
      else if (op === Op.GetScoped) put(Op.GetFrom, first + a, scope(b), c);
      else if (op === Op.GetScoped0 || op === Op.GetScoped1) put(Op.GetFrom, first + a, scope(op - Op.GetScoped0), b);
      else if (op === Op.GetImport) put(Op.LoadK, first + a, this.constant(code.imports[b]), Op.DerefImport, first + a);
      else if (op === Op.SetScoped0) put(Op.SetFrom, scope(0), a, first + b);
      else if (op === Op.SetScoped || op === Op.Changes) put(op === Op.Changes ? Op.ChangesIn : Op.SetFrom, scope(a), b, first + c);
      else if (op !== Op.Tail && op !== Op.Pick) {
        const [shape, end] = [shapes[op], pc + sizeAt(code, pc, op)];
        units.push(op);
        for (let k = 0, at = pc + 1; at < end; k++, at++) {
          const [kind, unit] = [k < shape.length ? shape[k] : "j", from[at]];
          if (kind === "j") jumps.push(units.push(unit, from[++at]) - 2);
          else if (kind === "k") units.push(this.constant(code.constants[unit]));
          else if (kind === "-") units.push(unit);
          else if (kind === "w" || kind === "r") units.push((first + unit) & 0xffff);
          else units.push((this.code.caches.length + this.moreCaches.push(kind === "s" ? code.caches[unit] : copyOf(code.caches[unit], here)) - 1) & 0xffff);
        }
        put();
      }
      if (!shapes[op & 255].startsWith("w") || op === Op.GetImport) written = 0;
    }
    for (const at of jumps) units[at] = movedTo[units[at]];
  }

  /** What an instruction that reads a variable would find now. `outside`: the scope that it starts from, if that is known. */
  variableAt(pc: u32, op: u16, own: int, outside: Scope | null): JS {
    const ops = this.ops;
    if (op === Op.GetImport) return valueOf(this.code.imports[ops[pc + 2]]);
    const hops = (op === Op.GetScoped ? ops[pc + 2] : op - Op.GetScoped0) - own;
    const scope = op === Op.GetFrom ? (this.constants[ops[pc + 2]] as Scope) : hops < 0 ? null : above(outside, hops);
    const i = ops[pc + (op === Op.GetScoped || op === Op.GetFrom ? 3 : 2)];
    return scope !== null && i < scope.vars.length ? scope.vars[i] : undefined;
  }
}

export const valueOf = (it: Import): JS => (it.index < it.vars.length ? it.vars[it.index] : undefined);

/** Where the function itself is. */
export function outermost(code: Code, pc: u32): u32 {
  const text = code.lessons?.text;
  for (let body = text?.bodyAt(pc); body != null; body = body.outer) pc = body.site;
  return pc;
}
