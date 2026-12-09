"use dough";
import { F, K, Node, T } from "./ast.ts";
import { D } from "./binder.ts";
import { Ctx, Label } from "./parser-base.ts";
import { isOperation } from "./parser-expr.ts";
import { JsxParser } from "./parser-jsx.ts";
import { W } from "./text.ts";

const ONLY_IN_BLOCKS = "Function declarations are only allowed inside block statements or at the top level of a program.";
const ONLY_IN_STRICT_BLOCKS = "Function declarations are only allowed inside blocks or switch statements in strict mode.";
const AFTER_DECLARATION = "Expected ';' after variable declaration.";
const NO_GENERATOR = "Unexpected token '*'. Cannot use generator function declaration in single-statement context.";

export abstract class StatementParser extends JsxParser {
  abstract importOrExport(topLevel: boolean): Node;
  abstract typeDeclaration(): Node | null;
  abstract enumDeclaration(flags: i32): Node;

  block(guardsOuter: boolean, why: string = ""): Node {
    const n = this.node(K.Block);
    this.expect(T.LBrace, why);
    this.binder.open(guardsOuter);
    while (this.lx.tok !== T.RBrace) this.statementInto(n, false);
    this.binder.close();
    this.lx.next();
    return this.done(n);
  }

  private isLetDeclaration(allowDecl: boolean): boolean {
    return this.looksAhead(() => {
      const t = this.tok();
      if (t === T.LBracket) return true;
      return (allowDecl || !this.lx.nl) && (t === T.LBrace || t === T.Name || (t >= T.Break && t !== T.In && t !== T.Instanceof));
    });
  }

  private isUsing(): boolean {
    return this.isWord(W.Using) && this.peekSameLine() === T.Name;
  }

  private isAwaitUsing(): boolean {
    return this.isWord(W.Await) && this.in(Ctx.Async) && this.looksAhead(() => !this.lx.nl && this.isUsing());
  }

  private loopBody(): Node {
    return this.within(this.ctx | Ctx.InLoop, () => this.subStatement());
  }

  private subStatement(): Node {
    const s = this.statement(false, false);
    let inner = s;
    while (inner.kind === K.Labeled) inner = inner.a!;
    if (inner !== s && inner.kind === K.FuncDecl) this.unexpectedAt(inner.pos, ONLY_IN_BLOCKS);
    return s;
  }

  private ifBody(): Node {
    if (this.lx.tok !== T.Function || this.in(Ctx.Strict)) return this.subStatement();
    const b = this.node(K.Block);
    this.binder.open(false);
    const f = this.functionDeclaration(D.PlainFunction, false);
    this.binder.close();
    if (f.a!.has(F.Star)) this.failAt(NO_GENERATOR, f);
    b.list.push(f);
    return this.done(b);
  }

  kindOfFunction(isAtTop: boolean): D {
    if (isAtTop) return D.Var;
    return this.ts ? D.Mergeable : this.in(Ctx.Strict) ? D.Lexical : D.PlainFunction;
  }

  private ended(n: Node, why: string = ""): Node {
    this.semi(why);
    return this.done(n);
  }

  statement(allowDecl: boolean, topLevel: boolean): Node {
    this.enter();
    const lx = this.lx;
    const isAtTop = this.isAtTopOfFunction;
    this.isAtTopOfFunction = false;
    switch (lx.tok) {
      case T.LBrace:
        return this.block(false);
      case T.Semi:
        return this.simple(K.Empty);
      case T.Var: {
        const n = this.ended(this.declarations(T.Var, false), AFTER_DECLARATION);
        if (!topLevel && !isAtTop && !this.in(Ctx.InFunction)) this.text.hasWhatIsLowered ||= n.list.some(d => d.a!.str === "module" || d.a!.str === "exports");
        return n;
      }
      case T.Const:
        if (!allowDecl) this.unexpected();
        if (!this.ts || this.peek() !== T.Enum) return this.ended(this.declarations(T.Const, false), AFTER_DECLARATION);
        lx.next();
        return this.enumDeclaration(F.Readonly);
      case T.Function:
        if (!allowDecl && this.in(Ctx.Strict)) this.fail(ONLY_IN_STRICT_BLOCKS);
        if (!allowDecl) this.unexpected(ONLY_IN_BLOCKS);
        return this.functionDeclaration(this.kindOfFunction(isAtTop), false);
      case T.At:
        if (!allowDecl) this.unexpected();
        return this.decorated(topLevel);
      case T.Class:
        if (!allowDecl) this.unexpected("'class' declaration is not directly within a block statement.");
        return this.classDeclaration(false);
      case T.Enum:
        if (!this.ts || !allowDecl) this.unexpected();
        return this.enumDeclaration(0);
      case T.If:
        return this.ifStatement();
      case T.For:
        return this.forStatement();
      case T.While: {
        const n = this.simple(K.While);
        if (this.tok() === T.LParen && lx.nextByte() === 41) this.fail("Must provide an expression as a while loop condition.");
        n.a = this.parenthesized("a while loop condition");
        n.d = this.loopBody();
        return this.done(n);
      }
      case T.Do: {
        const n = this.simple(K.DoWhile);
        n.d = this.loopBody();
        this.expect(T.While, "Expected 'while' to end a do-while loop.");
        n.a = this.parenthesized("a do-while loop condition");
        this.eat(T.Semi);
        return this.done(n);
      }
      case T.Return: {
        if (!this.in(Ctx.InFunction)) this.fail("Return statements are only valid inside functions.");
        const n = this.simple(K.Return);
        if (!this.canEnd()) n.a = this.expression();
        return this.ended(n, "Expected a ';' following a return statement.");
      }
      case T.Break:
      case T.Continue:
        return this.jump();
      case T.Throw: {
        const n = this.simple(K.Throw);
        if (lx.nl || this.tok() === T.EOF) this.fail("Cannot have a newline after 'throw'.");
        n.a = this.expression();
        return this.ended(n, "Expected a ';' after a throw statement.");
      }
      case T.Try:
        return this.tryStatement();
      case T.Switch:
        return this.switchStatement();
      case T.With: {
        if (this.in(Ctx.Strict)) this.fail("'with' statements are not valid in strict mode.");
        const n = this.simple(K.With);
        n.a = this.parenthesized("a subject of a 'with' statement");
        n.d = this.subStatement();
        return this.done(n);
      }
      case T.Debugger:
        return this.ended(this.simple(K.Debugger), "Debugger keyword must be followed by a ';'.");
      case T.Import: {
        const t = this.peek();
        if (t === T.LParen || t === T.Dot) break;
        return this.importOrExport(topLevel);
      }
      case T.Export:
        return this.importOrExport(topLevel);
      case T.Name: {
        const d = lx.id <= W.Require && !lx.escaped ? this.startedByWord(allowDecl, topLevel, isAtTop) : null;
        if (d !== null) return d;
        if (this.nextIs(T.Colon, 58)) return this.labeled(isAtTop);
        break;
      }
      default:
        break;
    }
    const n = this.node(K.Expr);
    n.a = this.expression();
    return this.ended(n);
  }

  private refuseNext(why: string): never {
    this.unexpectedAt(this.lx.pos, why);
  }

  private startedByWord(allowDecl: boolean, topLevel: boolean, isAtTop: boolean): Node | null {
    const id = this.lx.id;
    if (id === W.Let && this.isLetDeclaration(allowDecl)) {
      if (!allowDecl) this.refuseNext(this.peek() === T.LBracket ? "Cannot use lexical declaration in single-statement context." : "");
      return this.ended(this.declarations(T.Let, false), AFTER_DECLARATION);
    }
    if (id === W.Async && this.peekSameLine() === T.Function) {
      if (!allowDecl) this.refuseNext("Cannot use async function declaration in single-statement context.");
      return this.functionDeclaration(this.kindOfFunction(isAtTop), false);
    }
    if (allowDecl && (this.isUsing() || this.isAwaitUsing())) {
      if (topLevel && !this.isModule && !this.in(Ctx.InFunction))
        this.fail("'using' declaration is not allowed at the top level of a script or eval.");
      return this.ended(this.usingDeclarations(false));
    }
    const d = this.ts ? this.typeDeclaration() : null;
    if (!allowDecl && (d?.kind === K.ClassDecl || d?.kind === K.Namespace)) this.unexpectedAt(d.pos, "");
    return d;
  }

  private decorated(topLevel: boolean): Node {
    if (this.earlyDecorators !== null) this.unexpected();
    const decorators = this.node(K.Seq);
    this.decorators(decorators);
    this.earlyDecorators = decorators;
    const n = this.tok() === T.Export ? this.importOrExport(topLevel) : this.classDeclaration(false);
    if (n.kind !== K.ClassDecl && n.a?.kind !== K.ClassDecl) this.failAt("Only a class can have decorators", n);
    return n;
  }

  private ifStatement(): Node {
    const first = this.simple(K.If);
    const chain: Node[] = [];
    for (let n = first; ; n = n.c!) {
      n.a = this.parenthesized("an 'if' condition");
      this.text.hasWhatIsLowered ||= this.tok() === T.Semi || (this.tok() === T.LBrace && this.lx.nextByte() === 125);
      n.b = this.ifBody();
      if (!this.eat(T.Else)) break;
      if (this.tok() !== T.If) {
        n.c = this.ifBody();
        break;
      }
      n.c = this.simple(K.If);
      chain.push(n.c);
    }
    for (const n of chain) this.done(n);
    return this.done(first);
  }

  private usingDeclarations(inFor: boolean): Node {
    const isAsync = this.eatWord(W.Await);
    if (isAsync) this.noteAwait();
    const n = this.declarations(T.Using, inFor);
    if (isAsync) n.flags |= F.Async;
    return n;
  }

  private afterLabel: i32 = -1;

  private labeled(isAtTop: boolean): Node {
    const n = this.node(K.Labeled);
    n.str = this.identifier(this.lx.id < W.Yield ? "" : "label").str;
    if (this.labels.some(l => l.name === n.str)) {
      const isRepeated = n.pos === this.afterLabel;
      this.refuseNext((isRepeated ? "Attempted to redeclare the label '" : "Cannot find scope for the label '") + n.str + "'.");
    }
    this.labels.push(new Label(n.str, n.pos === this.afterLabel));
    this.lx.next();
    this.afterLabel = this.lx.start;
    if (this.tok() === T.For || this.tok() === T.While || this.tok() === T.Do) {
      let i = this.labels.length - 1;
      do this.labels[i].isLoop = true;
      while (this.labels[i--].isRepeated);
    }
    if (this.tok() === T.Function) {
      if (this.in(Ctx.Strict)) this.fail(ONLY_IN_STRICT_BLOCKS);
      n.a = this.functionDeclaration(this.kindOfFunction(isAtTop), false);
      if (n.a.a!.has(F.Star)) this.failAt(NO_GENERATOR, n);
    } else {
      this.isAtTopOfFunction = isAtTop;
      n.a = this.statement(false, false);
    }
    this.labels.pop();
    return this.done(n);
  }

  private jump(): Node {
    const isBreak = this.lx.tok === T.Break;
    const n = this.simple(isBreak ? K.Break : K.Continue);
    if (this.tok() === T.Name && !this.lx.nl) {
      n.str = this.identifier().str;
      const label = this.labels.find(l => l.name === n.str);
      if (label === undefined) this.failAt("Cannot use the undeclared label '" + n.str + "'.", n);
      if (!isBreak && !label.isLoop) this.failAt("Cannot continue to the label '" + n.str + "' as it is not targeting a loop.", n);
    } else if (this.tok() !== T.Semi && !this.canEnd()) {
      this.unexpected("Expected an identifier as the target for a " + (isBreak ? "break" : "continue") + " statement.");
    } else if ((this.ctx & (isBreak ? Ctx.InLoop | Ctx.InSwitch : Ctx.InLoop)) === 0) {
      this.failAt((isBreak ? "'break' is only valid inside a switch or" : "'continue' is only valid inside a") + " loop statement.", n);
    }
    return this.ended(n);
  }

  private tryStatement(): Node {
    const n = this.simple(K.Try);
    n.a = this.block(false, "Expected a block statement as body of a try statement.");
    if (this.eat(T.Catch)) {
      this.binder.open(false);
      if (this.eat(T.LParen)) {
        n.b = this.tok() === T.Name ? this.bindingName(D.Caught) : this.bindingTarget(D.CaughtPart);
        if (this.ts && this.eat(T.Colon)) this.type();
        this.expect(T.RParen, "Expected ')' to end a 'catch' target.");
      }
      n.c = this.block(true, "Expected exception handler to be a block statement.");
      this.binder.close();
    }
    if (this.eat(T.Finally)) n.d = this.block(false, "Expected block statement for finally body.");
    if (n.c === null && n.d === null) this.unexpected("Try statements must have at least a catch or finally block.");
    return this.done(n);
  }

  private switchStatement(): Node {
    const n = this.simple(K.Switch);
    n.a = this.parenthesized("a subject of a 'switch'");
    this.expect(T.LBrace, "Expected '{' to start a body of a 'switch'.");
    this.binder.open(false);
    const saved = this.ctx;
    this.ctx |= Ctx.InSwitch;
    let sawDefault = false;
    while (!this.eat(T.RBrace)) {
      const mark = this.pooled;
      const c = this.node(K.Case);
      if (!sawDefault && this.eat(T.Default)) {
        sawDefault = true;
        this.expect(T.Colon, "Expected a ':' after switch default clause.");
      } else {
        this.expect(T.Case, "Expected '}' to end a body of a 'switch'.");
        c.a = this.expression();
        this.expect(T.Colon, "Expected a ':' after switch clause expression.");
      }
      while (this.tok() !== T.Case && this.tok() !== T.Default && this.tok() !== T.RBrace) {
        if (this.isUsing() || this.isAwaitUsing())
          this.fail("'using' declaration is not allowed directly in a switch case or default clause.");
        this.text.hasWhatIsLowered ||= this.tok() === T.Function;
        this.statementInto(c, false);
      }
      if (this.lx.skims) this.pooled = mark;
      else n.list.push(this.done(c));
    }
    this.ctx = saved;
    this.binder.close();
    return this.done(n);
  }

  private declarations(kind: T, inFor: boolean): Node {
    const n = this.simple(K.Var);
    n.op = kind;
    do {
      const d = this.node(K.Decl);
      if (kind === T.Using && this.lx.tok !== T.Name) this.unexpected();
      const first = this.binder.declared.length;
      d.a = this.bindingTarget(kind === T.Var ? D.Var : D.Lexical, kind === T.Let ? "let variable" : "const variable");
      if (kind !== T.Var && kind !== T.Let && this.binder.freeze(first)) this.text.isDoubtful = true;
      if (this.ts) {
        if (this.eat(T.Bang)) d.flags |= F.Abstract;
        if (this.eat(T.Colon)) d.c = this.type();
      }
      if (this.eat(T.Assign)) d.b = this.assignment();
      else if (!inFor) this.requireInitializer(n, d, false);
      n.list.push(this.done(d));
    } while (this.eat(T.Comma));
    return this.done(n);
  }

  private requireInitializer(n: Node, d: Node, inFor: boolean): void {
    if (d.b !== null || this.in(Ctx.Ambient)) return;
    if (d.a!.kind !== K.Ident) this.unexpected("Expected an initializer in destructuring variable declaration.");
    if (n.op !== T.Const && n.op !== T.Using) return;
    const word = n.op === T.Const ? "const" : "using";
    if (inFor) this.unexpected(word + " variables in for loops must have initializers.");
    this.unexpected(word + " declared variable '" + d.a!.str + "' must have an initializer.");
  }

  private usingIsFollowedByOf(): boolean {
    return this.looksAhead(() => this.eatWord(W.Of) && this.tok() !== T.Assign);
  }

  private forInit(): Node {
    const t = this.tok();
    if (t === T.Var || t === T.Const) return this.declarations(t, true);
    if (this.isWord(W.Let) && this.isLetDeclaration(true)) return this.declarations(T.Let, true);
    if (this.isAwaitUsing() || (this.isUsing() && !this.usingIsFollowedByOf())) return this.usingDeclarations(true);
    return this.expressionKeepingCover();
  }

  private checkLoopVariable(init: Node, isOf: boolean): void {
    if (init.list.length !== 1) this.unexpected("can only declare a single variable in an enumeration.");
    const d = init.list[0];
    const legacy = !isOf && init.op === T.Var && d.a!.kind === K.Ident && !this.in(Ctx.Strict);
    if (d.b !== null && !legacy)
      this.failAt("Cannot assign to the loop variable inside a for-" + (isOf ? "of" : "in") + " loop header.", d);
    if (init.op === T.Using && !isOf) this.unexpected("Cannot use 'using' declaration in for-in loop.");
  }

  private forStatement(): Node {
    const n = this.simple(K.For);
    const isAwait = this.in(Ctx.Async) && this.eatWord(W.Await);
    if (isAwait) this.noteAwait();
    else if (this.isWord(W.Await)) this.fail("for-await-of can only be used in an async function or async generator.");
    this.expect(T.LParen, "Expected '(' to start a for-loop header.");
    this.binder.open(false);
    const startsWithLet = this.isWord(W.Let);
    const startsWithAsync = this.isWord(W.Async);
    const cover = this.coverInit;
    this.coverInit = -1;
    const init = this.tok() === T.Semi ? null : this.within(this.ctx | Ctx.NoIn, () => this.forInit());
    const isOf = this.isWord(W.Of);
    n.a = init;
    if (init !== null && (isOf || (this.tok() === T.In && !isAwait))) {
      if (init.kind === K.Var) {
        this.checkLoopVariable(init, isOf);
      } else {
        if (isOf && startsWithLet) this.unexpected("The left hand side of a for-of statement cannot start with 'let'.");
        const isAsync = startsWithAsync && init.kind === K.Ident && !init.has(F.Paren);
        if (isOf && isAsync && !isAwait) this.unexpected();
        if (isOperation(init)) this.unexpected("Expected a reference on the left hand side of an enumeration statement.");
        this.toTarget(init, false);
      }
      n.kind = isOf ? K.ForOf : K.ForIn;
      if (isAwait) n.flags |= F.Async;
      this.simple(K.Empty);
      n.b = isOf ? this.assignment() : this.expression();
    } else {
      this.refuseCover();
      if (isAwait)
        this.unexpected(this.tok() === T.Semi ? "Unexpected a ';' in for-await-of header." : "Expected 'of' in for-await syntax.");
      if (this.tok() !== T.Semi) this.unexpected("Expected either 'in' or 'of' in enumeration syntax.");
      if (init !== null && init.kind === K.Var) for (const d of init.list) this.requireInitializer(init, d, true);
      this.lx.next();
      if (this.tok() !== T.Semi) n.b = this.expression();
      this.expect(T.Semi, "Expected a ';' after the for loop condition expression.");
      if (this.tok() !== T.RParen) n.c = this.expression();
    }
    this.coverInit = cover;
    if (!this.eat(T.RParen))
      this.unexpected("Expected ')' to end a for-" + (isOf ? "of" : n.kind === K.ForIn ? "in" : "loop") + " header.");
    n.d = this.loopBody();
    this.binder.close();
    return this.done(n);
  }
}
