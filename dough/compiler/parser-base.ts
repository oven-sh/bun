"use dough";
import { stackGuard } from "dough";
import { F, FuncNode, K, Node, SyntaxErr, T } from "./ast.ts";
import { Binder, D } from "./binder.ts";
import { Lexer } from "./lexer.ts";
import { Syntax, Text, W } from "./text.ts";

export const enum Ctx {
  Strict = 1,
  Async = 2,
  Generator = 4,
  NoIn = 8,
  InFunction = 16,
  InLoop = 32,
  InSwitch = 64,
  SuperProp = 128,
  SuperCall = 256,
  NewTarget = 512,
  /** `yield` and `await` expressions are refused in parameters. */
  InParams = 1024,
  /** A field initializer or a static block: no `arguments`. */
  ClassInit = 2048,
  /** `await` is neither a name nor an operator. */
  NoAwait = 4096,
  NoCondType = 8192,
  /** After `declare` */
  Ambient = 16384,
  /** Between `?` and `:` */
  InWhenTrue = 32768,
  /** Outside all functions of a module. */
  TopLevel = 65536,
}

export class Label {
  isLoop = false;
  constructor(
    readonly name: string,
    /** It comes directly after another one. */
    readonly isRepeated: boolean,
  ) {}
}

export function isStrictReserved(id: int): boolean {
  return id >= W.Implements && id <= W.Yield;
}

/** Tokens, nodes and names. */
export abstract class ParserBase {
  readonly lx: Lexer;
  readonly binder: Binder;
  readonly ts: boolean;
  readonly isModule: boolean;
  ctx: i32 = 0;
  labels: Label[] = [];
  /** Where `{ a = 1 }` was seen that is only valid as a pattern, or -1. */
  coverInit: i32 = -1;
  /** The nodes that are used while the lexer skims. They are used again and again. */
  private readonly pool: Node[] = [];
  pooled: u32 = 0;

  constructor(readonly text: Text) {
    text.names.wake();
    this.lx = new Lexer(text);
    this.binder = new Binder(text, (text.syntax & (Syntax.Lazy | Syntax.Whole)) !== 0);
    this.ts = (text.syntax & Syntax.TypeScript) !== 0;
    this.isModule = (text.syntax & Syntax.Module) !== 0;
  }

  abstract statement(allowDecl: boolean, topLevel: boolean): Node;
  abstract assignment(): Node;
  abstract unary(): Node;
  abstract primary(): Node;
  abstract leftHandSide(): Node;
  abstract args(n: Node): void;
  abstract parameters(f: Node, declares: D): void;
  abstract methodPrefix(m: Node): void;
  abstract propertyKey(p: Node, allowPrivate: boolean): void;
  abstract expression(): Node;

  fail(message: string): never {
    this.lx.fail(message, this.lx.start);
  }

  failAt(message: string, n: Node): never {
    this.lx.fail(message, n.pos);
  }

  /** What is in parentheses around there is tried as parameters then. */
  hasFailedAtArrow = false;

  unexpected(why: string = ""): never {
    "use cold";
    const { tok, id } = this.lx;
    if (tok === T.EOF || this.lx.attempts > 0) this.fail("Unexpected end of script");
    if (tok === T.At) this.lx.refuseCharacter(this.lx.start);
    const found = this.lx.units.slice(this.lx.start, this.lx.pos);
    const isKeyword = tok >= T.Break || (tok === T.Name && (id === W.Let || id === W.Yield));
    this.hasFailedAtArrow ||= tok === T.Arrow;
    if (isKeyword && this.lx.escaped) this.fail("Unexpected escaped characters in keyword token: '" + found + "'");
    const isReserved = tok === T.Name && !isKeyword && this.in(Ctx.Strict) && isStrictReserved(id);
    let what = (isKeyword ? "keyword" : tok === T.Name ? "identifier" : tok === T.Num ? "number" : "token") + " '" + found + "'";
    if (tok === T.Str || tok === T.Private) what = (tok === T.Str ? "string literal " : "private name ") + found;
    if (tok === T.Template) what = "token '`'";
    if (tok === T.Enum || isReserved) what = "use of reserved word '" + found + (isReserved ? "' in strict mode" : "'");
    this.fail("Unexpected " + what + (why === "" ? "" : ". " + why));
  }

  /** What is at `pos` has been taken already. */
  unexpectedAt(pos: i32, why: string): never {
    "use cold";
    this.lx.pos = pos;
    this.lx.next();
    this.unexpected(why);
  }

  nodeAt(kind: K, pos: i32): Node {
    if (!this.lx.skims) {
      this.text.nodes++;
      return kind === K.Func ? new FuncNode(kind, pos) : new Node(kind, pos);
    }
    if (this.pooled === this.pool.length) this.pool.push(new Node(kind, pos));
    const n = this.pool[this.pooled++];
    n.reuse(kind, pos);
    return n;
  }

  node(kind: K): Node {
    return this.nodeAt(kind, this.lx.start);
  }

  done(n: Node): Node {
    n.end = this.lx.prevEnd;
    return n;
  }

  /** A node that is not in the text. */
  made(kind: K, at: Node, str: string, a: Node | null, b: Node | null): Node {
    const n = this.nodeAt(kind, at.pos);
    n.end = at.end;
    n.str = str;
    n.a = a;
    n.b = b;
    return n;
  }

  /** Adds a statement, of which nothing is needed while skimming. */
  statementInto(list: Node, topLevel: boolean): void {
    const mark = this.pooled;
    const s = this.statement(true, topLevel);
    if (this.lx.skims) this.pooled = mark;
    else list.list.push(s);
  }

  tok(): T {
    return this.lx.tok;
  }

  in(c: Ctx): boolean {
    return (this.ctx & c) !== 0;
  }

  eat(t: T): boolean {
    if (this.lx.tok !== t) return false;
    if (this.lx.escaped && t >= T.Break) this.unexpected();
    this.lx.next();
    return true;
  }

  expect(t: T, why: string = ""): void {
    if (!this.eat(t)) this.unexpected(why);
  }

  isWord(w: W): boolean {
    return this.lx.tok === T.Name && this.lx.id === w && !this.lx.escaped;
  }

  eatWord(w: W): boolean {
    if (!this.isWord(w)) return false;
    this.lx.next();
    return true;
  }

  expectWord(w: W, why: string = ""): void {
    if (!this.eatWord(w)) this.unexpected(why);
  }

  canEnd(): boolean {
    return this.lx.tok === T.Semi || this.lx.tok === T.RBrace || this.lx.tok === T.EOF || this.lx.nl;
  }

  semi(why: string = ""): void {
    if (!this.eat(T.Semi) && !this.canEnd()) this.unexpected(why);
  }

  peek(): T {
    const s = this.lx.save();
    this.lx.next();
    const t = this.lx.tok;
    this.lx.restore(s);
    return t;
  }

  /** The next token if it is on this line, else EOF. */
  peekSameLine(): T {
    const s = this.lx.save();
    this.lx.next();
    const t = this.lx.nl ? T.EOF : this.lx.tok;
    this.lx.restore(s);
    return t;
  }

  /** `t` is the only token that is just the character `c`. */
  nextIs(t: T, c: u8): boolean {
    const next = this.lx.nextByte();
    return (next === c || next === 47) && this.peek() === t;
  }

  /** What `test` says of the tokens after this one. */
  looksAhead(test: () => boolean): boolean {
    const s = this.lx.save();
    this.lx.next();
    const yes = test();
    this.lx.restore(s);
    return yes;
  }

  /** Null, and nothing has happened, if `parse` fails or gives up. */
  attempt(parse: () => Node | null): Node | null {
    const lexer = this.lx.save();
    const binder = this.binder.save();
    const { ctx, coverInit, pooled } = this;
    const skims = this.lx.skims;
    const labels = this.labels.slice();
    let result: Node | null = null;
    this.lx.attempts++;
    try {
      result = parse();
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
    }
    this.lx.attempts--;
    if (result !== null) return result;
    this.lx.restore(lexer);
    this.lx.skims = skims;
    this.binder.restore(binder);
    this.ctx = ctx;
    this.coverInit = coverInit;
    this.pooled = pooled;
    this.labels = labels;
    return null;
  }

  within<R>(ctx: i32, parse: () => R): R {
    const saved = this.ctx;
    this.ctx = ctx;
    const result = parse();
    this.ctx = saved;
    return result;
  }

  enter(): void {
    stackGuard();
  }

  assignmentAllowingIn(): Node {
    return this.within(this.ctx & ~(Ctx.NoIn | Ctx.InWhenTrue), () => this.assignment());
  }

  expressionAllowingIn(): Node {
    return this.within(this.ctx & ~(Ctx.NoIn | Ctx.InWhenTrue), () => this.expression());
  }

  /** `what` is for messages. */
  parenthesized(what: string): Node {
    if (!this.eat(T.LParen)) this.unexpected("Expected '(' to start " + what + ".");
    const e = this.expression();
    if (!this.eat(T.RParen)) this.unexpected("Expected ')' to end " + what + ".");
    return e;
  }

  // ── names ──

  /** `role` is empty for a reference. */
  checkName(n: Node, role: string): void {
    if (n.aux > W.Await) return;
    if (n.aux === W.Yield && this.in(Ctx.Generator)) this.refuseName(n, role, "in a generator function");
    if (n.aux !== W.Await || !(this.isModule || this.in(Ctx.Async | Ctx.NoAwait)))
      return this.in(Ctx.Strict) && isStrictReserved(n.aux) ? this.refuseName(n, role, "in strict mode") : undefined;
    const isInFunction = this.in(Ctx.Async) && !this.in(Ctx.TopLevel);
    this.refuseName(n, role, isInFunction ? "in an async function" : this.isModule ? "in a module" : "in a static block");
  }

  private refuseName(n: Node, role: string, where: string): never {
    "use cold";
    const isReserved = n.aux !== W.Let && n.aux < W.Yield;
    const named = (isReserved ? "the reserved word '" : "'") + n.str;
    if (role !== "") this.failAt("Cannot use " + named + "' as a " + role + " " + where + ".", n);
    if (n.aux === W.Await && this.isModule) this.failAt("Cannot use 'await' as an identifier in a module.", n);
    if (n.aux === W.Await && this.in(Ctx.NoAwait)) this.unexpectedAt(n.pos, "Cannot use 'await' within static block.");
    this.unexpectedAt(n.pos, n.aux === W.Yield && !this.in(Ctx.Generator) ? "Cannot use yield expression out of generator." : "");
  }

  /** The current token is no name. */
  refuseAsName(role: string, otherwise: string): never {
    "use cold";
    const t = this.lx.tok;
    if (t < T.Break || role === "" || this.lx.escaped) this.unexpected(otherwise);
    this.fail("Cannot use the " + (t === T.Enum ? "reserved word" : "keyword") + " '" + this.lx.str + "' as a " + role + ".");
  }

  /** The current token, whatever kind of name it is. */
  nameNode(): Node {
    const n = this.node(K.Ident);
    n.str = this.lx.str;
    n.aux = this.lx.id;
    n.end = this.lx.pos;
    return n;
  }

  identifier(role: string = "", otherwise: string = ""): Node {
    if (this.lx.tok !== T.Name) this.refuseAsName(role, otherwise);
    const n = this.nameNode();
    this.checkName(n, role);
    this.lx.next();
    return n;
  }

  reference(): Node {
    const n = this.identifier();
    this.uses(n);
    return n;
  }

  uses(n: Node): void {
    if (n.aux === W.Arguments && this.in(Ctx.ClassInit)) this.refuseArguments(n);
    this.binder.use(n.aux);
  }

  private refuseArguments(n: Node): never {
    "use cold";
    if (this.in(Ctx.NoAwait)) this.failAt("Cannot use 'arguments' as an identifier in static block.", n);
    if (this.isEvaluatedInField) this.unexpectedAt(n.pos, "arguments is not valid in this context.");
    this.unexpectedAt(n.pos, "Cannot reference 'arguments' in class field initializer.");
  }

  isEvaluatedInField = false;

  /** `key`: of a property in a pattern, which stands for the target too */
  checkAbbreviated(key: Node): void {
    const isWord = key.aux === W.Let || key.aux === W.Yield || key.aux === W.Await;
    if (isWord && key.end - key.pos > 5 && (this.text.syntax & Syntax.Relaxed) === 0) this.refuseAbbreviated(key);
  }

  refuseAbbreviated(key: Node): never {
    "use cold";
    this.failAt("Cannot use abbreviated destructuring syntax for keyword '" + key.str + "'.", key);
  }

  /** `what` is empty for a part of a pattern. */
  declare(n: Node, kind: D, what: string = ""): void {
    if (!this.in(Ctx.Ambient) && !this.binder.declare(n.aux, kind, n.pos)) this.refuseTwice(n, kind, what);
  }

  private refuseTwice(n: Node, kind: D, what: string): never {
    "use cold";
    const name = "'" + n.str + "'.";
    if (what === "function") this.failAt("Cannot declare a function that shadows a let/const/class/function variable " + name, n);
    if (kind === D.Var) this.failAt("Cannot declare a var variable that shadows a let/const/class variable: " + name, n);
    if (what === "import") this.failAt("Cannot declare an imported binding name twice: " + name, n);
    if (what !== "") this.failAt("Cannot declare a " + what + " twice: " + name, n);
    this.unexpectedAt(n.pos, "Cannot declare a lexical variable twice: " + name);
  }

  bindingName(kind: D, what: string = ""): Node {
    const role = kind === D.Parameter ? "parameter name" : kind === D.Lexical ? "lexical variable name" : "variable name";
    const n = this.identifier(what === "class" ? "class name" : role, "Expected a parameter pattern or a ')' in parameter list.");
    const binds = (kind !== D.Nothing || what === "class") && kind !== D.Parameter;
    if ((n.aux === W.Eval || n.aux === W.Arguments) && binds && this.in(Ctx.Strict)) this.refuseBinding(n, kind, what);
    if (kind === D.Lexical && n.aux === W.Let) this.unexpectedAt(n.pos, "Cannot use 'let' as an identifier name for a LexicalDeclaration.");
    this.declare(n, kind, what);
    return n;
  }

  private refuseBinding(n: Node, kind: D, what: string): never {
    "use cold";
    if (what === "class") this.unexpected("'" + n.str + "' is not a valid class name.");
    if (kind === D.Caught) this.failAt("Cannot declare a catch variable named '" + n.str + "' in strict mode.", n);
    this.failAt("Cannot declare " + (what === "import" ? "an imported binding" : "a variable") + " named " + n.str + " in strict mode.", n);
  }

  checkTargetName(n: Node): void {
    const isSpecial = n.aux === W.Eval || n.aux === W.Arguments;
    if (isSpecial && this.in(Ctx.Strict)) this.failAt("Cannot modify '" + n.str + "' in strict mode.", n);
    if (isSpecial || this.binder.assign(n.aux)) this.text.isDoubtful = true;
  }

  isNameOrKeyword(): boolean {
    return this.lx.tok === T.Name || this.lx.tok >= T.Break;
  }

  anyName(): string {
    if (!this.isNameOrKeyword()) this.unexpected();
    const s = this.lx.str;
    this.lx.next();
    return s;
  }

  /** The current word is a modifier if a member name follows. */
  isModifier(sameLine: boolean): boolean {
    const t = sameLine ? this.peekSameLine() : this.peek();
    return (t >= T.Name && t <= T.Str) || t === T.LBracket || t === T.Star || t >= T.Break;
  }

  simple(kind: K): Node {
    if (this.lx.escaped) this.unexpected();
    const n = this.node(kind);
    this.lx.next();
    return this.done(n);
  }

  // ── what TypeScript and JSX stand for ──

  /** `a.b.c` */
  dotted(path: string, at: Node): Node {
    const parts = path.split(".");
    let e = this.made(parts[0] === "this" ? K.This : K.Ident, at, parts[0], null, null);
    this.binder.use(this.text.names.of(parts[0]));
    for (const part of parts.slice(1)) e = this.made(K.Dot, at, part, e, null);
    return e;
  }

  callOf(callee: Node, values: Node[]): Node {
    const n = this.made(K.Call, callee, "", callee, null);
    for (const v of values) n.list.push(v);
    return n;
  }

  assignmentOf(target: Node, value: Node): Node {
    const n = this.made(K.Assign, value, "", target, value);
    n.op = T.Assign;
    return n;
  }

  propertyOf(name: string, value: Node): Node {
    return this.made(K.Prop, value, "", this.made(K.Str, value, name, null, null), value);
  }

  functionOf(at: Node, flags: i32, parameters: string[], body: Node): Node {
    const f = this.made(K.Func, at, "", body, null);
    f.flags = flags | F.SimpleParams;
    f.num = parameters.length;
    for (const name of parameters) f.list.push(this.made(K.Param, at, "", this.made(K.Ident, at, name, null, null), null));
    return f;
  }
}
