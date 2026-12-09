"use dough";
import { atom, fixed, fixedOf, getenv } from "dough";
import { K, Node } from "../compiler/ast.ts";
import { BindingKind, Cache, canWeave, CHANGED, Code, ending, FuncInfo, Halt, imaging, isTiered, keyOfString, marksLoops, mayPlait, Op, Role, ScopeKind, StaticScope, throwRange, Variable, watching } from "./index.ts";
import { keepsPlaceToItself, Kind, lessons } from "./index.ts";
import type { JS, Key } from "./index.ts";

export class Label {
  at: i32 = -1;
  readonly uses: i32[] = [];
}

/** Where a name was found. */
export class Found {
  v: Variable | null = null;
  hops: i32 = 0;
  /** A `with` or an `eval` may hide it. */
  dynamic = false;
  isBehindWith = false;

  isCertain(): boolean {
    return this.v !== null && !this.isBehindWith;
  }

  /** Those that an `eval` may have added it to. */
  scopesBefore(): i32 {
    return this.hops + (this.v?.kind === BindingKind.FunctionName ? 1 : 0);
  }
}

export const ANY = -1;
const NARROW = 65536;
/** What the host has in store does not depend on who builds it. */
const USUAL_PIECE = 2000;
export const PIECE = Number(getenv("DOUGH_PIECE") ?? USUAL_PIECE) | 0;

function tooLarge(): never {
  throwRange("This function is too large");
}

/** Instructions, registers and variables. */
class Span {
  constructor(
    readonly position: i32,
    readonly start: i32,
    readonly end: i32,
  ) {}
}

function spanAround(position: i32, start: i32, end: i32): u32 {
  const before = position - start;
  return start <= end && before >= -32768 && before < 32768 && end - start < NARROW ? ((before << 16) | (end - start)) >>> 0 : 0;
}

export class Emitter {
  readonly ops: u16[] = [];
  readonly constants: JS[] = [];
  /** They are numbered from `NARROW` on. */
  private readonly wideConstants: JS[] = [];
  private readonly positions: u32[] = [];
  protected readonly caches: Cache[] = [];
  private readonly sharedCaches = new Map<string, i32>();
  private readonly strings = new Map<string, i32>();
  private readonly numbers = new Map<number, i32>();
  next: i32 = 0;
  most: i32 = 0;
  scope: StaticScope;
  strict: boolean;
  /** Or else they are found when they are needed. */
  private readonly listsAll: boolean = (watching.isOn && (watching.takesNotes || !isTiered)) || imaging.isOn;
  private lastStart = -1;
  /** How many are around what is being written. */
  loops: i32 = 0;

  constructor(
    readonly f: FuncInfo,
    readonly code: Code,
  ) {
    this.scope = f.scope;
    this.strict = f.isStrict;
    this.isExact = code.source.isAsWritten;
    this.saysWhere = this.isExact && code.source.isWatched;
    if (this.isExact) this.inherit(0, 0);
  }

  temp(): i32 {
    const r = this.next++;
    if (this.next > this.most) this.most = this.next;
    if (r > 65000) tooLarge();
    return r;
  }

  temps(count: int): i32 {
    const first = this.next;
    for (let i = 0; i < count; i++) this.temp();
    return first;
  }

  target(dst: i32): i32 {
    return dst === ANY ? this.temp() : dst;
  }

  op<A extends int[]>(op: Op, ...operands: A): void {
    if (this.saysWhere && keepsPlaceToItself(op)) this.sayWhere();
    if (this.listsAll || (watching.isOn && (op === Op.New || op === Op.NewObject || op === Op.Loop))) this.code.starts.push(this.ops.length);
    this.lastStart = this.ops.length;
    this.ops.push(op);
    for (const x of operands) {
      if (x >= NARROW) tooLarge();
      this.ops.push(x & 0xffff);
    }
  }

  sayWhere(): void {
    if (!this.saysWhere) return;
    if (watching.isOn || imaging.isOn) this.code.starts.push(this.ops.length);
    this.ops.push(Op.Here);
  }

  /** Follows the instruction that it is the last operand of. */
  wide(n: i32): void {
    this.ops.push(n & 0xffff, (n >> 16) & 0xffff);
  }

  /** Follows the instruction that it is the last operand of. */
  to(l: Label): void {
    if (l.at < 0) l.uses.push(this.ops.length);
    this.wide(l.at);
  }

  jump(l: Label): void {
    this.op(Op.Jump);
    this.to(l);
  }

  jumpIf(op: Op, r: i32, l: Label): void {
    this.op(op, r);
    this.to(l);
  }

  jumpIf2(op: Op, a: i32, b: i32, l: Label): void {
    this.op(op, a, b);
    this.to(l);
  }

  private placed: i32 = -1;

  place(l: Label): void {
    l.at = this.ops.length;
    if (watching.isOn) this.code.note(l.at, null);
    this.placed = l.at;
    for (const use of l.uses) {
      this.ops[use] = l.at & 0xffff;
      this.ops[use + 1] = l.at >> 16;
    }
  }

  /** The first instruction of a function is to tell how often it is called. */
  placeLoop(l: Label): void {
    const isMarked = marksLoops() || canWeave || ending.isExpected;
    if (isMarked && this.ops.length === 0) this.wayBack();
    this.place(l);
    if (isMarked) this.wayBack();
  }

  private lastWayBack = 0;

  private wayBack(): void {
    this.lastWayBack = this.ops.length;
    this.op(Op.Loop);
  }

  /** A long function is compiled in pieces. */
  beforeStatement(): void {
    if (this.ops.length - this.lastWayBack < (this.code.source.isInternal ? USUAL_PIECE : PIECE) || !marksLoops()) return;
    this.wayBack();
    this.code.chill++;
  }

  /** For a debugger */
  halt(how: Halt, context: i32, position: i32): void {
    this.mark(position);
    this.op(Op.Debugger, how | (context << 2));
    this.wide(position);
  }

  count(block: i32): void {
    if (block < 0) return;
    this.op(Op.Debugger, Halt.Count);
    this.wide(block);
  }

  survey(r: i32, position: i32): void {
    if (!lessons.surveyed.has(this.code.source.path)) return;
    const there = new Label();
    this.jumpIf(Op.JNotUndefined, r, there);
    this.op(Op.Debugger, Halt.Miss);
    this.wide(position);
    this.place(there);
  }

  here(): Label {
    const l = new Label();
    this.place(l);
    return l;
  }

  /** Where the next instruction is said to be. */
  mark(position: i32): void {
    this.quote(position, position, position);
  }

  /** Unless that is known. */
  markOnce(position: i32): void {
    if (this.positions.length === 0 || this.positions[this.positions.length - 2] !== position) this.mark(position);
  }

  /** And what messages about it quote. */
  quote(position: i32, start: i32, end: i32): void {
    this.note(Math.max(position, 0), spanAround(position, start, end));
    this.noted++;
    if (this.isExact) this.first ??= new Span(position, start, end);
  }

  private note(position: u32, span: u32): void {
    const positions = this.positions;
    if (positions.length > this.kept && positions[positions.length - 3] === this.ops.length) positions.length -= 3;
    positions.push(this.ops.length, position, span);
  }

  // ── places as spots.ts has them. What has none is where the last one is, or else the first. ──

  readonly isExact: boolean;
  private readonly saysWhere: boolean;
  private first: Span | null = null;
  private noted: int = 0;
  /** So much of `positions` stays. */
  private kept: int = 0;
  /** Those that come before the first, with what they quote */
  private readonly early = new Map<int, Span>();

  exactly(position: i32, start: i32 = position, end: i32 = position): void {
    if (this.isExact) this.quote(position, start, end);
  }

  /** Also where places are rough, if something else has been quoted since */
  again(position: i32, start: i32, end: i32): void {
    if (this.isExact || this.positions.at(-1) !== spanAround(position, start, end) || this.positions.at(-2) !== position) this.quote(position, start, end);
  }

  roughly(position: i32): void {
    if (!this.isExact) this.markOnce(position);
  }

  /** Where places are rough: the last one stays, if it is near enough to quote this from there. */
  quoteFromLast(start: i32, end: i32): void {
    const last = this.positions.length === 0 ? start : this.positions[this.positions.length - 2] | 0;
    if (!this.isExact) this.quote(spanAround(last, start, end) === 0 ? start : last, start, end);
  }

  /** The place stays. What is quoted too, unless `end` is after `start`. Returns where it is noted. */
  private inherit(start: i32, end: i32, from: int = this.positions.length - 3): int {
    const positions = this.positions, isEarly = from < 0 || this.early.has(from);
    const position = isEarly ? 0 : positions[from + 1], span = isEarly ? 0 : positions[from + 2];
    this.kept = positions.length;
    this.note(position, end > start ? spanAround(position | 0, start, end) : span);
    this.kept = positions.length;
    if (isEarly) this.early.set(positions.length - 3, new Span(0, start, end));
    return positions.length - 3;
  }

  /** What is said about the instruction quotes something else. */
  quoting(start: i32, end: i32, write: () => void): void {
    if (!this.isExact) return write();
    const before = this.positions.length - 3;
    this.inherit(start, end);
    write();
    this.inherit(0, 0, before);
  }

  /** `test` is said to come before `body` too. */
  testedFirst(body: () => void, test: () => void): void {
    if (!this.isExact) return body(), test();
    const first = this.first, held = this.inherit(0, 0);
    body();
    const [ofBody, noted] = [this.first, this.noted];
    this.first = first;
    test();
    this.first ??= ofBody;
    if (this.noted === noted) return;
    this.early.delete(held);
    for (const i of [1, 2]) this.positions[held + i] = this.positions[this.positions.length - 3 + i];
  }

  /** What follows is a function of its own there. */
  placeAnew(otherwise: i32): void {
    if (!this.isExact) return;
    this.placeEarly(otherwise);
    this.early.clear();
    this.first = null;
    this.inherit(0, 0, -1);
  }

  /** `otherwise`: if there is none */
  placeEarly(otherwise: i32): void {
    const first = this.first ?? new Span(otherwise, otherwise, otherwise);
    for (const [at, own] of this.early) {
      const quoted = own.end > own.start ? own : first;
      this.positions[at + 1] = Math.max(first.position, 0);
      this.positions[at + 2] = spanAround(first.position, quoted.start, quoted.end);
    }
  }

  /** It is in a register there. */
  isLocal(found: Found): boolean {
    const v = found.v, f = this.f;
    if (v === null || found.dynamic || v.scope.func !== f || v.kind === BindingKind.Import || v.scope.allCaptured || f.hasWith) return false;
    if (v.isParameter && (this.code.kind === Kind.Generator || this.code.kind === Kind.AsyncGenerator || f.waits)) return false;
    return !(f.role === Role.Module && v.scope === f.scope ? v.isShared : v.captured);
  }

  constant(v: JS): i32 {
    if (this.constants.length === NARROW) tooLarge();
    return this.constants.push(v) - 1;
  }

  /** What can do without a constant or a cache of its own should, to leave room for what cannot. */
  isCrowded(): boolean {
    return this.constants.length > NARROW / 2 || this.caches.length > NARROW - 4096;
  }

  /** It is not crowded after so many more constants. */
  hasRoomFor(count: int): boolean {
    return this.constants.length + count <= NARROW / 2 && this.caches.length < NARROW - 4096;
  }

  /** For `loadConstant` */
  literal(v: JS): i32 {
    return this.constants.length > NARROW / 2 ? NARROW + this.wideConstants.push(v) - 1 : this.constant(v);
  }

  private stringBelow(limit: i32, s: string): i32 {
    let k = this.strings.get(s);
    if (k === undefined || k >= limit) {
      const key = keyOfString(s);
      const value = typeof key === "string" ? key : s;
      k = limit === NARROW ? this.constant(value) : this.literal(value);
      this.strings.set(s, k);
    }
    return k;
  }

  string(s: string): i32 {
    return this.stringBelow(NARROW, s);
  }

  cache(key: Key): i32 {
    const c = new Cache(key);
    if (this.ops.length < 65536) c.usedAt = this.ops.length & 0xffff;
    return this.caches.push(c) - 1;
  }

  /** Its key is the tag. */
  privateCache(name: string): i32 {
    return this.cache(keyOfString("\x01" + name + this.find(name).v!.scope.place));
  }

  /** The same one for the same `use`. */
  sharedCache(use: string, name: string): i32 {
    let c = this.sharedCaches.get(use);
    if (c === undefined) this.sharedCaches.set(use, (c = this.cache(keyOfString(name))));
    else this.caches[c].usedAt = 0;
    return c;
  }

  hasManyCaches(): boolean {
    return this.caches.length > 256;
  }

  loadConstant(dst: i32, k: i32): i32 {
    const r = this.target(dst);
    if (k < NARROW) {
      this.op(Op.LoadK, r, k);
    } else {
      this.op(Op.LoadKWide, r);
      this.wide(k);
    }
    return r;
  }

  newClosure(r: i32, code: Code): void {
    this.op(Op.NewClosure, r);
    this.wide(this.code.functions.push(code) - 1);
  }

  move(dst: i32, src: i32): i32 {
    if (dst === ANY || dst === src) return src;
    this.op(Op.Mov, dst, src);
    return dst;
  }

  loadString(dst: i32, s: string): i32 {
    return this.loadConstant(dst, this.stringBelow(2147483647, s));
  }

  loadNumber(dst: i32, n: number): i32 {
    const r = this.target(dst);
    if ((n << 16) >> 16 === n && !Object.is(n, -0)) {
      this.op(Op.LoadI, r, n | 0);
      return r;
    }
    let k = n === 0 ? undefined : this.numbers.get(n);
    if (k === undefined) {
      k = this.literal(n);
      this.numbers.set(n, k);
    }
    return this.loadConstant(r, k);
  }

  load(op: Op, dst: i32): i32 {
    const r = this.target(dst);
    this.op(op, r);
    return r;
  }

  throwError(kind: i32, message: string): void {
    this.op(Op.ThrowError, kind, this.string(message));
  }

  protect(from: Label, until: Label, handler: Label, register: i32): void {
    this.code.handlers.push(from.at, until.at, handler.at, register);
  }

  // ── variables ──

  find(name: string): Found {
    const found = new Found();
    for (let s: StaticScope | null = this.scope; s !== null; s = s.parent) {
      const v = s.visible(name, this.f.origin);
      if (v !== null) {
        found.v = v;
        found.dynamic ||= s.kind === ScopeKind.EvalVars && v.kind === BindingKind.FunctionName;
        break;
      }
      found.dynamic ||= s.kind !== ScopeKind.Block;
      found.isBehindWith ||= s.kind === ScopeKind.With;
      if (s.layOut() !== null) found.hops++;
    }
    const c = name === "" ? 0 : name.charCodeAt(0);
    if (c === 35 || c === 37 || name === "this" || name === "new.target") found.dynamic = found.isBehindWith = false;
    return found;
  }

  private wideSlot(op: Op, r: i32, found: Found): void {
    this.op(op, r, found.hops);
    this.wide(found.v!.index);
  }

  private readImport(r: i32, i: i32): void {
    const exported = watching.isOn && this.f.role !== Role.Module ? this.code.imports[i].variable : null;
    if (watching.isOn && exported !== null && exported.index < NARROW) this.code.note(this.ops.length, exported, -1 - i);
    this.op(Op.GetImport, r, i);
  }

  private announce(found: Found, src: i32): void {
    if (watching.isOn) this.code.note(this.ops.length, found.v!, CHANGED);
    if (found.v!.scope.isSingle) found.v!.scope.info!.isWatched = true;
    this.op(Op.Changes, found.hops, found.v!.index, src);
  }

  private noteUse(v: Variable): void {
    if (!watching.isOn || !v.scope.mayBeSingle || v.scope.func === this.f || v.index >= NARROW) return;
    let hops = 0;
    for (let s = this.f.outer!; s !== v.scope; s = s.parent!) if (s.info !== null) hops++;
    this.code.note(this.ops.length, v, hops);
  }

  /** Without asking whether it has a value. */
  read(found: Found, dst: i32): i32 {
    const v = found.v!;
    if (v.isLazy && v.isParameter) this.op(Op.RestArray, v.index);
    else if (v.isLazy) this.makeArguments(v.index);
    if (!v.inHeap()) return this.move(dst, v.index);
    const r = this.target(dst);
    this.noteUse(v);
    if (watching.notesReads) this.code.at.reads.set(this.ops.length, v);
    if (v.index >= NARROW) this.wideSlot(Op.GetScopedWide, r, found);
    else if (found.hops === 0) this.op(Op.GetScoped0, r, v.index);
    else if (found.hops === 1) this.op(Op.GetScoped1, r, v.index);
    else this.op(Op.GetScoped, r, found.hops, v.index);
    return r;
  }

  write(found: Found, src: i32): void {
    const v = found.v!;
    if (!v.inHeap()) return void this.move(v.index, src);
    if (watching.notesReads && v.writes === 0) v.getsOwnFunction = found.hops === 0 && this.hasJustMadeFunction(src);
    v.writes = v.writes === 0 && v.scope.func === this.f && this.loops === v.scope.loops ? 1 : 2;
    const isAnnounced = v.scope.mayBeSingle && v.index < NARROW && (marksLoops() || mayPlait());
    v.tell(isAnnounced, v.scope.func === this.f);
    if (isAnnounced) this.announce(found, src);
    this.noteUse(v);
    if (v.index >= NARROW) this.wideSlot(Op.SetScopedWide, src, found);
    else if (found.hops === 0) this.op(Op.SetScoped0, v.index, src);
    else this.op(Op.SetScoped, found.hops, v.index, src);
  }

  private hasJustMadeFunction(r: i32): boolean {
    const last = this.ops.length - 4;
    return (watching.isOn || imaging.isOn) && this.lastStart === last && this.ops[last] === Op.NewClosure && this.ops[last + 1] === r && this.placed !== this.ops.length;
  }

  mayBeUnset(v: Variable, pos: i32): boolean {
    if (v.scope.func?.origin !== this.f.origin) return v.isLexical();
    return v.isLexical() && v.needsHole && (pos < v.readyAt || pos >= v.readyUntil || v.scope.func !== this.f);
  }

  /** Names that are not in the text have no real position. */
  private markName(pos: i32): void {
    if (pos > 0 && pos < 2147483647 && !this.isExact) this.mark(pos);
  }

  loadName(name: string, pos: i32, dst: i32, orUndefined: boolean): i32 {
    const found = this.find(name);
    if (!found.dynamic) return this.loadFound(found, name, pos, dst, orUndefined);
    const r = this.target(dst);
    if (found.isBehindWith) {
      const holder = this.temp();
      this.markName(pos);
      this.op(Op.Resolve, holder, this.string(name));
      this.op(Op.GetResolved, r, holder, this.string(name), orUndefined ? 1 : 0);
      return r;
    }
    const start = this.ops.length;
    this.op(Op.GetAdded, r, this.string(name), found.scopesBefore(), 0);
    this.loadFound(found, name, pos, r, orUndefined);
    this.ops[start + 4] = (this.ops.length - start) & 0xffff;
    return r;
  }

  /** The slot of an import has what leads to it. */
  private readImportForEval(found: Found, dst: i32): i32 {
    const r = this.target(dst);
    this.op(Op.GetScopedWide, r, found.hops);
    this.wide(found.v!.scope.info!.names.indexOf(atom(found.v!.name)));
    this.op(Op.DerefImport, r);
    return r;
  }

  /** Where the compiler has found it. */
  loadFound(found: Found, name: string, pos: i32, dst: i32, orUndefined: boolean): i32 {
    const v = found.v;
    if (v === null) {
      if (name === "undefined") return this.load(Op.LoadUndefined, dst);
      const r = this.target(dst);
      this.markName(pos);
      this.op(Op.GetGlobal, r, this.sharedCache(name, name), orUndefined ? 1 : 0);
      return r;
    }
    if (v.kind === BindingKind.Import) {
      this.markName(pos);
      if (v.scope.func?.origin !== this.f.origin) return this.readImportForEval(found, dst);
      const r = this.target(dst);
      this.readImport(r, v.index);
      return r;
    }
    const r = this.read(found, dst);
    if (!this.mayBeUnset(v, pos)) return r;
    this.markName(pos);
    this.op(Op.CheckTDZ, r, this.string(name));
    return r;
  }

  /** Gives a variable its first value. */
  initialize(name: string, src: i32): void {
    const found = this.find(name);
    if (found.v === null) this.op(Op.InitGlobalLexical, this.string(name), src);
    else this.write(found, src);
  }

  /** The register of a variable of the current scope that has one. */
  registerOf(name: string): i32 {
    const found = this.find(name);
    return found.v === null || found.dynamic || found.v.inHeap() || found.v.isLazy ? ANY : found.v.index;
  }

  /** The register of the rest parameter that `n` names, if its array may not be made yet. */
  lazyRest(n: Node): i32 {
    const found = n.kind === K.Ident ? this.find(n.str) : null;
    return found !== null && !found.dynamic && found.v?.isLazy === true && found.v.isParameter ? found.v.index : ANY;
  }

  /** Whatever hides it here */
  parameter(v: Variable): Found {
    const found = new Found();
    found.v = v;
    for (let s = this.scope; s !== v.scope; s = s.parent!) if (s.layOut() !== null) found.hops++;
    return found;
  }

  jumpUnlessGiven(k: int, l: Label): void {
    const mark = this.next, count = this.load(Op.LoadUndefined, ANY);
    this.op(Op.ArgumentCount, count, count);
    this.jumpIf2(Op.JLeI, count, k, l);
    this.next = mark;
  }

  /** `list` has the arguments but for the first few, and gets what has become of them. */
  bringUpToDate(list: i32, skip: int): void {
    const [mark, done] = [this.next, new Label()];
    for (const k of this.f.ties?.changing ?? []) {
      if (k < skip) continue;
      this.jumpUnlessGiven(k, done);
      this.op(Op.SetElem, list, this.loadNumber(ANY, k - skip), this.read(this.parameter(this.f.ties!.all[k]!), ANY), 0);
      this.next = mark;
    }
    if (done.uses.length > 0) this.place(done);
  }

  makeArguments(r: i32): void {
    const made = new Label();
    if (this.f.showsArguments || this.f.ties?.areCut === true) this.jumpIf(Op.JNotUndefined, r, made);
    this.op(Op.ArgumentsObject, r);
    this.bringUpToDate(r, 0);
    if (made.uses.length > 0) this.place(made);
  }

  /** Somebody may have had the object, though that is not usual. `result` has been assigned since. */
  takeBackArguments(result: i32): void {
    const [ties, all, mark, done] = [this.f.ties, this.lazyArguments(), this.next, new Label()];
    if (ties === null || ties.areCut) return;
    this.jumpIf(Op.JUndefined, all, done);
    for (const [k, v] of ties.all.entries()) {
      if (v === null || (v.index === result && !v.inHeap())) continue;
      this.jumpUnlessGiven(k, done);
      const value = this.loadNumber(ANY, k);
      this.op(Op.GetElem, value, all, value);
      this.write(this.parameter(v), value);
      this.next = mark;
    }
    this.place(done);
  }

  /** The register of `arguments`, if it may not be made yet. */
  lazyArguments(): i32 {
    const found = this.f.sparesArguments ? this.find("arguments") : null;
    return found !== null && !found.dynamic && found.v?.isLazy === true ? found.v.index : ANY;
  }

  copyScope(): void {
    if (watching.isOn) this.code.note(this.ops.length, this.scope.info!);
    this.scope.info!.writes = null;
    this.op(Op.CopyScope);
  }

  /** True if that made an object for the scope. */
  enterScope(s: StaticScope): boolean {
    this.scope = s;
    s.loops = watching.isOn ? 0 : this.loops;
    s.mayBeSingle = this.loops === 0;
    s.isSingle = this.f.runsOnce && s.mayBeSingle;
    const info = s.layOut();
    if (info !== null && watching.isOn) this.code.note(this.ops.length, info);
    if (info !== null) this.op(Op.PushScope, this.constant(info));
    for (const v of s.vars.values()) {
      if (v.inHeap() || v.index >= 0 || v.memberOf !== "") continue;
      v.index = this.temp();
      if (v.isLexical() && v.needsHole) this.op(Op.LoadTDZ, v.index);
    }
    return info !== null;
  }

  /** `first` up to `end`: what messages quote in place of what has failed */
  finish(first: i32 = -1, end: i32 = first): void {
    const code = this.code;
    this.op(Op.ReturnUndefined);
    for (let i = 0; i < 7; i++) this.ops.push(Op.ReturnUndefined);
    if (first >= 0) this.quote(first, first, end);
    code.ops = fixed<u16>(this.ops.length, 0);
    for (let i = 0; i < this.ops.length; i++) code.ops[i] = this.ops[i];
    code.constantCount = this.wideConstants.length === 0 ? this.constants.length : NARROW + this.wideConstants.length;
    code.constants = fixed<JS>(code.constantCount, undefined);
    for (let i = 0; i < this.constants.length; i++) code.constants[i] = this.constants[i];
    for (let i = 0; i < this.wideConstants.length; i++) code.constants[NARROW + i] = this.wideConstants[i];
    code.positions = fixed<u32>(this.positions.length, 0);
    for (let i = 0; i < this.positions.length; i++) code.positions[i] = this.positions[i];
    code.getCaches(fixedOf<Cache>(this.caches));
    code.registers = this.most;
    code.pending = null;
  }
}
