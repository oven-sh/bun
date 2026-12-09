"use dough";
import { F, K, Node, SyntaxErr, T } from "./ast.ts";
import { D, FunctionMark } from "./binder.ts";
import { OCTAL_ESCAPE, OCTAL_NUMBER } from "./lexer.ts";
import { Ctx, isStrictReserved } from "./parser-base.ts";
import { AFTER_ELEMENT, ExpressionParser } from "./parser-expr.ts";
import { S, Syntax, Uses, W } from "./text.ts";

const KEPT_BY_ARROWS = Ctx.Strict | Ctx.SuperProp | Ctx.SuperCall | Ctx.NewTarget | Ctx.ClassInit | Ctx.NoIn | Ctx.InWhenTrue;
const DECIDES_NAMES = Ctx.Async | Ctx.Generator;
const IN_INITIALIZERS = Ctx.Strict | Ctx.SuperProp | Ctx.NewTarget | Ctx.ClassInit;

/** How things were when a function began. */
class Begun implements Value {
  constructor(
    readonly start: i32,
    readonly ctx: i32,
    readonly skims: boolean,
    readonly pooled: u32,
    readonly outer: FunctionMark,
  ) {}
}

export const enum Guess {
  Function,
  Class,
  Method,
  Statement,
}
const FAR_ENOUGH = new RangeError("far enough");

const AFTER_PARAMETER = "Expected a ')' or a ',' after a parameter declaration.";
const WRONG_IN_STRICT_MODE = "Invalid parameters or function name in strict mode.";

function arityOf(f: Node): i32 {
  let count = 0;
  for (const p of f.list) {
    if (p.b !== null || p.has(F.Rest)) break;
    if (p.a!.kind !== K.This) count++;
  }
  return count;
}

export abstract class FunctionParser extends ExpressionParser {
  /** Where attempts inside other attempts have failed, and in what context. */
  private readonly notArrows = new Map<i32, i32>();

  // ── patterns ──

  bindingTarget(kind: D, what: string = ""): Node {
    if (this.lx.tok === T.LBracket) return this.arrayBinding(kind);
    return this.lx.tok === T.LBrace ? this.objectBinding(kind) : this.bindingName(kind, what);
  }

  private bindingElement(kind: D): Node {
    const target = this.bindingTarget(kind);
    return this.lx.tok === T.Assign ? this.withDefault(target) : target;
  }

  private rest(n: Node, close: T, target: () => Node): void {
    const r = this.simple(K.Rest);
    r.a = target();
    n.list.push(this.done(r));
    if (this.tok() !== close)
      this.unexpected("Expected a closing '" + (close === T.RBrace ? "}" : "]") + "' following a rest element destructuring pattern.");
  }

  private arrayBinding(kind: D): Node {
    this.enter();
    const n = this.simple(K.ArrayPat);
    while (!this.eat(T.RBracket)) {
      if (this.lx.tok === T.Comma) {
        n.list.push(this.simple(K.Omitted));
      } else if (this.lx.tok === T.Ellipsis) {
        this.rest(n, T.RBracket, () => this.bindingTarget(kind));
      } else {
        n.list.push(this.bindingElement(kind));
        if (this.tok() !== T.RBracket) this.expect(T.Comma, AFTER_ELEMENT);
      }
    }
    return this.done(n);
  }

  private objectBinding(kind: D): Node {
    this.enter();
    const n = this.simple(K.ObjectPat);
    while (!this.eat(T.RBrace)) {
      if (this.lx.tok === T.Ellipsis) {
        if (this.peek() !== T.Name) this.unexpectedAt(this.lx.pos, "Expected a binding element.");
        this.rest(n, T.RBrace, () => this.bindingName(kind));
        continue;
      }
      const p = this.node(K.Prop);
      if (this.lx.tok === T.Name && !this.nextIs(T.Colon, 58)) {
        p.a = this.nameNode();
        p.flags |= F.Shorthand;
        this.checkAbbreviated(p.a);
      } else {
        this.propertyKey(p, false, "Expected a property name.");
        if (this.tok() !== T.Colon && p.a!.kind === K.Ident && !p.has(F.Computed)) this.refuseAbbreviated(p.a!);
        this.expect(T.Colon, "Expected a ':' prior to a named destructuring property.");
      }
      p.b = this.bindingElement(kind);
      n.list.push(this.done(p));
      if (this.tok() !== T.RBrace)
        this.expect(T.Comma, "Expected either a closing '}' or an ',' after a property destructuring pattern.");
    }
    return this.done(n);
  }

  // ── what is not kept ──

  private begin(isCalledSoon: boolean): Begun {
    if (this.lx.start >= this.text.stopsAt) throw FAR_ENOUGH;
    const begun = new Begun(this.lx.start, this.ctx, this.lx.skims, this.pooled, this.binder.enter());
    if (!isCalledSoon && this.binder.isOn && (this.text.syntax & Syntax.Whole) === 0) this.lx.skims = true;
    return begun;
  }

  /** The current token is the first one after the function. */
  private end(f: Node, begun: Begun, ownName: i32): void {
    const { binder, text, lx } = this;
    if ((binder.uses & Uses.Super) !== 0) f.flags |= F.HasSuper;
    const uses = binder.leave(begun.outer, f.has(F.Arrow), ownName);
    this.done(f);
    f.num = arityOf(f);
    if (binder.isOn && (text.syntax & Syntax.Whole) === 0 && !f.has(F.Declare) && !(text.isPartlyKnown && f.aux >= 0)) {
      f.aux = text.summaries.length;
      text.summaryAt.set(begun.start, f.aux);
      const first = text.free.length;
      for (let i = begun.outer.firstUse; i < binder.used.length; i++) text.free.push(binder.used[i]);
      text.summaries.push(begun.start, f.end, begun.ctx, f.flags, f.num | 0, uses, first, text.free.length);
      if (ownName >= 0 && text.stopsAt !== 2147483647) text.named.push(begun.start);
    }
    if (lx.skims === begun.skims) return;
    lx.skims = false;
    this.pooled = begun.pooled;
    f.a = f.b = null;
    f.list.length = 0;
    if (f.targs.length > 0) f.more().targs.length = 0;
    if (lx.tok < T.Num || lx.tok > T.Template) return;
    lx.pos = lx.prevEnd;
    lx.next();
  }

  /** False if there is no summary of a function whose parameters start here. */
  private skip(f: Node, flags: i32, ownName: i32): boolean {
    const start = this.lx.start;
    let at = this.text.summaryAt.get(start);
    if (at === undefined && this.text.offers?.accept(start, this.ctx, flags, ownName) === true) at = this.text.summaryAt.get(start);
    if (at === undefined) return false;
    const summaries = this.text.summaries;
    f.aux = at;
    f.flags = summaries[at + S.Flags];
    f.num = summaries[at + S.Arity];
    f.end = this.lx.pos = summaries[at + S.End];
    this.lx.next();
    this.text.hasMeta ||= (summaries[at + S.Uses] & Uses.Meta) !== 0;
    if (!this.binder.isOn) return true;
    for (let i = summaries[at + S.FirstFree]; i < summaries[at + S.EndOfFree]; i++) this.binder.use(this.text.free[i]);
    this.binder.uses |= summaries[at + S.Uses];
    return true;
  }

  /** Skims what may begin at `pos`, for the summaries. Whether it does. */
  guess(pos: i32, what: Guess, ctx: i32): boolean {
    const { binder, lx } = this;
    const before = binder.save();
    [this.ctx, this.coverInit, this.pooled, lx.pos, lx.skims, lx.attempts] = [ctx, -1, 0, pos, true, 1];
    this.labels.length = this.usedOutside.length = 0;
    this.earlyDecorators = null;
    try {
      binder.enter();
      lx.next();
      if (what === Guess.Function) this.functionDeclaration(D.Nothing, true);
      else if (what === Guess.Class) this.classOf(D.Nothing, true);
      else if (what === Guess.Statement) this.statement(true, this.isModule);
      else {
        const p = this.node(K.Prop);
        this.methodPrefix(p);
        this.propertyKey(p, false);
        this.methodBody(p, p.pos);
      }
      return true;
    } catch {
      return false;
    } finally {
      binder.restore(before);
    }
  }

  /** Gives `f` the parameters and the body that were skipped. */
  fillIn(f: Node): void {
    this.ctx = this.text.summaries[f.aux + S.Context];
    this.lx.pos = this.text.summaries[f.aux + S.Start];
    this.lx.next();
    f.list.length = 0;
    if (!f.has(F.Arrow)) return this.functionRest(f, true, -1);
    const begun = this.begin(true);
    this.arrowHead(f);
    this.arrowBody(f, begun);
  }

  // ── functions ──

  private functionContext(flags: i32): i32 {
    let ctx = (this.ctx & (Ctx.Strict | Ctx.Ambient)) | Ctx.InFunction | Ctx.NewTarget;
    if ((flags & F.Async) !== 0) ctx |= Ctx.Async;
    if ((flags & F.Star) !== 0) ctx |= Ctx.Generator;
    return ctx;
  }

  private functionHead(): Node {
    const f = this.node(K.Func);
    if (this.eatWord(W.Async)) f.flags |= F.Async;
    this.expect(T.Function);
    if (this.eat(T.Star)) f.flags |= F.Star;
    return f;
  }

  private checkNameOf(f: Node, name: Node): void {
    if (f.has(F.Strict) && name.aux <= W.Eval && name.aux !== W.Await)
      this.failAt("'" + name.str + "' is not a valid function name in strict mode.", name);
  }

  functionExpression(isCalledSoon: boolean): Node {
    const f = this.functionHead();
    const saved = this.ctx;
    this.ctx = this.functionContext(f.flags);
    const name = this.tok() === T.Name || this.tok() >= T.Break ? this.identifier("function name") : null;
    if (name !== null) f.str = name.str;
    this.functionRest(f, isCalledSoon, name?.aux ?? -1);
    if (f.has(F.Declare)) this.unexpected();
    if (name !== null) this.checkNameOf(f, name);
    this.ctx = saved;
    return f;
  }

  /** `kind` is for functions that are neither generators nor async. */
  functionDeclaration(kind: D, nameOptional: boolean): Node {
    const n = this.node(K.FuncDecl);
    const f = this.functionHead();
    n.a = f;
    if (this.tok() === T.LParen && !nameOptional && !f.has(F.Star))
      this.fail((f.has(F.Async) ? "Async function" : "Function") + " statements must have a name.");
    const name = this.tok() === T.Name || !nameOptional ? this.identifier("function name") : null;
    if (name !== null) f.str = name.str;
    this.within(this.functionContext(f.flags), () => this.functionRest(f, false, -1));
    if (name === null) return this.done(n);
    this.checkNameOf(f, name);
    if (!f.has(F.Declare)) this.declare(name, kind === D.PlainFunction && f.has(F.Async | F.Star) ? D.Lexical : kind, "function");
    return this.done(n);
  }

  /** Type parameters, parameters, return type and body. The caller has set the context. */
  private functionRest(f: Node, isCalledSoon: boolean, ownName: i32): void {
    if (!isCalledSoon && this.skip(f, f.flags, ownName)) return;
    f.aux = this.text.summaryAt.get(this.lx.start) ?? -1;
    const begun = this.begin(isCalledSoon);
    if (this.ts && this.lx.tok === T.Lt) this.typeParameters(f);
    this.parameters(f, D.Parameter);
    if (f.has(F.Getter) && f.list.some(p => p.a!.kind !== K.This))
      this.unexpectedAt(begun.start + 1, "getter functions must have no parameters.");
    if (f.has(F.Setter) && !this.ts && (f.list.length !== 1 || f.list[0].has(F.Rest))) this.refuseSetter(f, begun.start + 1);
    this.text.isDoubtful ||= f.has(F.Setter) && f.list.length !== 1;
    if (this.ts && this.eat(T.Colon)) f.b = this.returnType();
    if (this.ts && this.tok() !== T.LBrace) {
      this.semi();
      f.flags |= F.Declare;
    } else {
      this.functionBody(f, begun.outer);
    }
    this.end(f, begun, ownName);
  }

  private refuseSetter(f: Node, first: i32): never {
    "use cold";
    if (f.list.length > 0 && f.list[0].has(F.Rest)) this.unexpectedAt(first, "Expected a parameter pattern or a ')' in parameter list.");
    this.unexpectedAt(f.list.at(0)?.end ?? first, "setter functions must have one parameter.");
  }

  parameters(f: Node, declares: D): void {
    this.expect(T.LParen, "Expected an opening '(' before a function's parameter list.");
    this.ctx |= Ctx.InParams;
    let simple = true;
    while (!this.eat(T.RParen)) {
      const p = this.node(K.Param);
      if (this.ts) this.parameterModifiers(p);
      if (this.eat(T.Ellipsis)) p.flags |= F.Rest;
      const target = this.ts && this.tok() === T.This ? this.simple(K.This) : this.bindingTarget(declares);
      p.a = target;
      if (this.ts) {
        if (this.eat(T.Question)) p.flags |= F.Optional;
        if (this.eat(T.Colon)) p.c = this.type();
      }
      if (!p.has(F.Rest) && this.eat(T.Assign)) p.b = this.assignment();
      if (target.kind >= K.ArrayPat || p.b !== null || p.has(F.Rest)) simple = false;
      this.text.isDoubtful ||= p.has(F.ParamProp) ? !f.has(F.Ctor) || target.kind !== K.Ident : p.has(F.Optional) && p.b !== null;
      f.list.push(this.done(p));
      if (p.has(F.Rest) && this.tok() === T.Comma && declares !== D.Nothing)
        this.unexpected("Rest parameter should be the last parameter in a function declaration.");
      if (this.tok() !== T.RParen) this.expect(T.Comma, AFTER_PARAMETER);
    }
    this.ctx &= ~Ctx.InParams;
    if (simple) f.flags |= F.SimpleParams;
  }

  private isAccessModifier(): boolean {
    const id = this.lx.id;
    return this.lx.tok === T.Name && (id === W.Public || id === W.Private || id === W.Protected || id === W.Readonly || id === W.Override);
  }

  private noteAccess(n: Node): void {
    if (this.lx.id === W.Private) n.op = T.Private;
    else if (this.lx.id === W.Protected) n.op = T.Extends;
  }

  private parameterModifiers(p: Node): void {
    const first = this.binder.used.length;
    this.decorators(p);
    for (let i = first; i < this.binder.used.length; i++) this.usedOutside.push(this.binder.used[i]);
    while (this.isAccessModifier()) {
      const t = this.peek();
      if (t !== T.Name && t !== T.LBrace && t !== T.LBracket) return;
      p.flags |= this.lx.id === W.Readonly ? F.ParamProp | F.Readonly : F.ParamProp;
      this.noteAccess(p);
      this.lx.next();
    }
  }

  private isTryingAgain = false;

  refuseAsParameters(start: i32, ctx: i32): void {
    "use cold";
    if (this.isTryingAgain) return;
    this.isTryingAgain = true;
    this.hasFailedAtArrow = false;
    this.ctx = ctx;
    this.lx.pos = start;
    this.lx.next();
    this.binder.enter();
    try {
      this.parameters(this.node(K.Func), D.Parameter);
    } catch (e) {
      if (!(e instanceof SyntaxErr) || !e.message.endsWith(AFTER_PARAMETER)) throw e;
    } finally {
      this.isTryingAgain = false;
    }
    this.hasFailedAtArrow = true;
  }

  /** Its parameters are about to be refused. */
  private noteRefusedHead(f: Node, becameStrict: boolean): void {
    "use cold";
    if ((f.flags & (F.Arrow | F.Async)) !== F.Arrow || this.lx.byte(f.pos) !== 40) return;
    const rest = f.list.find(p => p.has(F.Rest));
    if (rest !== undefined && !becameStrict) this.unexpectedAt(rest.pos, "");
    this.hasFailedAtArrow = !this.in(Ctx.Strict) || (!becameStrict && f.list.every(p => p.a!.kind < K.ArrayPat));
  }

  /** The text is a function in parentheses, put together from parts that do not fit. */
  refuseParts(endOfParameters: i32): never {
    "use cold";
    this.lx.pos = 1;
    this.lx.skims = false;
    this.lx.next();
    const f = this.functionHead();
    this.ctx = this.functionContext(f.flags);
    this.lx.next();
    const begun = this.begin(true);
    this.parameters(f, D.Parameter);
    if (this.lx.start !== endOfParameters + 2) this.fail("Parameters should match arguments offered as parameters in Function constructor.");
    try {
      this.functionBody(f, begun.outer);
    } catch (e) {
      if (this.lx.start === this.lx.len - 1) this.fail("Unexpected end of script");
      throw e;
    }
    this.fail("Parser error");
  }

  private refuseRepeated(f: Node, at: i32, isMadeStrict: boolean): never {
    "use cold";
    const becameStrict = isMadeStrict && !f.has(F.Arrow);
    if (isMadeStrict && !becameStrict) this.ctx &= ~Ctx.Strict;
    this.noteRefusedHead(f, becameStrict);
    this.lx.pos = at;
    this.lx.next();
    const twice = "Duplicate parameter '" + this.lx.str + "' not allowed in ";
    if (becameStrict) this.fail(WRONG_IN_STRICT_MODE);
    if (this.in(Ctx.Strict))
      this.fail("Cannot declare a parameter named '" + this.lx.str + "' in strict mode as it has already been declared.");
    if (f.list.some(p => p.b !== null)) this.fail(twice + "function with default parameter values.");
    if (f.list.some(p => p.a!.kind >= K.ArrayPat)) this.fail(twice + "function with destructuring parameters.");
    if (f.list.some(p => p.has(F.Rest))) this.fail(twice + "function with a rest parameter.");
    this.fail(twice + (f.has(F.Arrow) ? "an arrow function." : "a method."));
  }

  private checkParameters(f: Node, becameStrict: boolean = false): void {
    const binder = this.binder;
    const strict = this.in(Ctx.Strict);
    if (strict) f.flags |= F.Strict;
    const mayRepeat = !strict && (f.flags & (F.Arrow | F.Method | F.SimpleParams)) === F.SimpleParams;
    if (binder.repeatedParameter >= 0 && !mayRepeat) this.refuseRepeated(f, binder.repeatedParameter, becameStrict);
    for (let i = binder.firstParameter(); strict && i < binder.declared.length; i++) {
      const id = binder.declared[i];
      if (!isStrictReserved(id) && id !== W.Eval && id !== W.Arguments) continue;
      const name = this.text.names.texts[id];
      this.noteRefusedHead(f, becameStrict);
      this.failAt(becameStrict ? WRONG_IN_STRICT_MODE : "Cannot destructure to a parameter name '" + name + "' in strict mode.", f);
    }
  }

  /** Returns whether the prologue has "use strict". */
  directives(into: Node): boolean {
    let found = false;
    let octal = false;
    while (this.lx.tok === T.Str) {
      const isUseStrict = this.lx.pos - this.lx.start === 12 && this.lx.str === "use strict";
      octal ||= this.lx.octal;
      const s = this.statement(true, false);
      into.list.push(s);
      if (s.a!.kind !== K.Str) break;
      if (isUseStrict) {
        found = true;
        this.ctx |= Ctx.Strict;
        if (this.lx.octal) this.fail(this.lx.tok === T.Str ? OCTAL_ESCAPE : OCTAL_NUMBER);
      }
      if (octal && this.in(Ctx.Strict)) this.failAt(OCTAL_ESCAPE, s);
    }
    return found;
  }

  functionBody(f: Node, outer: FunctionMark): void {
    const { labels, notesTypeNames } = this;
    this.labels = [];
    this.notesTypeNames = false;
    const cover = this.coverInit;
    this.coverInit = -1;
    const body = this.node(K.Block);
    const wasStrict = this.in(Ctx.Strict);
    this.expect(T.LBrace, "Expected an opening '{' at the start of a function body.");
    if (this.directives(body) && !f.has(F.SimpleParams))
      this.failAt("'use strict' directive not allowed inside a function with a non-simple parameter list.", f);
    this.checkParameters(f, !wasStrict && this.in(Ctx.Strict));
    this.binder.open(true);
    while (this.lx.tok !== T.RBrace) {
      this.isAtTopOfFunction = true;
      this.statementInto(body, false);
    }
    this.binder.closeBody(outer);
    this.lx.next();
    f.a = this.done(body);
    this.labels = labels;
    this.notesTypeNames = notesTypeNames;
    this.coverInit = cover;
  }

  /** For the statement that is about to be parsed. */
  isAtTopOfFunction = false;

  // ── arrow functions ──

  private arrowHead(f: Node): Node {
    if (this.isWord(W.Async) && this.peek() !== T.Arrow) {
      this.lx.next();
      f.flags |= F.Async;
      this.ctx |= Ctx.Async;
    }
    this.ctx &= ~(Ctx.NoIn | Ctx.InWhenTrue);
    if (this.tok() === T.Name) {
      const p = this.node(K.Param);
      p.a = this.bindingName(D.Parameter);
      f.list.push(this.done(p));
      f.flags |= F.SimpleParams;
    } else {
      if (this.tok() === T.Lt) this.typeParameters(f);
      this.parameters(f, D.Parameter);
      if (this.ts && this.eat(T.Colon)) f.b = this.returnType();
    }
    if (this.tok() !== T.Arrow || this.lx.nl) this.unexpected();
    return f;
  }

  private arrowBody(f: Node, begun: Begun): Node {
    this.lx.next();
    this.ctx = (begun.ctx & KEPT_BY_ARROWS) | Ctx.InFunction | (f.has(F.Async) ? Ctx.Async : 0);
    if (this.tok() === T.LBrace) {
      this.ctx &= ~(Ctx.NoIn | Ctx.InWhenTrue);
      this.functionBody(f, begun.outer);
    } else {
      f.flags |= F.ExprBody;
      this.checkParameters(f);
      f.a = this.assignment();
    }
    this.ctx = begun.ctx;
    this.end(f, begun, -1);
    return f;
  }

  /** The current token is `(`. */
  private mayBeParameters(): boolean {
    const c = this.lx.nextByte();
    if (c < 65 && c !== 41 && c !== 46 && c !== 36 && c !== 47 && c !== 64) return false;
    return this.looksAhead(() => {
      const first = this.tok();
      if (first !== T.Name) {
        return (
          first === T.RParen ||
          first === T.Ellipsis ||
          first === T.LBrace ||
          first === T.LBracket ||
          (this.ts && (first === T.This || first === T.At))
        );
      }
      this.lx.next();
      if (this.eat(T.RParen)) return this.tok() === T.Arrow || (this.ts && this.tok() === T.Colon);
      const second = this.tok();
      return second === T.Comma || second === T.Assign || (this.ts && (second === T.Colon || second === T.Question || second === T.Name));
    });
  }

  /** The current token is `<`. */
  private mayBeTypeParameters(): boolean {
    if ((this.text.syntax & Syntax.Jsx) === 0) return this.ts;
    return (
      this.ts &&
      this.looksAhead(() => {
        if (this.eat(T.Const) && this.tok() === T.Name) return true;
        if (!this.eat(T.Name)) return false;
        return (
          this.tok() === T.Comma ||
          this.tok() === T.Assign ||
          (this.eat(T.Extends) && this.tok() !== T.Assign && this.tok() !== T.Gt && this.tok() !== T.Slash)
        );
      })
    );
  }

  private mayBeArrow(): boolean {
    if (this.lx.tok === T.LParen) return this.mayBeParameters();
    if (this.lx.tok === T.Lt) return this.mayBeTypeParameters();
    if (this.isWord(W.Async)) {
      const t = this.peekSameLine();
      if (t === T.Name || t === T.LParen || (this.ts && t === T.Lt)) return true;
    }
    return this.nextIs(T.Arrow, 61);
  }

  /** `a ? (b) : c => d` has no result type in it. */
  private arrowBeforeColon(f: Node, isCalledSoon: boolean): Node | null {
    const begun = this.begin(isCalledSoon);
    const hasResultType = this.arrowHead(f).b !== null;
    this.arrowBody(f, begun);
    if (!hasResultType || this.tok() === T.Colon) return f;
    this.text.summaryAt.delete(begun.start);
    return null;
  }

  arrowFunction(): Node | null {
    const pos = this.lx.start;
    if (!this.mayBeArrow() || this.notArrows.get(pos) === (this.ctx & DECIDES_NAMES)) return null;
    const f = this.nodeAt(K.Func, pos);
    const isCalledSoon = this.isAfterParen === pos;
    if (!isCalledSoon && this.skip(f, F.Arrow, -1)) return f;
    f.aux = this.text.summaryAt.get(pos) ?? -1;
    if (f.aux < 0 && this.text.isChecked && !this.text.isPartlyKnown) return null;
    f.flags = F.Arrow;
    if (this.ts && this.in(Ctx.InWhenTrue) && this.tok() !== T.Name) {
      const whole = this.attempt(() => this.arrowBeforeColon(f, isCalledSoon));
      if (whole === null) this.notArrows.set(pos, this.ctx & DECIDES_NAMES);
      return whole;
    }
    const before = this.binder.save();
    const begun = this.begin(isCalledSoon);
    if (this.attempt(() => this.arrowHead(f)) !== null) return this.arrowBody(f, begun);
    this.binder.restore(before);
    this.lx.skims = begun.skims;
    if (this.lx.attempts > 0) this.notArrows.set(pos, this.ctx & DECIDES_NAMES);
    return null;
  }

  // ── classes ──

  private decorator(): Node {
    this.text.hasWhatIsLowered = true;
    if (this.lx.tok === T.LParen) return this.primary();
    let e = this.reference();
    for (;;) {
      if (this.eat(T.Dot)) e = this.member(e, 0);
      else if (!this.ts || this.lx.nl || !this.eat(T.Bang)) break;
    }
    while (this.tok() === T.LParen || (this.ts && this.tok() === T.Lt)) {
      const call = this.made(K.Call, e, "", e, null);
      if (this.tok() === T.Lt) this.typeArguments(call);
      this.args(call);
      e = this.done(call);
      if ((this.text.syntax & Syntax.OldDecorators) === 0) break;
      while (this.eat(T.Dot)) e = this.member(e, 0);
    }
    return e;
  }

  decorators(into: Node): void {
    while (this.eat(T.At)) into.list.push(this.decorator());
  }

  /** Those before `export`. */
  earlyDecorators: Node | null = null;

  classExpression(): Node {
    return this.classOf(D.Nothing, true);
  }

  classDeclaration(nameOptional: boolean): Node {
    const n = this.node(K.ClassDecl);
    n.a = this.classOf(this.ts ? D.Mergeable : D.Lexical, nameOptional);
    return this.done(n);
  }

  private classOf(kind: D, nameOptional: boolean): Node {
    const decorators = this.earlyDecorators ?? this.node(K.Seq);
    if (this.earlyDecorators === null) this.decorators(decorators);
    this.earlyDecorators = null;
    const isAbstract = this.ts && this.eatWord(W.Abstract);
    const c = this.node(K.Class);
    if (decorators.list.length > 0) c.c = decorators;
    if (isAbstract) c.flags = F.Abstract;
    this.expect(T.Class);
    const saved = this.ctx;
    this.ctx = (this.ctx | Ctx.Strict) & ~Ctx.InWhenTrue;
    const isNamed = this.lx.tok === T.Name && !(this.ts && nameOptional && this.isWord(W.Implements));
    if (this.tok() === T.LBrace && !nameOptional) this.fail("Class statements must have a name.");
    const name = isNamed || !nameOptional ? this.bindingName(kind, "class") : null;
    this.binder.open(false);
    if (name !== null) {
      c.str = name.str;
      this.declare(name, D.Lexical);
    }
    if (this.ts && this.tok() === T.Lt) this.typeParameters(c);
    if (this.eat(T.Extends)) {
      c.a = this.leftHandSide();
      if (this.ts && this.isOpenAngle()) {
        c.b = this.node(K.TRef);
        this.typeArguments(c.b);
      }
    }
    if (this.ts && this.eatWord(W.Implements)) {
      do c.more().list2.push(this.type());
      while (this.eat(T.Comma));
    }
    const firstOutside = this.usedOutside.length;
    this.classBody(c);
    this.binder.close();
    for (const id of this.usedOutside.splice(firstOutside)) this.binder.use(id);
    this.ctx = saved;
    return this.done(c);
  }

  private classBody(c: Node): void {
    this.enter();
    this.expect(T.LBrace, "Expected opening '{' at the start of a class body.");
    this.binder.open(false);
    let sawCtor = false;
    while (!this.eat(T.RBrace)) {
      if (this.eat(T.Semi)) continue;
      const noted = this.usedOutside.length;
      this.notesTypeNames = (this.text.syntax & Syntax.Metadata) !== 0 && this.binder.isOn;
      const m = this.classMember(c);
      this.notesTypeNames = false;
      const isDescribed =
        m.list.length > 0 || (m.has(F.Ctor) && c.c !== null) || m.b?.list.some(p => p.kind === K.Param && p.list.length > 0) === true;
      if (!isDescribed) this.usedOutside.length = noted;
      if (m.has(F.Ctor) && !m.b!.has(F.Declare)) {
        if (sawCtor) this.failAt("Cannot declare multiple constructors in a single class.", m);
        sawCtor = true;
      }
      if (m.kind !== K.Empty) c.list.push(m);
    }
    this.binder.close();
  }

  private staticBlock(m: Node): Node {
    m.kind = K.StaticBlock;
    const f = this.simple(K.Func);
    f.flags = F.Method | F.SimpleParams;
    const outer = this.binder.enter();
    this.within(IN_INITIALIZERS | Ctx.NoAwait, () => this.functionBody(f, outer));
    this.binder.leave(outer, false, -1);
    m.b = this.done(f);
    return this.done(m);
  }

  private modifiers(m: Node): void {
    const lx = this.lx;
    for (; lx.tok === T.Name && !lx.escaped; lx.next()) {
      const id = lx.id;
      if (id === W.Static && !m.has(F.Static) && this.isModifier(false)) m.flags |= F.Static;
      else if (id === W.Accessor && this.isModifier(true) && this.peek() !== T.Star) m.flags |= F.Accessor;
      else if (!this.ts || (id !== W.Abstract && id !== W.Declare && !this.isAccessModifier()) || !this.isModifier(!this.isAccessModifier())) break;
      else m.flags |= id === W.Readonly ? F.Readonly : id === W.Abstract ? F.Abstract : id === W.Declare ? F.Declare : 0;
      this.noteAccess(m);
    }
  }

  /** `accessor x` is a getter in `c` and a setter in `d` for a private field whose name is in `raw`. */
  private autoAccessor(m: Node): void {
    m.raw = "#" + m.pos;
    const field = (): Node => {
      const n = this.made(K.Dot, m, m.raw, this.made(K.This, m, "", null, null), null);
      n.flags = F.Private;
      return n;
    };
    m.c = this.functionOf(m, F.Method | F.Strict | F.ExprBody | F.Getter, [], field());
    const result = this.made(K.Unary, m, "", this.assignmentOf(field(), this.made(K.Ident, m, "value", null, null)), null);
    result.op = T.Void;
    m.d = this.functionOf(m, F.Method | F.Strict | F.ExprBody | F.Setter, ["value"], result);
  }

  private classMember(c: Node): Node {
    const m = this.node(K.Member);
    this.decorators(m);
    if (this.isWord(W.Static) && this.peek() === T.LBrace && m.list.length === 0) return this.staticBlock(m);
    this.modifiers(m);
    if (this.ts && this.tok() === T.LBracket && this.isIndexSignature()) {
      this.typeMember();
      m.kind = K.Empty;
      return m;
    }
    const afterModifiers = this.lx.start;
    if (!m.has(F.Accessor)) this.methodPrefix(m);
    this.propertyKey(m, true);
    const key = m.a!;
    const named = !m.has(F.Computed) && (key.kind === K.Ident || key.kind === K.Str);
    if (this.ts && this.eat(T.Question)) m.flags |= F.Optional;
    else if (this.ts && !this.lx.nl) this.eat(T.Bang);
    const special = F.Getter | F.Setter | F.Async | F.Star;
    if ((this.tok() === T.LParen || (this.ts && this.tok() === T.Lt)) && !m.has(F.Accessor)) {
      if (named && key.str === "constructor" && !m.has(F.Static)) {
        if ((m.flags & special) !== 0 || m.list.length > 0) {
          const kind = m.has(F.Async) ? "an async method" : m.has(F.Star) ? "a generator method" : "a getter or setter";
          this.failAt("Cannot declare " + kind + " named 'constructor'.", key);
        }
        m.flags |= c.a !== null ? F.Ctor | F.Derived : F.Ctor;
      }
      if (named && key.str === "prototype" && m.has(F.Static)) this.failAt("Cannot declare a static method named 'prototype'.", key);
      this.methodBody(m, afterModifiers);
    } else {
      if ((m.flags & special) !== 0) this.refuseWithoutParameters(m);
      this.text.hasWhatIsLowered ||= this.ts && m.has(F.Computed);
      if (named && key.str === "constructor") this.failAt("Cannot declare class field named 'constructor'.", key);
      if (named && key.str === "prototype" && m.has(F.Static)) this.failAt("Cannot declare a static field named 'prototype'.", key);
      if (this.ts && this.eat(T.Colon)) m.c = this.type();
      if (this.eat(T.Assign)) {
        const outer = this.binder.enter();
        m.b = this.within(IN_INITIALIZERS, () => this.assignment());
        this.binder.leave(outer, false, -1);
      }
      this.semi("Expected a ';' following a class field.");
      if (m.has(F.Abstract | F.Declare)) m.flags &= ~F.Accessor;
      if (m.has(F.Accessor)) this.autoAccessor(this.done(m));
    }
    if (m.has(F.Private) && m.b?.has(F.Declare) !== true) this.declarePrivate(m, key);
    return this.done(m);
  }

  private declarePrivate(m: Node, key: Node): void {
    if (key.str === "#constructor")
      this.failAt("Cannot declare " + (m.has(F.Method) ? "a private method" : "private class field") + " named '#constructor'.", key);
    const half = m.has(F.Getter | F.Setter) ? (m.has(F.Getter) ? 1 : 2) + (m.has(F.Static) ? 4 : 0) : 0;
    if (this.binder.declarePrivate(key.aux, half)) return;
    if (half !== 0) this.failAt("Declared private setter with an already used name.", key);
    this.failAt("Cannot declare private " + (m.has(F.Method) ? "method" : "field") + " twice.", key);
  }

  methodBody(m: Node, pos: i32): void {
    const f = this.nodeAt(K.Func, pos);
    f.flags = (m.flags & (F.Async | F.Star | F.Getter | F.Setter | F.Ctor | F.Derived | F.Static)) | F.Method;
    const needsParameters = this.ts && (m.has(F.Ctor) || (this.text.syntax & Syntax.OldDecorators) !== 0);
    this.within(this.functionContext(f.flags) | Ctx.SuperProp | (m.has(F.Derived) ? Ctx.SuperCall : 0), () =>
      this.functionRest(f, needsParameters, -1),
    );
    if ((m.flags & (F.Getter | F.Setter)) === 0) m.flags |= F.Method;
    m.b = f;
  }
}
