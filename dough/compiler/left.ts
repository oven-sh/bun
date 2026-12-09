"use dough";
// What an ordinary guest has and cannot be compiled is left to JavaScript. Its text goes in the stub of the module, and `%left` is the object by which both sides get at each other.
import { F, K, Node, T } from "./ast.ts";
import { Diag, Module, writtenAt } from "./ir.ts";
import { HAD_DEFAULT, WAS_ASYNC, WAS_STAR } from "./marks.ts";
import { Names, declaredNames, defaultNameIn } from "./names.ts";
import { parseModule } from "./parser.ts";
import { Program } from "./program.ts";
import { usesThis } from "./plainer.ts";
import { isCommonJs, isMovedUp, raiseConstants } from "./printed.ts";
import { mayBeUsedEarly, named, partsOf, statement } from "./sugar.ts";
import { Stage, keyOf } from "./surmise.ts";

export const LEFT = "%left";
const STEP = "%step";
const FINAL = ["trusted", "no-js", "no-throw", "no-alloc", "no-context", "total", "policy", "secret", "script"];

export function inner(top: Node): Node {
  return top.kind === K.ExportDecl || top.kind === K.ExportDefault ? top.a! : top;
}

function has(n: Node, isIt: (part: Node) => boolean, goesInto: (part: Node) => boolean = () => true): boolean {
  return isIt(n) || partsOf(n).some(part => (goesInto(part) ? has(part, isIt, goesInto) : isIt(part)));
}

function isOutside(n: Node): boolean {
  return n.kind !== K.Func;
}

function waits(n: Node): boolean {
  return n.kind === K.Await || (n.kind === K.ForOf && n.has(F.Async)) || (n.kind === K.Var && (n.op === T.Var || n.has(F.Async)));
}

function closing(rest: string): string {
  return rest.slice(0, rest.lastIndexOf(")") + 1);
}

export function anyAt(n: Node): Node {
  const t = new Node(K.TRef, n.pos);
  t.str = "any";
  t.end = n.pos;
  return t;
}

function member(name: string, at: Node): Node {
  const n = new Node(K.Dot, at.pos);
  n.end = at.pos;
  n.a = named(LEFT, n);
  n.str = name;
  return n;
}

/** One statement for each variable */
function apart(top: Node): Node[] {
  const s = inner(top);
  if (s.kind !== K.Var || s.list.length === 1) return [top];
  return s.list.map(d => {
    const one = new Node(K.Var, d.pos), out = new Node(K.ExportDecl, d.pos);
    [one.op, one.flags, one.end, out.end, out.a] = [s.op, s.flags, d.end, d.end, one];
    one.list.push(d);
    return top === s ? one : out;
  });
}

/** The parts of `n` in which `name` means what it means around `n` */
function partsWith(n: Node, name: string): Node[] {
  const declares = (part: Node | null): boolean => {
    const names = new Set<string>();
    if (part !== null) declaredNames(part, names);
    return names.has(name);
  };
  const isHoisted = (part: Node | null): boolean => part?.kind === K.Var && part!.op === T.Var;
  if (n.kind === K.Func) return n.list.some(declares) ? [] : partsOf(n).filter(part => part !== n.a || part.kind !== K.Block || !has(part, each => isHoisted(each) && declares(each), isOutside));
  if (n.kind === K.Block) return n.list.some(each => !isHoisted(each) && declares(each)) ? [] : n.list.slice();
  if (n.kind === K.Try) return partsOf(n).filter(part => (part !== n.b && part !== n.c) || !declares(n.b));
  return n.kind >= K.For && n.kind <= K.ForOf && n.a?.kind === K.Var && !isHoisted(n.a) && declares(n.a) ? [] : partsOf(n);
}

/** What has no name gets that of the variable. */
function returning(name: string, value: string): string {
  return name === "" || name === "__proto__" ? "return (" + value + ");" : "return { " + name + ": (" + value + '), "": 0 }.' + name + ";";
}

/** The names before `.prototype` */
export function openedIn(n: Node): string[] {
  const all: string[] = [];
  has(n, part => part.kind === K.Dot && part.str === "prototype" && all.push(part.a!.str) < 0);
  return all;
}

/** What a module has left */
export class Remains {
  readonly variables: string[] = [];
  /** Where they begin */
  readonly texts = new Map<int, string>();
  readonly entries: string[] = [];
  /** What the texts name */
  readonly used = new Set<string>();
  readonly members = new Set<string>();
  readonly opened: string[] = [];

  put(pos: int, text: string): void {
    this.texts.set(pos, (this.texts.get(pos) ?? "") + text);
  }

  /** Each on the line on which it has been written. A generator halts at the declarations, until native code has got there. */
  textAfter(first: string, src: string): string {
    let all = first + ";const $$g = (function* () { yield {" + this.entries.join() + "};" + this.variables.join(""), lines = 0, counted = 0, written = all.split("\n").length - 1;
    for (const [pos, text] of [...this.texts].sort((a, b) => a[0] - b[0])) {
      for (; counted < pos; counted++) if (src.charCodeAt(counted) === 10) lines++;
      all += "\n".repeat(Math.max(lines - written, 0)) + text;
      written = Math.max(lines, written) + text.split("\n").length - 1;
    }
    return all + '\n})(), $$left = $$g.next().value; let $$at = 0; $$left["' + STEP + '"] = (i, v) => { if (i !== $$at++) throw new Error("Out of step"); $$g.next(v); }; $$g.next();';
  }
}

class Leaving {
  private readonly steps: Node[] = [];
  readonly out = new Remains();
  private readonly names = new Names();

  constructor(
    private readonly m: Module,
    private readonly strikes: (n: Node) => int,
  ) {}

  private text(n: Node): string {
    return this.m.src.slice(n.pos, n.end);
  }

  /** An expression does not know the parentheses that it begins with. */
  private after(word: string, from: int): int {
    return this.m.src.indexOf(word, from) + word.length;
  }

  private note(n: Node): void {
    for (const name of this.names.of(n).used) this.out.used.add(name);
    has(n, part => part.kind === K.Dot && this.out.members.add(part.str).size < 0);
    this.out.opened.push(...openedIn(n));
  }

  /** A call of what has `body`, which begins at `from` */
  private thunk(n: Node, from: int, body: string): Node {
    this.note(n);
    this.out.put(from, "function _$l" + n.pos + "() {" + (usesThis(n) && !isCommonJs(this.m.ast) ? "return function () {" + body + "}.call(null);" : body) + "}");
    this.out.entries.push("_$l" + n.pos);
    const call = statement("_0();", [member("_$l" + n.pos, n)], n);
    call.a!.end = n.kind === K.Call || n.kind === K.New ? n.end : n.pos;
    return call;
  }

  /** JavaScript's variable gets `value`. */
  private step(value: Node, at: Node): Node {
    const made = statement("_0(0, _1);", [member(STEP, at), value], at);
    made.a!.end = at.pos;
    this.steps.push(made.a!.list[0]);
    return made;
  }

  private constant(top: Node, name: string, value: Node, into: Node[]): void {
    const made = statement("const it = _0;", [value], top);
    made.list[0].a!.str = name;
    made.list[0].c = anyAt(top);
    if (top.kind !== K.ExportDecl) into.push(made);
    else (top.a = made), into.push(top);
    if (top.kind === K.ExportDefault) (top.a = named(name, top)), into.push(top);
  }

  private function(top: Node, name: string, text: string, into: Node[]): void {
    this.note(inner(top));
    this.out.put(inner(top).pos, text);
    this.out.entries.push("get " + name + "() { return " + name + "; }");
    this.declared.add(name);
    this.constant(top, name, member(name, top), into);
  }

  /** By the texts */
  private readonly declared = new Set<string>();

  private method(m: Node): void {
    const f = m.b!, isVague = this.strikes(m) > 1 || f.has(F.Star), from = this.m.src.indexOf(f.targs.length > 0 ? "<" : "(", m.a!.end);
    this.note(f);
    this.out.put(from, (f.has(F.Async) ? "async function" : "function") + (f.has(F.Star) ? "*" : "") + " _$l" + m.pos + this.m.src.slice(from, f.end));
    this.out.entries.push("_$l" + m.pos);
    const back = statement("return _0.call(this);", [member("_$l" + m.pos, m)], f);
    for (const p of f.list.slice()) {
      const i = f.list.indexOf(p);
      if (p.a!.kind === K.This) continue;
      p.a = named("%p" + i, p);
      if (p.b !== null) p.flags |= F.Optional | HAD_DEFAULT;
      p.b = null;
      if (!p.has(F.Rest) && (isVague || p.c === null)) p.c = anyAt(p);
      const spread = new Node(K.Spread, p.pos);
      spread.a = named("%p" + i, p);
      back.a!.list.push(p.has(F.Rest) ? spread : spread.a);
    }
    if (!m.has(F.Setter) && (isVague || f.b === null)) f.b = anyAt(f);
    m.flags &= ~(F.Async | F.Star);
    f.flags = (f.flags & ~(F.Async | F.Star)) | (f.has(F.Async) ? WAS_ASYNC : 0) | (f.has(F.Star) ? WAS_STAR : 0);
    f.a!.list.length = 0;
    f.a!.list.push(back);
  }

  private vagueType(name: string, at: Node): Node {
    const t = new Node(K.TypeAlias, at.pos);
    t.end = at.pos;
    t.str = name;
    t.a = anyAt(at);
    t.more().targs.push(...at.targs);
    return t;
  }

  private one(top: Node, first: Node[], rest: Node[]): void {
    const s = inner(top), isLeft = this.strikes(s) > 0;
    if (s.kind === K.FuncDecl && isLeft) {
      if (s.a!.str !== "") return this.function(top, s.a!.str, this.text(s), first);
      const name = (s.a!.str = "_$l" + s.pos), at = this.after(s.a!.has(F.Star) ? "*" : "function", s.pos);
      this.out.variables.push("Object.defineProperty(" + name + ', "name", { value: "' + defaultNameIn(this.m.path) + '" });');
      return this.function(top, name, this.m.src.slice(s.pos, at) + " " + name + this.m.src.slice(at, s.end), first);
    }
    if (s.kind === K.ClassDecl && isLeft) {
      rest.push(this.vagueType(s.a!.str, s.a!));
      return this.constant(top, s.a!.str, this.thunk(s, s.pos, this.m.src.slice(Math.min(s.a!.c?.pos ?? top.pos, top.pos), top.pos) + this.text(s) + " return " + s.a!.str + ";").a!, rest);
    }
    if (s.kind === K.ClassDecl) for (const m of s.a!.list) if (this.strikes(m) > 0) this.method(m);
    if ((s.kind === K.TypeAlias || s.kind === K.Interface) && isLeft) {
      s.kind = K.TypeAlias;
      s.a = anyAt(s);
      s.list.length = s.more().list2.length = 0;
    }
    const only = s.kind === K.Var && s.op === T.Const && s.list.length === 1 ? s.list[0] : null;
    if (only !== null && this.strikes(only) > 0 && only.b!.kind === K.Func && only.a!.kind === K.Ident) {
      rest.push(this.step(named("undefined", s), s));
      return this.function(top, only.a!.str, "yield; const " + this.text(only) + ";", rest);
    }
    for (const d of s.kind === K.Var ? s.list.slice() : []) {
      const from = this.after("=", (d.c ?? d.a!).end);
      if (this.strikes(d) > 0 && d.b !== null) d.b = this.thunk(d.b, from, returning(d.a!.kind === K.Ident ? d.a!.str : "", this.m.src.slice(from, d.end))).a;
      if (this.strikes(d) > 1) d.c = anyAt(d);
    }
    const from = this.after("default", top.pos);
    if (isLeft && top.kind === K.ExportDefault) top.a = this.thunk(s, from, returning("default", this.m.src.slice(from, s.end) + closing(this.m.src.slice(s.end, top.end)))).a;
    rest.push(isLeft && top === s && s.kind < K.Import ? this.thunk(s, s.pos, this.text(s)) : top);
  }

  /** The variable is JavaScript's. False if something else has its name. */
  private move(name: string, all: Node[]): boolean {
    const s = all.find(each => each.kind === K.Var && each.list.length === 1 && each.list[0].a!.str === name), d = s?.list[0];
    const binds = (n: Node): boolean => n !== d && ((n.kind === K.Decl || n.kind === K.Param ? has(n.a!, part => part.kind === K.Ident && part.str === name) : false) || ((n.kind === K.Func || n.kind === K.Class) && n.str === name) || (n.kind === K.Enum && n.list.some(e => e.str === name)));
    const isBound = (n: Node): boolean => binds(n) || partsWith(n, name).some(isBound);
    if (d === undefined || all.some(each => isBound(each) || each.list.some(e => e.kind === K.ExportSpec && e.str === name))) return false;
    const visit = (n: Node): void => {
      if (n.kind >= K.TypeAlias) return;
      if (n.kind === K.Prop) n.flags &= ~F.Shorthand;
      if ((n.kind === K.Call || n.kind === K.Tagged) && n.a!.kind === K.Ident && n.a!.str === name) n.a = statement("(0, _0);", [n.a!], n).a;
      if ((n.kind === K.Assign || n.kind === K.AssignPat) && n.a!.kind === K.Ident && n.a!.str === name && n.b!.kind === K.Func) n.b!.raw ||= name;
      if (n.kind === K.Ident && n.str === name) (n.a = member(name, n).a), (n.kind = K.Dot);
      else for (const part of partsWith(n, name)) if (part !== n.a || (n.kind !== K.Prop && n.kind !== K.Member) || n.has(F.Computed)) visit(part);
    };
    if (d.b?.kind === K.Func) d.b!.raw ||= name;
    const at = all.indexOf(s!);
    all[at + 1].a!.list[1] = d.b ?? named(s!.op === T.Var ? name : "undefined", d);
    all.splice(at, 1);
    all.forEach(visit);
    this.out.entries.push("get " + name + "() { return " + name + "; }", "set " + name + "(" + name + "$) { " + name + " = " + name + "$; }");
    return true;
  }

  /** What Bun has before its time, and may be used then. The text that is left goes by the order in which it is written. */
  private thereEarly(tops: Node[]): string[] {
    const raised = tops.slice(), names = new Set<string>();
    raiseConstants(raised, (from, to) => this.m.src.slice(from, to));
    for (const [i, top] of tops.entries()) {
      if (inner(top).kind === K.Enum) names.add(inner(top).str);
      else if (isMovedUp(top) || raised.indexOf(top) < i) declaredNames(inner(top), names);
    }
    return [...names].filter(name => mayBeUsedEarly(name, this.m.ast.list.find(s => inner(s).str === name || inner(s).a?.str === name || inner(s).list.some(d => d.a?.str === name))!, this.m.ast));
  }

  /** False if it is all or nothing */
  run(): boolean {
    const list = this.m.ast.list, first: Node[] = [], rest: Node[] = [], assigned = new Set<string>(list.flatMap<string>(top => [...this.names.of(top).assigned]));
    const isOverload = (top: Node): boolean => inner(top).kind === K.FuncDecl && inner(top).a!.has(F.Declare) && list.some(o => inner(o).kind === K.FuncDecl && inner(o).a!.str === inner(top).a!.str && this.strikes(inner(o)) > 0);
    const tops = list.slice(1).filter(each => !isOverload(each)).flatMap<Node>(apart), early = this.thereEarly(tops);
    for (const top of tops) this.one(top, first, rest);
    if (this.m.src.includes("__PURE__") || [...this.declared].some(name => assigned.has(name)) || early.some(name => this.declared.has(name) || this.out.used.has(name))) return false;
    const all: Node[] = [], moved: string[] = [];
    for (const top of rest) {
      const s = inner(top), declared = new Set<string>();
      if (s.kind >= K.Var) declaredNames(s, declared);
      if (s.kind === K.Enum) declared.add(s.str);
      if (s.kind === K.Namespace && this.out.used.has(s.str)) return false;
      all.push(top);
      for (const name of s.has(F.Declare) || s.a?.has(F.Declare) === true ? [] : [...declared].filter(it => this.out.used.has(it) && !this.declared.has(it))) {
        const step = this.step(named(name, s), s), text = (s.kind === K.Enum || (s.kind === K.Var && s.op === T.Var) ? "var " : "let ") + name + " = yield;";
        if (assigned.has(name) && (s.kind !== K.Var || s.op === T.Const)) return false;
        if (assigned.has(name)) moved.push(name);
        if (s.kind === K.FuncDecl) this.out.variables.push(text);
        else this.out.put(s.pos, text);
        if (s.kind === K.ClassDecl) s.a!.list.unshift(statement("(class { static { _0; } });", [step], s).a!.list[0]);
        else (s.kind === K.FuncDecl ? first : all).push(step);
      }
    }
    if (!moved.every(name => this.move(name, all))) return false;
    let count = 0;
    for (const top of [...first, ...all]) has(top, part => this.steps.includes(part) && (part.num = count++) < 0);
    list.length = 1;
    list.push(...first, ...all);
    return true;
  }
}

function isFinal(d: Diag): boolean {
  return FINAL.includes(d.code) && !d.message.startsWith("'$") && !d.message.startsWith("'use ");
}

/** In the program, if the library has been called from there */
function placeOf(d: Diag): [Module, int] {
  let m = d.module.origin ?? d.module, pos = d.module.origin === null ? d.pos : d.module.originPos;
  for (let f = d.fn; !m.isUsual && f !== null && f.from !== null; f = f.from) {
    m = f.from.module.origin ?? f.from.module;
    pos = f.from.module.origin === null ? f.fromPos : f.from.module.originPos;
  }
  return [m, pos];
}

/** Outlasts the rounds of lowering, and the guesses. */
export class Left {
  private readonly strikes = new Map<string, int>();
  private readonly modules = new Set<string>();
  readonly reasons: string[] = [];
  /** The outlines of the types whose values are JavaScript's */
  readonly blurred = new Set<string>();
  private isNew = false;

  get isUsed(): boolean {
    return this.strikes.size + this.modules.size > 0;
  }

  isWhole(path: string): boolean {
    return this.modules.has(path);
  }

  private readonly classes = new Map<string, Gc<Node[]>>();

  /** As they have been written */
  classesIn(m: Module): Gc<Node[]> {
    if (!this.classes.has(m.path)) this.classes.set(m.path, parseModule(m.src, true).list.map(inner).filter(s => s.kind === K.ClassDecl).map(s => s.a!));
    return this.classes.get(m.path)!;
  }

  /** What has been written at the top, runs, and has not been left */
  standingIn(m: Module): Node[] {
    const isLeft = (n: Node): boolean => this.strikes.has(keyOf(m.path, n.pos, n.kind));
    return parseModule(m.src, true).list.slice(1).filter(top => top.pos < (m.written < 0 ? m.src.length : m.written) && inner(top).kind < K.Import && !isLeft(inner(top)) && !(inner(top).kind === K.Var && isLeft(inner(top).list[0])));
  }

  canGo(s: Node): boolean {
    return s.kind === K.FuncDecl || s.kind === K.ClassDecl ? s.a!.str !== "" : !has(s, waits, isOutside) && (s.kind !== K.Var || (s.list.length === 1 && s.list[0].b !== null));
  }

  weighings = 0;
  rounds = 0;
  /** How often functions seem to run, and what it costs that something is native and what has used it is not */
  readonly heat = new Map<string, number>();
  readonly owed = new Map<string, number>();

  hasNews(): boolean {
    const was = this.isNew;
    this.isNew = false;
    return was;
  }

  /** Before the hints are put in. False if the module has to be read again. */
  apply(m: Module): boolean {
    if (![...this.strikes.keys()].some(key => key.startsWith(m.path + ":"))) return true;
    const leaving = new Leaving(m, n => this.strikes.get(keyOf(m.path, n.pos, n.kind)) ?? 0);
    if (leaving.run()) m.remains = leaving.out;
    else this.modules.add(m.path);
    return m.remains !== null;
  }

  private strike(m: Module, n: Node, most: int, now: Set<string>, isHard: boolean = false): boolean {
    const key = keyOf(m.path, n.pos, n.kind), before = this.strikes.get(key) ?? 0;
    if (now.has(key)) return true;
    if (before >= most) return false;
    now.add(key);
    this.strikes.set(key, isHard ? most : before + 1);
    return true;
  }

  /** JavaScript cannot extend what is native, unless there is nothing in it. */
  private strikeClass(p: Program, m: Module, s: Node, now: Set<string>): boolean {
    const above = s.a!.a === null ? null : p.superclass(s.a!.a, m), there = above?.module.isUsual === true ? above!.module : null;
    const decl = there === null ? undefined : parseModule(there.src, true).list.map(inner).find(other => other.kind === K.ClassDecl && other.a!.str === above!.name);
    const isHollow = decl?.a!.has(F.Abstract) === true && decl!.a!.a === null && decl!.a!.list.every(it => it.has(F.Abstract));
    if (isHollow) this.blur([there!.path + ":" + above!.name], now);
    else if (decl !== undefined) this.strikeClass(p, there!, decl, now);
    return s.a!.str !== "" && this.strike(m, s, 1, now);
  }

  /** `isHard`: its type is not believed either. */
  private leave(p: Program, m: Module, written: Node, pos: int, now: Set<string>, isHard: boolean): void {
    const isIn = (n: Node): boolean => n.pos <= pos && pos < n.end, top = written.list.find(isIn), s = top === undefined ? null : inner(top);
    let isDone = false;
    if (s?.kind === K.ClassDecl) {
      const it = s!.a!.list.find(isIn), isBound = (n: Node): boolean => n.kind === K.Super || (n.kind === K.Dot && n.has(F.Private)) || n.kind === K.PrivateName || (n.kind === K.Ident && n.str === "arguments");
      const canGo = it !== undefined && it.kind === K.Member && it.has(F.Method | F.Getter | F.Setter) && !it.has(F.Ctor | F.Abstract | F.Computed) && !it.a!.str.startsWith("#") && !has(it.b!, isBound);
      isDone = (canGo && this.strike(m, it!, 2, now, isHard)) || this.strikeClass(p, m, s!, now);
    } else if (s?.kind === K.Var) {
      const d = s!.list.find(isIn) ?? s!.list[0];
      isDone = !has(d, waits, isOutside) && this.strike(m, d, 2, now, isHard);
    } else if (s !== null && (s.kind < K.Import || s.kind === K.TypeAlias || s.kind === K.Interface)) {
      isDone = (s.kind === K.FuncDecl || !has(s, waits, isOutside)) && this.strike(m, s, 1, now);
    }
    if (!isDone) this.modules.add(m.path);
  }

  private blur(outlines: string[], now: Set<string>): boolean {
    for (const it of outlines) if (!this.blurred.has(it)) this.blurred.add(it), now.add(it);
    return outlines.some(it => now.has(it));
  }

  blurAll(outlines: string[]): boolean {
    return (this.isNew ||= this.blur(outlines, new Set<string>()));
  }

  /** If nothing else helps */
  takeAll(p: Program, tell: (d: Diag) => string): boolean {
    const places = p.diags.map(d => placeOf(d)[0]), before = this.modules.size;
    if (p.diags.some(isFinal) || places.some(m => !m.isUsual && !m.isLib)) return false;
    for (const m of places.every(it => it.isUsual) ? places : [...p.modules.values()]) if (m.isUsual) this.modules.add(m.path);
    this.reasons.push(...p.diags.map(tell));
    return (this.isNew ||= this.modules.size > before);
  }

  /** Whether there is less to compile from now on */
  take(p: Program, diags: Diag[], tell: (d: Diag) => string): boolean {
    const now = new Set<string>(), before = this.modules.size, written = new Map<Module, Node>();
    for (const d of diags) {
      const [m, pos] = placeOf(d);
      if (!m.isUsual || isFinal(d)) continue;
      const culprits = (p.types.guesses?.stage === Stage.Plain ? undefined : [...p.culprits].find(([why]) => d.message.endsWith(why))?.[1]) ?? [];
      if ([false, true].some(isAll => (!isAll || d.code !== "type") && this.blur(culprits.flatMap(t => p.outlinesToBlur(t, isAll)), now))) continue;
      if (!written.has(m)) written.set(m, parseModule(m.src, true));
      this.leave(p, m, written.get(m)!, writtenAt(m, pos), now, d.code === "lesson" || d.message.includes(" has not been a "));
      this.reasons.push(tell(d));
    }
    this.isNew ||= now.size > 0 || this.modules.size > before;
    return this.isNew;
  }
}
