"use dough";
import { Skipped } from "./index.ts";
import { counted } from "./index.ts";
import { ANY, Awaited, BindingKind, Code, compile, Emitter, Found, FuncInfo, keyOfString, Kind, Label, Mode, Op, parseBigInt } from "./index.ts";
import { conventions, isReckoned, leftByBun, noteChain, noteJoined, noteMentioned, READ_ONLY, Role, ScopeInfo, StaticScope, Variable, watching } from "./index.ts";
import { spotAfter, spotOfAssignment, spotOfUpdate, startAfterOperator } from "./index.ts";
import { ch, stackGuard } from "dough";
import { F, K, Node, T } from "../compiler/ast.ts";
import { takenOutOf } from "../compiler/printed.ts";
import { isIdContinue } from "../compiler/unicode.ts";

/** Of the functions in scripts that stand for native code, only those whose names begin with a capital do. */
function mayConstruct(code: Code, name: string): boolean {
  return !code.source.isNative || (name !== "" && name.charCodeAt(0) >= 65 && name.charCodeAt(0) <= 90);
}

export const enum R {
  Variable,
  Global,
  Dynamic,
  Prop,
  Elem,
  Private,
  Super,
  /** `f() = 1` throws when it runs. */
  Invalid,
}

export class Ref {
  obj: i32 = ANY;
  key: i32 = ANY;
  home: i32 = ANY;
  /** Has the object that an eval has added the name to, or undefined. */
  added: i32 = ANY;
  found: Found | null = null;
  constructor(
    readonly kind: R,
    readonly node: Node,
  ) {}
}

/** Where the last word of a function starts */
function lastWordIn(f: Node, text: Readonly<Uint8Array>): i32 {
  let i = f.end - 1;
  while (i > f.pos && (text[i] <= 32 || ";}+-".includes(String.fromCharCode(text[i])))) i--;
  const last = text[i];
  if (last === ch('"') || last === ch("'")) for (i--; i > f.pos && text[i] !== last; ) i--;
  while (i > f.pos && isIdContinue(text[i]) && isIdContinue(text[i - 1])) i--;
  return i;
}

/** In place of where a store is said to be */
const enum Store {
  AsWritten = -1,
  Nowhere = -2,
}

/** Where an error is said to be that happens after `n`. */
export function lastPlaceIn(n: Node, text: Readonly<Uint8Array>): i32 {
  let e = rightmost(n);
  while (e.kind === K.Index || e.kind === K.Seq || e.kind === K.OptChain || e.kind === K.Cond)
    e = rightmost(e.kind === K.Seq ? e.list[e.list.length - 1] : e.kind === K.Cond ? e.c! : (e.b ?? e.a!));
  if (e.kind === K.Dot && e.num > 0) return e.num | 0;
  if (e.kind === K.Func) return lastWordIn(e, text);
  if (e.kind === K.New && text[e.end - 1] !== ch(")")) return lastPlaceIn(e.a!, text);
  return e.kind === K.Call || e.kind === K.New || e.kind === K.Class || e.kind === K.Object || e.kind === K.Array || e.kind === K.Data ? e.end - 1 : e.pos;
}

function lastEvaluated(n: Node): Node {
  let e = erased(n);
  while ([K.Seq, K.Logical, K.Cond, K.Await, K.Unary, K.Assign].includes(e.kind))
    e = erased(e.kind === K.Seq ? e.list[e.list.length - 1] : e.kind === K.Cond ? e.c! : (e.b ?? e.a!));
  return e;
}

function rightmost(n: Node): Node {
  for (let e = erased(n); ; ) {
    if (e.kind === K.Assign || e.kind === K.Binary || e.kind === K.Logical) e = erased(e.b!);
    else if (e.kind === K.Unary || e.kind === K.Update || e.kind === K.Await || (e.kind === K.Yield && e.a !== null)) e = erased(e.a!);
    else if (e.kind === K.Template && e.list.length > 1) e = erased(e.list[e.list.length - 2]);
    else return e;
  }
}

const isLexical = (s: Node): boolean => (s.kind === K.Var && s.op !== T.Var) || s.kind === K.ClassDecl || s.kind === K.FuncDecl;

/** The same, after a statement. The brace that closes a body is nowhere. */
export function lastPlaceAfter(s: Node, isBody: boolean, text: Readonly<Uint8Array>): i32 {
  stackGuard();
  const last = s.list.length > 0 ? s.list[s.list.length - 1] : null;
  switch (s.kind) {
    case K.Block:
    case K.Program:
      if (!isBody && s.list.some(isLexical)) return s.end - 1;
      return last === null ? s.pos : lastPlaceAfter(last, false, text);
    case K.Switch:
    case K.Case:
      if (last !== null) return lastPlaceAfter(last, false, text);
      break;
    case K.Var:
      return last === null ? s.pos : lastPlaceIn(last.b ?? last.a!, text);
    case K.If:
      return lastPlaceAfter(s.c ?? s.b!, true, text);
    case K.Try:
      return lastPlaceAfter(s.d ?? s.c!, true, text);
    case K.Labeled:
      return lastPlaceAfter(s.a!, true, text);
    case K.For:
    case K.ForIn:
    case K.ForOf:
    case K.While:
    case K.With:
      return lastPlaceAfter(s.d!, true, text);
    default:
  }
  return s.a === null ? s.pos : lastPlaceIn(s.a, text);
}

export function erased(n: Node): Node {
  let e = n;
  while (e.kind === K.As || e.kind === K.NonNull) e = e.a!;
  return e;
}

/** Computing it into a register leaves that register alone until the end. */
export function writesLast(n: Node): boolean {
  switch (n.kind) {
    case K.Cond:
      return writesLast(n.b!) && writesLast(n.c!);
    case K.Binary:
    case K.Unary:
    case K.Call:
    case K.New:
    case K.Dot:
    case K.Index:
    case K.Func:
      return true;
    default:
      return n.kind <= K.Str || (n.kind >= K.Null && n.kind <= K.False);
  }
}

export function isSmall(n: Node): boolean {
  return n.kind === K.Num && (n.num << 16) >> 16 === n.num;
}

export function isAnonymous(n: Node): boolean {
  return (n.kind === K.Func || n.kind === K.Class) && n.str === "";
}

export function immediateForm(op: T): Op {
  switch (op) {
    case T.Plus:
      return Op.AddI;
    case T.Minus:
      return Op.SubI;
    case T.Star:
      return Op.MulI;
    case T.Shl:
      return Op.ShlI;
    case T.Shr:
      return Op.ShrI;
    case T.UShr:
      return Op.UShrI;
    case T.Amp:
      return Op.AndI;
    case T.Bar:
      return Op.OrI;
    default:
      return Op.Mov;
  }
}

const NEAR = 400;
const DECLARE = ["funct", "class", "expor", "async"];
const NOT_GROWN = ["this", "exports", "module", "prototype"];

/** What looks like `x.name =`, up to what seems to be a declaration */
function assignedIn(text: View<Uint8Array>, from: int, to: int): string[] {
  const names: string[] = [];
  const word = (first: int, end: int): string => String.fromCharCode(...text.subarray(first, Math.min(end, first + 40)));
  for (let i = from; i + 1 < to; i++) {
    if (text[i] === ch("\n") && DECLARE.includes(word(i + 1, Math.min(i + 6, to)))) break;
    if (text[i] !== ch("=") || text[i + 1] === ch("=") || text[i + 1] === ch(">")) continue;
    const end = text[i - 1] === ch(" ") ? i - 1 : i;
    let dot = end - 1;
    while (dot > from && text[dot] < 128 && isIdContinue(text[dot])) dot--;
    if (text[dot] !== ch(".") || dot === end - 1) continue;
    let first = dot;
    while (first > from && text[first - 1] < 128 && isIdContinue(text[first - 1])) first--;
    const name = word(dot + 1, end);
    if (!NOT_GROWN.includes(word(first, dot)) && name !== "length" && name !== "lastIndex" && !names.includes(name)) names.push(name);
  }
  return names;
}

/** An object literal: where its room is said, and the names that it has got so far */
class Begun {
  constructor(
    readonly at: int,
    public room: int,
    readonly names: Gc<string[]>,
  ) {}
}

export abstract class PlaceGen extends Emitter {
  /** By the variable that has got it last */
  private begun: Map<string, Begun> | null = null;
  protected lastObject = -1;

  /** What is assigned to it further down is going to need room. */
  protected valueFor(variable: string, given: Node, name: string, dst: i32): i32 {
    const from = this.ops.length, r = this.named(given, name, dst), n = erased(given);
    if (n.kind !== K.Object || n.list.length > 24 || this.lastObject < from || this.ops[this.lastObject] !== Op.NewObject) return this.begun?.delete(variable), r;
    const room = n.list.length + 3 * n.list.filter(p => p.kind === K.Spread).length;
    (this.begun ??= new Map<string, Begun>()).set(variable, new Begun(this.lastObject + 2, room, n.list.map(p => (p.kind === K.Spread || p.has(F.Computed) ? "" : p.a!.str))));
    return r;
  }

  /** How many names it may get from what follows it, if it is made again and again. */
  protected awaitedBy(n: Node, at: int): int {
    if (n.list.length === 0 || n.list.length > 12 || (this.f.runsOnce && this.loops === 0) || this.code.source.isInternal) return 0;
    let around = this.f;
    while (around.node.has(F.Arrow) && around.node.end < n.end + NEAR && around.outer?.func != null) around = around.outer.func;
    const text = this.f.origin.text.bytes, end = Math.min(n.end + NEAR, around.role === Role.Function ? around.node.end : text.length);
    const names = assignedIn(text, n.end, end).filter(name => !n.list.some(p => p.kind !== K.Spread && p.a!.str === name));
    if (names.length === 0 || names.length > 4) return 0;
    (this.code.more().awaited ??= new Map<u32, Awaited>()).set(at >>> 0, new Awaited(names.slice(), around.code));
    return names.length;
  }

  private makeRoomFor(n: Node): void {
    const it = n.a!.kind === K.Ident ? this.begun!.get(n.a!.str) : undefined;
    if (it === undefined || it.names.includes(n.str) || it.room >= 32) return;
    it.names.push(n.str);
    this.ops[it.at] = Math.max(this.ops[it.at], (++it.room + 1) & 62);
  }

  abstract assignByName(holder: i32, name: string, src: i32): void;
  abstract expr(n: Node, dst: i32): i32;
  nil: Label | null = null;

  abstract returnValue(r: i32): void;
  abstract pattern(p: Node, value: i32, declares: boolean): void;
  abstract patternOfLiteral(p: Node, literal: Node, declares: boolean): boolean;
  abstract delegate(n: Node, dst: i32): i32;
  abstract assignParameterProperties(): void;
  abstract class(c: Node, name: string, nameKey: i32, dst: i32): i32;

  into(n: Node, dst: i32): void {
    const mark = this.next;
    this.move(dst, this.expr(n, dst));
    this.next = mark;
  }

  intoTemp(n: Node): i32 {
    const r = this.temp();
    this.into(n, r);
    return r;
  }

  /** The value of `n`, in a register that keeps it while `later` runs. */
  before(n: Node, later: Node | null): i32 {
    return this.changes(n, later) ? this.intoTemp(n) : this.expr(n, ANY);
  }

  /** `n` may be a variable that `later` assigns to. */
  changes(n: Node, later: Node | null): boolean {
    if (later === null || later.kind <= K.Str) return false;
    const e = erased(n);
    if (e.kind !== K.Ident) return e.kind === K.Assign || e.kind === K.Update || e.kind === K.Seq;
    return later === this.anything || this.f.unit.assigns(later, e.str);
  }

  uncounted(given: Node): Node {
    const n = counted(given);
    if (n !== null) this.count(given.list[0].aux);
    return n ?? given;
  }

  /** The function that it comes to, if that is settled */
  comesTo(given: Node): Node {
    const n = erased(given);
    const left = n.kind >= K.Logical && n.kind <= K.Seq && this.f.origin.isTranspiled() ? leftByBun(n) : n;
    return isAnonymous(left) ? left : n;
  }

  named(given: Node, name: string, dst: i32): i32 {
    const n = this.comesTo(this.uncounted(given));
    if (n.kind === K.Class && n.str === "") return this.class(n, name, ANY, dst);
    if (n.kind === K.Func && n.str === "") this.f.unit.funcs[n.id].code.name = name;
    if (n.kind >= K.Logical && n.kind <= K.Seq && this.f.origin.isTranspiled()) this.mayBeFolded(n);
    return this.expr(n, dst);
  }

  private mayBeFolded(given: Node): void {
    stackGuard();
    const n = erased(given);
    if (n.kind === K.Func && n.str === "") this.f.unit.funcs[n.id].code.mayBeMoved = true;
    for (const end of n.kind === K.Cond ? [n.b!, n.c!] : n.kind === K.Logical ? [n.a!, n.b!] : n.kind === K.Seq ? n.list.slice(-1) : []) this.mayBeFolded(end);
  }

  /** `({ a: f }).a` and `[f][0]` */
  mayBeTakenOut(look: Node): void {
    if (this.f.origin.isTranspiled()) for (const part of takenOutOf(look.a!, look)) this.mayBeFolded(part);
  }

  /** To a function that is assigned to it. */
  nameGivenBy(given: Node): string {
    const target = erased(given);
    return target.kind === K.Ident && (!target.has(F.Paren) || this.f.origin.isRelaxed()) ? target.str : "";
  }

  /** The name is the key in the register `key`. */
  namedByKey(given: Node, key: i32, dst: i32): i32 {
    const n = this.comesTo(this.uncounted(given));
    if (!isAnonymous(n)) return this.expr(n, dst);
    if (n.kind === K.Class) return this.class(n, "", key, dst);
    const r = this.expr(n, dst);
    this.op(Op.SetName, r, key, 0);
    return r;
  }

  /** For a scope of this function. */
  private innermostObject(): ScopeInfo | null {
    let s: StaticScope | null = this.scope;
    while (s !== null && s.func === this.f && s.info === null) s = s.parent;
    return s?.func === this.f ? s.info : null;
  }

  closure(f: FuncInfo, dst: i32): i32 {
    const r = this.target(dst);
    const n = f.node;
    const code = f.code;
    code.isStrict = f.isStrict;
    code.isSingle = this.f.runsOnce && this.loops === 0;
    if (watching.isOn && this.loops === 0) code.around = this.innermostObject();
    code.isArrow = f.isArrow();
    code.isConstructor ||= f.role === Role.Function && code.kind === Kind.Normal && (n.flags & (F.Arrow | F.Method)) === 0 && mayConstruct(code, n.str);
    code.isPlain = !code.isClass;
    code.isBase = code.isConstructor && !code.isDerived;
    if (code.isPlain) code.call = code.entry;
    code.imports = this.code.imports;
    if (f.role === Role.Function) code.arity = n.num >>> 0;
    else compile(code, f);
    if (n.a === null && code.pending === f) code.pending = new Skipped(f);
    this.newClosure(r, code);
    return r;
  }

  self(pos: i32, dst: i32): i32 {
    return this.find("this").v === null ? this.load(Op.StrictThis, dst) : this.loadName("this", pos, dst, false);
  }

  /** What `Op.Async` has made. */
  promise: i32 = ANY;
  /** The call whose result is awaited at once, or delegated to. In that case, where it says whether that has been done. */
  awaited: Node | null = null;
  delegated: Node | null = null;
  hasRun: i32 = ANY;

  awaits(fn: i32): void {
    this.op(Op.Awaits, fn, this.promise === ANY ? fn : this.promise);
  }

  /** Of a statement without loops that is being written, or -1: its first instruction and its first register */
  plainFrom: i32 = -1;
  plainMark: i32 = 0;

  /** What has been set aside for results to come has what earlier statements have left, which is not to be kept alive all the time that it waits. */
  clearAhead(): void {
    if (this.plainFrom < 0 || this.next <= this.plainMark || this.ops.length - this.plainFrom > 256) return;
    const seen = new Uint8Array(this.next - this.plainMark);
    noteMentioned(this.ops, this.plainFrom, this.plainMark, seen);
    for (let i = 0; i < seen.length; i++) if (seen[i] === 0) this.op(Op.LoadUndefined, this.plainMark + i);
  }

  await(src: i32, dst: i32): i32 {
    const r = this.temps(2);
    const ok = new Label();
    if (this.promise === ANY) this.op(Op.Await, r, src);
    else this.code.more().lastCalls.push(this.ops.length >>> 0), this.op(Op.Wait, r, src, this.promise);
    this.jumpIf2(Op.JStrictEqI, r + 1, Mode.Next, ok);
    this.op(Op.Throw, r);
    this.place(ok);
    return this.move(dst, r);
  }

  yield(n: Node, dst: i32): i32 {
    this.code.neverYields = false;
    if (n.has(F.Star)) return this.delegate(n, dst);
    const isAsync = this.code.kind === Kind.AsyncGenerator;
    let value = n.a === null ? this.load(Op.LoadUndefined, ANY) : this.expr(n.a, ANY);
    const r = this.temps(2);
    for (const v of this.f.unit.spent?.get(n)?.slice() ?? []) if (v.memberOf === "" && !v.inHeap() && v.index !== value) this.op(Op.LoadUndefined, v.index);
    if (isAsync) value = this.await(value, ANY);
    this.op(Op.Yield, r, value);
    const go = new Label();
    const back = new Label();
    this.jumpIf2(Op.JStrictEqI, r + 1, Mode.Next, go);
    this.jumpIf2(Op.JStrictEqI, r + 1, Mode.Return, back);
    this.op(Op.Throw, r);
    this.place(back);
    this.returnValue(isAsync ? this.await(r, ANY) : r);
    this.place(go);
    return this.move(dst, r);
  }

  // ── references ──

  keyOf(p: Node): string {
    const key = p.a!;
    return key.kind === K.Num ? String(key.num) : key.kind === K.BigInt ? parseBigInt(key.str).toString(10) : key.str;
  }

  /** The key of a property in a literal, a pattern or a class. */
  keyInRegister(p: Node): i32 {
    if (!p.has(F.Computed)) return this.loadString(ANY, this.keyOf(p));
    const r = this.intoTemp(p.a!);
    this.op(Op.ToKey, r, r);
    return r;
  }

  /** `later` runs before the reference is used. */
  reference(target: Node, later: Node | null, reads: boolean): Ref {
    const n = erased(target);
    if (n.kind === K.Ident) {
      const found = this.find(n.str);
      const ref = new Ref(found.isBehindWith ? R.Dynamic : found.v === null ? R.Global : R.Variable, n);
      ref.found = found;
      if (found.dynamic && !found.isBehindWith) this.op(Op.HolderOfAdded, (ref.added = this.temp()), this.string(n.str), found.scopesBefore());
      if (found.isBehindWith) {
        ref.obj = this.temp();
        this.op(Op.Resolve, ref.obj, this.string(n.str));
      } else if (found.v === null && this.strict && !reads && later !== null && later.kind > K.Str && !this.f.origin.top!.declares(n.str)) {
        ref.obj = this.temp();
        this.op(Op.HasGlobal, ref.obj, this.sharedCache("=" + n.str, n.str));
      }
      return ref;
    }
    if (n.kind !== K.Dot && n.kind !== K.Index) {
      this.expr(n, ANY);
      this.throwError(1, "Invalid assignment target");
      return new Ref(R.Invalid, n);
    }
    if (n.a!.kind === K.Super) {
      const ref = new Ref(R.Super, n);
      const self = this.find("this").v;
      if (n.kind === K.Dot && this.isExact && (reads || (later !== this.anything && self !== null && self.needsHole))) this.after(n.a!, n);
      ref.obj = this.self(n.pos, ANY);
      ref.key = n.kind === K.Dot ? this.loadString(ANY, n.str) : this.intoTemp(n.b!);
      ref.home = this.temp();
      if (!this.isExact) this.after(n.a!, n);
      this.op(Op.SuperHome, ref.home, this.loadName("%function", n.pos, ANY, false));
      if (reads) this.op(Op.ToKey, ref.key, ref.key);
      return ref;
    }
    const name = n.kind === K.Index ? this.nameIn(n.b!) : "", isNamed = name !== "";
    if (isNamed) n.str = name;
    const ref = new Ref(n.kind === K.Index && !isNamed ? R.Elem : n.has(F.Private) ? R.Private : R.Prop, n);
    ref.obj = this.changes(n.a!, n.b) ? this.intoTemp(n.a!) : this.before(n.a!, later);
    if (n.has(F.Optional)) this.jumpIf(Op.JNullish, ref.obj, this.nil!);
    if (n.has(F.Optional)) this.count(n.aux);
    if (ref.kind === R.Private) ref.key = this.loadName(n.str, n.pos, ANY, false);
    if (isNamed) this.requireSet(n.b!);
    if (isNamed && reads && this.isExact && n.b!.kind === K.Ident) {
      const key = this.loadString(this.temp(), name);
      this.op(Op.RequireCoercible, ref.obj);
      this.op(Op.ToKey, key, key);
    }
    if (ref.kind !== R.Elem) return ref;
    ref.key = this.before(n.b!, later);
    if (reads && n.b!.kind > K.Str) {
      const key = this.temp();
      if (!this.isExact) this.after(n.a!, n);
      this.op(Op.RequireCoercible, ref.obj);
      this.op(Op.ToKey, key, ref.key);
      ref.key = key;
    }
    return ref;
  }

  /** What a computed key comes to, if that is known and no index. */
  nameIn(key: Node): string {
    const found = key.kind === K.Ident ? this.find(key.str) : null;
    const text = key.kind === K.Str ? key.str : found === null || found.dynamic ? "" : (found.v?.text ?? "");
    return text !== "" && typeof keyOfString(text) === "string" ? text : "";
  }

  requireSet(key: Node): void {
    const mark = this.next;
    if (key.kind === K.Ident) this.atName(key);
    if (key.kind === K.Ident && this.mayBeUnset(this.find(key.str).v!, key.pos)) this.expr(key, ANY);
    this.next = mark;
  }

  /** A variable of a function around this one, or `Symbol.x` */
  mayBeSymbol(key: Node): boolean {
    if (this.isCrowded()) return false;
    if (key.kind === K.Dot) return key.a!.kind === K.Ident && key.a!.str === "Symbol";
    const v = key.kind === K.Ident ? this.find(key.str).v : undefined;
    return v !== undefined && (v === null || v.getsSymbol || (v.scope.func !== this.f && !v.isParameter));
  }

  getProp(dst: i32, obj: i32, name: string): void {
    const key = keyOfString(name);
    if (typeof key === "number") this.op(Op.GetElem, dst, obj, this.loadNumber(ANY, key));
    else if (this.isCrowded()) this.op(Op.GetElem, dst, obj, this.loadString(ANY, name));
    else this.op(key === "length" ? Op.GetLength : Op.GetProp, dst, obj, this.cache(key));
  }

  /** The next instruction follows `operand`, and is what `n` stands for. */
  after(operand: Node, n: Node): void {
    const { source, text } = this.f.origin;
    this.quote(source.isAsWritten ? spotAfter(operand, n, text.bytes) : lastPlaceIn(operand, text.bytes), n.pos, n.end);
  }

  atName(n: Node): void {
    this.exactly(n.end, n.pos, n.end);
  }

  private readonly chains = new Map<Node, i32>();
  private readonly joined = new Set<Node>();
  private readonly added = new Set<Node>();

  /** Has to see the outermost of the operators first. */
  noteOperators(n: Node, isAdded: boolean = false): void {
    if (!this.isExact) return;
    if (isAdded) this.added.add(n);
    if (n.kind === K.Binary && !this.joined.has(n)) noteJoined(n, isAdded, this.joined);
    noteChain(n, this.chains);
  }

  atOperator(n: Node, reckoned: boolean | null = null): void {
    if (!this.isExact) return this.markOnce(n.pos);
    if (this.joined.has(n) || n.op === T.EqEq || n.op === T.EqEqEq || (reckoned ?? isReckoned(n))) return;
    this.quote(this.chains.get(n) ?? n.pos, n.pos, n.end);
  }

  /** `spine`: the operators down the left side. Concatenations are placed before anything of them is computed. */
  beforeOperands(spine: Node[]): void {
    if (!this.isExact) return;
    for (let i = 0; i < spine.length; i++) {
      const e = spine[i];
      noteChain(e, this.chains);
      if (e.op !== T.Plus || (i > 0 && spine[i - 1].op === T.Plus)) continue;
      if (i > 0) this.noteOperators(e);
      if (this.joined.has(e) && !this.added.has(e)) this.quote(this.chains.get(e) ?? e.pos, e.pos, e.end);
    }
  }

  atRightSide(n: Node): void {
    this.quote(this.isExact ? startAfterOperator(n.b!, this.f.origin.text.bytes) : n.b!.pos, n.pos, n.end);
  }

  /** An accessor is called from the start of `whole`. */
  private beforePrivate(whole: Node, position: i32): void {
    this.quote(whole.pos, whole.pos, whole.end);
    this.sayWhere();
    this.quote(position, whole.pos, whole.end);
  }

  /** The next instruction is said to be at the end of the function. */
  atTheEnd(): void {
    const { node, origin } = this.f;
    const body = node.kind === K.Func ? node.a : node;
    this.mark(origin.source.isAsWritten || body === null ? node.end : lastPlaceAfter(body, true, origin.text.bytes));
  }

  private eitherWay(ref: Ref, ifAdded: () => void, otherwise: () => void): void {
    const [plain, done] = [new Label(), new Label()];
    this.jumpIf(Op.JNullish, ref.added, plain);
    ifAdded();
    this.jump(done);
    this.place(plain);
    otherwise();
    this.place(done);
  }

  get(ref: Ref, dst: i32, isPlaced: boolean = true): i32 {
    const n = ref.node;
    if (ref.kind <= R.Global && ref.added === ANY) return this.loadName(n.str, n.pos, dst, false);
    const r = this.target(dst);
    if (ref.added !== ANY) {
      this.eitherWay(
        ref,
        () => this.op(Op.GetResolved, r, ref.added, this.string(n.str), 0),
        () => void this.loadFound(ref.found!, n.str, n.pos, r, false),
      );
      return r;
    }
    if (!this.isExact) this.after(n.a ?? n, n);
    else if (ref.kind === R.Private) this.beforePrivate(n, spotAfter(n.a!, n, this.f.origin.text.bytes));
    else if (ref.kind !== R.Dynamic && isPlaced) this.after(n.a!, n);
    if (ref.kind === R.Dynamic) this.op(Op.GetResolved, r, ref.obj, this.string(n.str), 0);
    else if (ref.kind === R.Prop) this.getProp(r, ref.obj, n.str);
    else if (ref.kind === R.Elem && this.mayBeSymbol(n.b!)) this.op(Op.GetKeyed, r, ref.obj, this.cache(""), ref.key);
    else if (ref.kind === R.Elem) this.op(Op.GetElem, r, ref.obj, ref.key);
    else if (ref.kind === R.Private) this.op(Op.GetPrivate, r, ref.obj, this.privateCache(ref.node.str), ref.key);
    else if (ref.kind === R.Super) this.op(Op.GetSuper, r, ref.home, ref.obj, ref.key);
    if (ref.kind === R.Elem) this.survey(r, n.pos);
    return r;
  }

  private setGlobal(ref: Ref, src: i32): void {
    const name = ref.node.str;
    if (ref.obj !== ANY) {
      const exists = new Label();
      this.jumpIf(Op.JTrue, ref.obj, exists);
      this.throwError(1, name + " is not defined");
      this.place(exists);
    }
    this.op(Op.SetGlobal, this.sharedCache("=" + name, name), src, this.strict ? 1 : 0);
  }

  put(ref: Ref, src: i32, whole: Node = ref.node, spot: i32 = Store.AsWritten): void {
    if (ref.added === ANY) return this.putPlainly(ref, src, whole, spot);
    this.atName(ref.node);
    this.eitherWay(
      ref,
      () => this.op(Op.SetResolved, ref.added, this.string(ref.node.str), src, this.strict ? 1 : 0),
      () => this.putPlainly(ref, src, whole, spot),
    );
  }

  private skipsTest = false;

  private isFixed(v: Variable): boolean {
    return v.kind === BindingKind.Const || v.kind === BindingKind.Import || (v.kind === BindingKind.FunctionName && this.strict);
  }

  /** That is found out before anything is computed. */
  private isPlainlyFixed(ref: Ref): boolean {
    const v = ref.kind === R.Variable ? ref.found!.v! : null;
    return v !== null && v.scope.func === this.f && v.kind !== BindingKind.Import && this.isFixed(v);
  }

  isElsewhere(n: Node): boolean {
    return this.isExact && n.kind === K.Ident && !this.isLocal(this.find(n.str));
  }

  private atStore(ref: Ref, whole: Node, spot: i32): void {
    const n = ref.node;
    if (spot === Store.Nowhere) return;
    if (n.kind === K.Ident && spot < 0) this.atName(n);
    else if (ref.kind === R.Private) this.beforePrivate(whole, spot < 0 ? spotAfter(n.a!, whole, this.f.origin.text.bytes) : spot);
    else if (spot < 0) this.after(n.a!, whole);
    else this.quote(spot, Math.min(whole.pos, spot), whole.end);
  }

  private putPlainly(ref: Ref, src: i32, whole: Node, spot: i32): void {
    const n = ref.node;
    if (ref.kind !== R.Variable && this.isExact) this.atStore(ref, whole, spot);
    else if (ref.kind !== R.Variable) this.after(n.a ?? n, whole);
    if (ref.kind === R.Variable) {
      const v = ref.found!.v!, fixed = this.isFixed(v), mayBeUnset = this.mayBeUnset(v, n.pos), isElsewhere = this.isElsewhere(n);
      if (spot === Store.AsWritten && (fixed || isElsewhere || mayBeUnset)) this.atName(n);
      if (mayBeUnset && !this.skipsTest) this.loadFound(ref.found!, n.str, n.pos, ANY, false);
      if (spot >= 0 && isElsewhere && !this.isPlainlyFixed(ref)) this.atStore(ref, whole, spot);
      if (fixed) this.roughly(n.pos);
      if (fixed) this.throwError(0, READ_ONLY);
      else if (v.kind !== BindingKind.FunctionName) this.write(ref.found!, src);
    } else if (ref.kind === R.Global) this.setGlobal(ref, src);
    else if (ref.kind === R.Prop && this.isCrowded()) this.op(Op.SetElem, ref.obj, this.loadString(ANY, n.str), src, this.strict ? 1 : 0);
    else if (ref.kind === R.Dynamic) this.assignByName(ref.obj, n.str, src);
    else if (ref.kind === R.Prop) {
      if (this.begun !== null && whole.kind === K.Assign && whole.op === T.Assign) this.makeRoomFor(n);
      this.op(Op.SetProp, ref.obj, this.cache(keyOfString(n.str)), src, this.strict ? 1 : 0);
    } else if (ref.kind === R.Elem && this.mayBeSymbol(n.b!)) this.op(Op.SetKeyed, ref.obj, this.cache(""), src, ref.key, this.strict ? 1 : 0);
    else if (ref.kind === R.Elem) this.op(Op.SetElem, ref.obj, ref.key, src, this.strict ? 1 : 0);
    else if (ref.kind === R.Private) this.op(Op.SetPrivate, ref.obj, this.privateCache(ref.node.str), src, ref.key);
    else if (ref.kind === R.Super) this.op(Op.SetSuper, ref.home, ref.obj, ref.key, src, (this.strict ? 1 : 0) + (n.kind === K.Dot ? 2 : 0), this.cache(keyOfString(n.str)));
  }

  private testFirst(ref: Ref): boolean {
    if (!conventions.goesByBun || ref.kind !== R.Variable || ref.added !== ANY || this.isLocal(ref.found!) || !this.mayBeUnset(ref.found!.v!, ref.node.pos)) return false;
    const mark = this.next;
    this.loadFound(ref.found!, ref.node.str, ref.node.pos, ANY, false);
    this.next = mark;
    return true;
  }

  /** The register of the variable, if assigning to it is nothing but a move. */
  private home(ref: Ref): i32 {
    const v = ref.kind === R.Variable ? ref.found!.v! : null;
    if (v === null || v.inHeap() || v.kind === BindingKind.Const || v.kind >= BindingKind.FunctionName || this.mayBeUnset(v, ref.node.pos))
      return ANY;
    return v.index;
  }

  /** `loop`: where the loop is said to be whose head it is, or `ANY` in a pattern */
  assignTo(target: Node, compute: (dst: i32) => i32, isDeclared: boolean, loop: i32, isBesideRest: boolean): void {
    const mark = this.next;
    const ref = this.reference(target, this.anything, false);
    const isName = target.kind === K.Ident, isInPattern = loop === ANY && !isDeclared;
    if (isInPattern && (!isName || (this.isElsewhere(target) && !isBesideRest))) this.atName(target);
    const spot = isName ? (isDeclared || loop === ANY ? target.end : loop) : isInPattern ? Store.Nowhere : Store.AsWritten;
    const value = compute(ANY);
    this.skipsTest = loop !== ANY && conventions.goesByBun;
    this.put(ref, value, ref.node, spot);
    this.skipsTest = false;
    this.next = mark;
  }

  readonly anything = new Node(K.Update, 0);

  arithmetic(op: T, dst: i32, left: i32, right: Node, before: () => void): void {
    const form = isSmall(right) ? immediateForm(op) : Op.Mov;
    const operand = form !== Op.Mov ? right.num | 0 : this.expr(right, ANY);
    before();
    this.op(form !== Op.Mov ? form : ((Op.Add + op - T.Plus) as Op), dst, left, operand);
  }

  /** What is wrong with the value is said to be where it comes from. */
  forPattern(n: Node): i32 {
    const value = this.intoTemp(n), last = lastEvaluated(n);
    if (last.kind === K.Ident && last.str !== "undefined") this.roughly(last.pos);
    return value;
  }

  assignment(n: Node, dst: i32, declares: boolean = false): i32 {
    const left = n.a!;
    const right = n.b!;
    if (left.kind === K.ArrayPat || left.kind === K.ObjectPat) {
      const value = this.forPattern(right);
      this.pattern(left, value, false);
      return this.move(dst, value);
    }
    const isElsewhere = this.isElsewhere(left);
    if (isElsewhere && n.op === T.Assign && left.has(F.Paren)) this.exactly(n.pos + left.str.length, left.pos, left.end);
    else if (isElsewhere && (this.strict || !declares)) this.atName(left);
    const ref = this.reference(left, right, n.op !== T.Assign);
    const home = this.home(ref);
    const name = this.nameGivenBy(left);
    if (n.op === T.Assign) {
      const isTested = !declares && this.testFirst(ref), into = home !== ANY && writesLast(right) ? home : ANY;
      const value = left.kind === K.Ident ? this.valueFor(left.str, right, name, into) : this.named(right, name, into);
      this.skipsTest = isTested;
      this.put(ref, value, this.isExact && left.has(F.Paren) ? left : n);
      this.skipsTest = false;
      return this.move(dst, value);
    }
    const spot = this.isExact ? spotOfAssignment(n, this.f.origin.text.bytes) : Store.AsWritten, whole = this.isExact ? n : ref.node;
    if (n.op < T.AndAndEq) {
      const old = this.get(ref, this.changes(left, right) ? this.temp() : ANY);
      const r = home !== ANY ? home : this.temp();
      this.noteOperators(right, n.op === T.PlusEq);
      this.arithmetic((n.op - T.PlusEq + T.Plus) as T, r, old, right, () => {
        this.roughly(n.pos);
        if (conventions.goesByBun && this.isPlainlyFixed(ref)) this.throwError(0, READ_ONLY);
        if (isElsewhere) this.quote(spot, n.pos, n.end);
      });
      this.put(ref, r, whole, spot);
      return this.move(dst, r);
    }
    const r = this.get(ref, this.temp());
    const done = new Label();
    this.jumpIf(n.op === T.AndAndEq ? Op.JFalse : n.op === T.OrOrEq ? Op.JTrue : Op.JNotNullish, r, done);
    this.move(r, this.named(right, name, r));
    this.put(ref, r, whole, spot);
    this.place(done);
    return this.move(dst, r);
  }

  update(n: Node, dst: i32, used: boolean): i32 {
    const spot = this.isExact ? spotOfUpdate(n, this.f.origin.text.bytes) : Store.AsWritten, whole = this.isExact ? n : erased(n.a!);
    if (this.isElsewhere(n.a!)) this.quote(spot, n.pos, n.end);
    else if (n.a!.kind === K.Ident && used && !n.has(F.Prefix)) this.atName(n.a!);
    const ref = this.reference(n.a!, null, true);
    const op = n.op === T.Inc ? Op.Inc : Op.Dec;
    const home = this.home(ref);
    const isQuoted = conventions.goesByBun && ref.kind === R.Variable && ref.added === ANY && !this.isLocal(ref.found!) && (!used || n.has(F.Prefix));
    const sign = n.op === T.Inc ? "++" : "--", title = !isQuoted ? "" : n.has(F.Prefix) ? sign + ref.node.str : ref.node.str + sign;
    const now = home !== ANY ? home : isQuoted ? this.loadFound(ref.found!, title, ref.node.pos, this.temp(), false) : this.get(ref, this.temp());
    if (conventions.goesByBun && this.isPlainlyFixed(ref)) {
      this.roughly(ref.node.pos);
      this.throwError(0, READ_ONLY);
    }
    if (!used || n.has(F.Prefix)) {
      this.op(op, now);
      this.put(ref, now, whole, spot);
      return this.move(dst, now);
    }
    const old = this.temp();
    this.op(Op.ToNumeric, old, now);
    this.move(now, old);
    this.op(op, now);
    this.put(ref, now, whole, spot);
    return this.move(dst, old);
  }
}
