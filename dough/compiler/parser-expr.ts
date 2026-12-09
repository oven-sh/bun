"use dough";
import { Data } from "./data.ts";
import { F, K, Node, T } from "./ast.ts";
import { OCTAL_ESCAPE, OCTAL_NUMBER } from "./lexer.ts";
import { Ctx } from "./parser-base.ts";
import { TypeParser } from "./parser-types.ts";
import { Syntax, Uses, W } from "./text.ts";

const precedences = new Uint8Array(T.Using + 1);
function rank(precedence: u8, operators: T[]): void {
  for (const t of operators) precedences[t] = precedence;
}
rank(1, [T.Nullish]);
rank(2, [T.OrOr]);
rank(3, [T.AndAnd]);
rank(4, [T.Bar]);
rank(5, [T.Caret]);
rank(6, [T.Amp]);
rank(7, [T.EqEq, T.NotEq, T.EqEqEq, T.NotEqEq]);
rank(8, [T.Lt, T.Gt, T.Le, T.Ge, T.Instanceof, T.In]);
rank(9, [T.Shl, T.Shr, T.UShr]);
rank(10, [T.Plus, T.Minus]);
rank(11, [T.Star, T.Slash, T.Percent]);
rank(12, [T.StarStar]);

const NO_REFERENCE = "Left side of assignment is not a reference.";
const NO_PREFIX_INC = "Prefix ++ operator applied to value that is not a reference.";
const NO_PREFIX_DEC = "Prefix -- operator applied to value that is not a reference.";
const NO_POSTFIX_INC = "Postfix ++ operator applied to value that is not a reference.";
const NO_POSTFIX_DEC = "Postfix -- operator applied to value that is not a reference.";
const NO_TAG = "Cannot use tagged templates in an optional chain.";
export const AFTER_ELEMENT = "Expected either a closing ']' or a ',' following an element destructuring pattern.";
const NO_PATTERN = "Cannot parse assignment pattern.";
const NO_TARGET = "Invalid destructuring assignment target.";

export function isOperation(n: Node): boolean {
  return (n.kind === K.Binary || n.kind === K.Logical || n.kind === K.Unary || n.kind === K.Cond) && !n.has(F.Paren);
}

const MUCH_DATA = 32768;

export abstract class ExpressionParser extends TypeParser {
  abstract arrowFunction(): Node | null;
  abstract refuseAsParameters(start: i32, ctx: i32): void;
  abstract functionExpression(isCalledSoon: boolean): Node;
  abstract classExpression(): Node;
  abstract methodBody(m: Node, pos: i32): void;
  abstract element(): Node;

  // ── targets ──

  /** Turns an expression into the target of an assignment. */
  toTarget(n: Node, simpleOnly: boolean, problem: string = NO_REFERENCE): void {
    if (n.kind === K.Ident) return this.checkTargetName(n);
    if (n.kind === K.Dot || n.kind === K.Index) return;
    if (n.kind === K.Call && !this.in(Ctx.Strict) && n.a!.kind !== K.Super) return void (this.text.isDoubtful = true);
    if (n.kind === K.As || n.kind === K.NonNull) return this.toTarget(n.a!, true, problem);
    if ((n.kind !== K.Array && n.kind !== K.Object) || simpleOnly || n.has(F.Paren)) this.failAt(problem, n);
    this.enter();
    const isArray = n.kind === K.Array;
    n.kind = isArray ? K.ArrayPat : K.ObjectPat;
    for (let i = 0; i < n.list.length; i++) {
      const e = n.list[i];
      if (e.kind === K.Spread) {
        if (i !== n.list.length - 1 || n.has(F.TrailingComma))
          this.unexpectedAt(e.end, isArray ? "Expected a closing ']' following a rest element destructuring pattern." : NO_PATTERN);
        e.kind = K.Rest;
        this.toNestedTarget(e.a!, !isArray);
      } else if (e.kind === K.Prop) {
        if ((e.flags & (F.Getter | F.Setter | F.Method)) !== 0) this.unexpectedAt(e.has(F.Method) ? e.a!.end : e.a!.pos, NO_PATTERN);
        if (e.has(F.Shorthand)) this.checkAbbreviated(e.a!);
        this.toElement(e.b!);
      } else if (e.kind !== K.Omitted) {
        this.toElement(e);
      }
    }
  }

  private toNestedTarget(e: Node, simpleOnly: boolean): void {
    if (e.kind === K.Call) this.failAt(NO_TARGET, e);
    this.toTarget(e, simpleOnly, NO_TARGET);
  }

  private toElement(e: Node): void {
    if (e.kind === K.Assign && e.op === T.Assign && !e.has(F.Paren)) {
      e.kind = K.AssignPat;
      if (e.a!.kind === K.Call) this.failAt(NO_TARGET, e);
    } else if (e.kind === K.AssignPat) {
      this.checkTargetName(e.a!);
    } else {
      if (e.kind === K.Binary && !e.has(F.Paren)) this.unexpectedAt(e.a!.end, AFTER_ELEMENT);
      this.toNestedTarget(e, false);
    }
  }

  withDefault(target: Node): Node {
    const n = this.nodeAt(K.AssignPat, target.pos);
    this.lx.next();
    n.a = target;
    n.b = this.assignmentAllowingIn();
    return this.done(n);
  }

  // ── operators ──

  expression(): Node {
    const first = this.assignment();
    return this.lx.tok === T.Comma ? this.sequence(first) : first;
  }

  private sequence(first: Node): Node {
    const n = this.nodeAt(K.Seq, first.pos);
    n.list.push(first);
    while (this.eat(T.Comma)) n.list.push(this.assignment());
    return this.done(n);
  }

  expressionKeepingCover(): Node {
    const first = this.assignmentKeepingCover();
    return this.lx.tok === T.Comma ? this.sequence(first) : first;
  }

  refuseCover(): void {
    if (this.coverInit >= 0) this.refuseProperty(this.coverInit);
  }

  private refuseProperty(at: i32): never {
    "use cold";
    this.lx.pos = at;
    this.lx.next();
    const name = this.lx.str;
    if (this.peek() === T.Colon) this.fail("Attempted to redefine __proto__ property.");
    this.unexpectedAt(this.lx.pos, "Expected a ':' following the property name '" + name + "'.");
  }

  assignment(): Node {
    const cover = this.coverInit;
    this.coverInit = -1;
    const e = this.assignmentKeepingCover();
    this.refuseCover();
    this.coverInit = cover;
    return e;
  }

  private assignmentKeepingCover(): Node {
    this.enter();
    const lx = this.lx;
    const pos = lx.start;
    if (lx.tok === T.Name && lx.id === W.Yield && this.in(Ctx.Generator)) return this.yieldExpression();
    if (lx.tok === T.Name || lx.tok === T.LParen || lx.tok === T.Lt) {
      this.startOfAssignment = pos;
      const arrow = this.arrowFunction();
      if (arrow !== null) return arrow;
    }
    const cover = this.coverInit;
    this.coverInit = -1;
    const left = this.binary(0);
    const op = this.tok();
    if ((left.kind !== K.Object && left.kind !== K.Array) || op === T.Question) this.refuseCover();
    if (cover >= 0 || op === T.Assign) this.coverInit = cover;
    if (op === T.Question) return this.conditional(left);
    if (op < T.Assign || op > T.NullishEq) return left;
    if (op >= T.AndAndEq && left.kind === K.Call) this.failAt(NO_REFERENCE, left);
    if (left.kind === K.ImportMeta) this.failAt("import.meta can't be the left hand side of an assignment expression.", left);
    if (isOperation(left)) this.fail("Left hand side of operator '" + lx.units.slice(lx.start, lx.pos) + "' must be a reference.");
    this.toTarget(left, op !== T.Assign);
    const n = this.nodeAt(K.Assign, pos);
    n.op = op;
    n.a = left;
    lx.next();
    n.b = this.assignment();
    return this.done(n);
  }

  private yieldExpression(): Node {
    if (this.in(Ctx.InParams)) this.unexpected("Cannot use yield expression within parameters.");
    const n = this.simple(K.Yield);
    if (this.lx.nl) return n;
    const t = this.tok();
    if (this.eat(T.Star)) n.flags |= F.Star;
    else if (
      t === T.RParen ||
      t === T.RBracket ||
      t === T.RBrace ||
      t === T.Comma ||
      t === T.Semi ||
      t === T.Colon ||
      t === T.EOF ||
      t === T.In
    )
      return n;
    n.a = this.assignment();
    return this.done(n);
  }

  private conditional(test: Node): Node {
    const n = this.nodeAt(K.Cond, test.pos);
    this.lx.next();
    n.a = test;
    n.b = this.within((this.ctx & ~Ctx.NoIn) | Ctx.InWhenTrue, () => this.assignment());
    this.expect(T.Colon, "Expected ':' in ternary operator.");
    n.c = this.assignment();
    return this.done(n);
  }

  private cast(left: Node): Node {
    const isAs = this.lx.id === W.As;
    this.lx.next();
    const n = this.nodeAt(K.As, left.pos);
    n.a = left;
    if (!isAs || !this.eat(T.Const)) n.b = this.type();
    return isAs ? this.done(n) : left;
  }

  private privateName(min: int): Node {
    const n = this.nameNode();
    n.kind = K.PrivateName;
    this.binder.use(n.aux);
    this.lx.next();
    if (this.tok() !== T.In || min >= 8 || this.in(Ctx.NoIn))
      this.fail("Bare private name can only be used as the left-hand side of an `in` expression.");
    return n;
  }

  private binary(min: int): Node {
    const lx = this.lx;
    const pos = lx.start;
    let left = lx.tok === T.Private ? this.privateName(min) : this.unary();
    for (;;) {
      const op = this.tok();
      const p = precedences[op];
      if (p <= min) {
        if (op !== T.Name || !this.ts || lx.nl || min >= 8 || (lx.id !== W.As && lx.id !== W.Satisfies)) return left;
        left = this.cast(left);
        continue;
      }
      if (op === T.In && this.in(Ctx.NoIn)) return left;
      if (lx.escaped) this.unexpected();
      if (op === T.StarStar && (left.kind === K.Unary || left.kind === K.Await) && !left.has(F.Paren))
        this.unexpected(
          "Ambiguous unary expression in the left hand side of the exponentiation expression; parentheses must be used to disambiguate the expression.",
        );
      lx.next();
      const n = this.nodeAt(p <= 3 ? K.Logical : K.Binary, pos);
      n.op = op;
      n.a = left;
      if (op === T.StarStar) this.enter();
      n.b = this.binary(op === T.StarStar ? p - 1 : p);
      if (p <= 3 && (this.mixesNullish(op, left) || this.mixesNullish(op, n.b)))
        this.unexpectedAt(
          this.mixesNullish(op, left) ? left.end : n.b.a!.end,
          "Coalescing and logical operators used together in the same expression; parentheses must be used to disambiguate.",
        );
      left = this.done(n);
    }
  }

  private mixesNullish(op: T, operand: Node): boolean {
    return operand.kind === K.Logical && !operand.has(F.Paren) && (op === T.Nullish) !== (operand.op === T.Nullish);
  }

  /** The operand follows the current token. */
  private prefixed(kind: K): Node {
    const op = this.tok();
    const n = this.simple(kind);
    n.op = op;
    this.enter();
    n.a = this.unary();
    return this.done(n);
  }

  private deletion(): Node {
    const n = this.prefixed(K.Unary);
    const e = n.a!;
    if (e.kind === K.Ident && this.in(Ctx.Strict) && !this.ts)
      this.failAt("Cannot delete unqualified property '" + e.str + "' in strict mode.", n);
    const inner = e.kind === K.OptChain ? e.a! : e;
    if (inner.kind === K.Dot && inner.has(F.Private)) this.failAt("Cannot delete private field " + inner.str + ".", n);
    return n;
  }

  /** `<T>x` */
  private assertion(): Node {
    const n = this.simple(K.As);
    n.b = this.type();
    this.closeAngle();
    this.enter();
    n.a = this.unary();
    return this.done(n);
  }

  noteAwait(): void {
    if (this.in(Ctx.TopLevel)) this.text.hasAwait = true;
  }

  unary(): Node {
    const lx = this.lx;
    switch (lx.tok) {
      case T.Bang: {
        if (lx.nextByte() !== 102 || this.peek() !== T.Function) return this.prefixed(K.Unary);
        const n = this.simple(K.Unary);
        n.op = T.Bang;
        n.a = this.postfix(this.suffixes(lx.start, this.functionExpression(true), true));
        return this.done(n);
      }
      case T.Tilde:
      case T.Plus:
      case T.Minus:
      case T.Typeof:
        return this.prefixed(K.Unary);
      case T.Void: {
        const n = this.prefixed(K.Unary), kind = n.a!.kind;
        this.text.hasWhatIsLowered ||= kind !== K.Num && kind !== K.Call && kind !== K.Await && kind !== K.New && kind !== K.Assign && kind !== K.OptChain;
        return n;
      }
      case T.Delete:
        return this.deletion();
      case T.Inc:
      case T.Dec: {
        const n = this.prefixed(K.Update);
        n.flags |= F.Prefix;
        this.toTarget(n.a!, true, n.op === T.Inc ? NO_PREFIX_INC : NO_PREFIX_DEC);
        return n;
      }
      case T.Name:
        if (lx.id !== W.Await || !this.in(Ctx.Async)) break;
        if (this.in(Ctx.InParams)) this.fail("Cannot use 'await' within a parameter default expression.");
        this.noteAwait();
        return this.prefixed(K.Await);
      case T.Lt:
        if (this.ts && (this.text.syntax & Syntax.Jsx) === 0) return this.assertion();
        break;
      default:
        break;
    }
    return this.postfix(this.leftHandSide());
  }

  private postfix(e: Node): Node {
    if ((this.tok() !== T.Inc && this.tok() !== T.Dec) || this.lx.nl) return e;
    this.toTarget(e, true, this.tok() === T.Inc ? NO_POSTFIX_INC : NO_POSTFIX_DEC);
    const n = this.nodeAt(K.Update, e.pos);
    n.op = this.tok();
    n.a = e;
    this.lx.next();
    return this.done(n);
  }

  // ── calls and members ──

  args(n: Node): void {
    const saved = this.ctx;
    this.ctx &= ~(Ctx.NoIn | Ctx.InWhenTrue);
    this.expect(T.LParen);
    while (!this.eat(T.RParen)) {
      n.list.push(this.lx.tok === T.Ellipsis ? this.spread(false) : this.assignment());
      if (this.tok() !== T.RParen) this.expect(T.Comma, "Expected ')' to end an argument list.");
    }
    this.ctx = saved;
  }

  private spread(keepCover: boolean): Node {
    const s = this.simple(K.Spread);
    s.a = keepCover ? this.assignmentKeepingCover() : this.assignment();
    return this.done(s);
  }

  private newExpression(): Node {
    const n = this.simple(K.New);
    if (this.eat(T.Dot)) {
      if (!this.eatWord(W.Target)) this.unexpected('"new." can only be followed with target.');
      if (!this.in(Ctx.NewTarget) && this.in(Ctx.InFunction))
        this.failAt("new.target is not valid inside arrow functions in global code.", n);
      if (!this.in(Ctx.NewTarget)) this.failAt("new.target is only valid inside functions or static blocks.", n);
      n.kind = K.NewTarget;
      this.binder.uses |= Uses.NewTarget;
      return this.done(n);
    }
    this.enter();
    n.a = this.suffixes(this.lx.start, this.tok() === T.New ? this.newExpression() : this.primary(), false);
    let first = n.a;
    while ((first.kind === K.Dot || first.kind === K.Index) && !first.has(F.Paren)) first = first.a!;
    if (first.kind === K.ImportCall && !first.has(F.Paren)) this.failAt("Cannot use new with import.", n);
    if (n.a.kind === K.Super) this.failAt("Cannot use new with super call.", n);
    if (this.ts && this.isOpenAngle() && this.tryTypeArguments(n) && this.tok() === T.Template) n.a = this.suffixes(n.a!.pos, n.a!, false);
    if (this.tok() === T.QuestionDot) this.fail("Cannot call constructor in an optional chain.");
    if (this.tok() === T.LParen) this.args(n);
    return this.done(n);
  }

  leftHandSide(): Node {
    return this.suffixes(this.lx.start, this.lx.tok === T.New ? this.newExpression() : this.primary(), true);
  }

  member(object: Node, flags: i32): Node {
    const n = this.nodeAt(K.Dot, object.pos);
    n.a = object;
    n.flags = flags;
    n.str = this.lx.str;
    n.num = this.lx.start;
    if (this.lx.tok === T.Private) {
      if (object.kind === K.Super) this.unexpected("Cannot access private names from super.");
      n.flags |= F.Private;
      this.binder.use(this.lx.id);
    } else if (!this.isNameOrKeyword()) {
      this.unexpected("Expected a property name after '.'.");
    }
    this.lx.next();
    return this.done(n);
  }

  private index(object: Node, flags: i32): Node {
    const n = this.nodeAt(K.Index, object.pos);
    n.a = object;
    n.flags = flags;
    this.lx.next();
    n.b = this.expressionAllowingIn();
    this.expect(T.RBracket, "Expected ']' to end a subscript expression.");
    return this.done(n);
  }

  private call(n: Node, callee: Node, flags: i32): Node {
    let bare = callee;
    while (bare.kind === K.As || bare.kind === K.NonNull) bare = bare.a!;
    const isEval = bare.aux === W.Eval && bare.kind === K.Ident && flags === 0;
    n.a = isEval ? bare : callee;
    n.flags = flags;
    if (isEval) this.binder.uses |= Uses.Eval | Uses.This | Uses.Super | Uses.NewTarget;
    this.args(n);
    return this.done(n);
  }

  private optional(e: Node): Node {
    this.lx.next();
    if (this.tok() === T.LBracket) return this.index(e, F.Optional);
    if (this.tok() !== T.LParen && !(this.ts && this.isOpenAngle())) return this.member(e, F.Optional);
    const n = this.nodeAt(K.Call, e.pos);
    if (this.tok() !== T.LParen) this.typeArguments(n);
    return this.call(n, e, F.Optional);
  }

  /** `pos` is before the parentheses that `start` may be in. */
  private suffixes(pos: i32, start: Node, allowCall: boolean): Node {
    const lx = this.lx;
    let e = start;
    let inChain = false;
    for (;;) {
      if (e !== start) e.pos = pos;
      const t = this.tok();
      if (t === T.Dot) {
        lx.nextAfterDot();
        e = this.member(e, 0);
      } else if (t === T.LParen && allowCall) {
        e = this.call(this.nodeAt(K.Call, e.pos), e, 0);
      } else if (t === T.LBracket) {
        e = this.index(e, 0);
      } else if (t === T.QuestionDot && allowCall) {
        inChain = true;
        if (lx.nextByte() === 96) this.fail(NO_TAG);
        e = this.optional(e);
      } else if (t === T.Template) {
        if (inChain) this.fail(NO_TAG);
        this.text.hasTags = true;
        e = this.done(this.made(K.Tagged, e, "", e, this.template(true)));
      } else if (!this.ts) {
        break;
      } else if (t === T.Bang && !lx.nl) {
        lx.next();
        e = this.done(this.made(K.NonNull, e, "", e, null));
      } else if ((t === T.Lt || t === T.Shl) && allowCall) {
        const n = this.nodeAt(K.Call, e.pos);
        if (!this.tryTypeArguments(n)) break;
        if (this.tok() === T.LParen) e = this.call(n, e, 0);
      } else {
        break;
      }
    }
    return inChain ? this.done(this.made(K.OptChain, start, "", e, null)) : e;
  }

  // ── primary expressions ──

  private template(tagged: boolean): Node {
    const lx = this.lx;
    const n = this.node(K.Template);
    for (;;) {
      const q = this.node(K.Quasi);
      q.str = lx.str;
      q.raw = lx.raw;
      if (lx.escaped) {
        if (!tagged) lx.refuseEscape(lx.wrongEscape);
        q.flags |= F.Invalid;
      }
      n.list.push(q);
      const tail = lx.tail;
      lx.next();
      if (tail) return this.done(n);
      if (this.tok() === T.RBrace) this.unexpected("Template literal expression cannot be empty.");
      n.list.push(this.expressionAllowingIn());
      if (this.tok() !== T.RBrace) this.unexpected("Expected a closing '}' following an expression in template literal.");
      lx.continueTemplate();
    }
  }

  private literal(kind: K): Node {
    const lx = this.lx;
    if (lx.octal && this.in(Ctx.Strict)) this.fail(kind === K.Str ? OCTAL_ESCAPE : OCTAL_NUMBER);
    const n = this.node(kind);
    if (kind === K.Num) n.num = lx.num;
    else n.str = lx.str;
    lx.next();
    return this.done(n);
  }

  private regex(): Node {
    const lx = this.lx;
    lx.regex();
    const n = this.node(K.Regex);
    n.str = lx.str;
    n.raw = lx.raw;
    const problem = this.binder.isOn ? this.text.checkPattern(n.str, n.raw) : null;
    if (problem !== null) this.fail(problem);
    lx.next();
    return this.done(n);
  }

  usesThis(): void {
    this.binder.uses |= Uses.This;
  }

  private superKeyword(): Node {
    const n = this.simple(K.Super);
    const t = this.tok();
    const ok = t === T.LParen ? this.in(Ctx.SuperCall) : (t === T.Dot || t === T.LBracket) && this.in(Ctx.SuperProp);
    if (!ok && t === T.LParen && this.in(Ctx.ClassInit)) this.unexpected("super call is not valid in class field initializer context.");
    if (!ok) this.failAt("super is not valid in this context.", n);
    this.binder.uses |= Uses.This | Uses.Super | Uses.NewTarget;
    return n;
  }

  private startOfAssignment: i32 = -1;

  private group(): Node {
    const { ctx } = this, start = this.lx.start;
    if (start !== this.startOfAssignment) return this.grouped();
    try {
      const e = this.grouped();
      if (this.tok() === T.Arrow) this.unexpected();
      return e;
    } catch (e) {
      if (this.hasFailedAtArrow && this.lx.attempts === 0) this.refuseAsParameters(start, ctx);
      throw e;
    }
  }

  private grouped(): Node {
    const isListed = this.lx.start === this.startOfValue;
    this.lx.next();
    const saved = this.ctx;
    this.ctx &= ~(Ctx.NoIn | Ctx.InWhenTrue);
    this.isAfterParen = isListed ? -1 : this.lx.start;
    const e = this.expression();
    this.ctx = saved;
    this.expect(T.RParen, "Expected ')' to end a compound expression.");
    e.flags |= F.Paren;
    return e;
  }

  /** Where the token after the last `(` that groups starts. */
  isAfterParen: i32 = -1;
  /** Of the last one in a literal. Bundles list their modules as functions in parentheses, and many never run. */
  private startOfValue: i32 = -1;

  private importExpression(): Node {
    const n = this.simple(K.ImportCall);
    if (this.eat(T.Dot)) {
      if (this.isWord(W.Defer) || this.isWord(W.Source)) {
        n.str = this.anyName();
        this.text.isDoubtful = true;
      } else {
        if (!this.eatWord(W.Meta)) this.unexpected('"import." can only be followed with meta or defer.');
        if ((this.text.syntax & (Syntax.Module | Syntax.Relaxed)) === 0) this.failAt("import.meta is only valid inside modules.", n);
        n.kind = K.ImportMeta;
        this.text.hasMeta = true;
        this.binder.uses |= Uses.Meta;
        return this.done(n);
      }
    }
    this.expect(T.LParen, "import call expects one or two arguments.");
    n.a = this.assignmentAllowingIn();
    if (this.eat(T.Comma) && this.tok() !== T.RParen) {
      n.b = this.assignmentAllowingIn();
      this.eat(T.Comma);
    }
    this.expect(T.RParen, "import call expects one or two arguments.");
    return this.done(n);
  }

  primary(): Node {
    const lx = this.lx;
    switch (lx.tok) {
      case T.Name:
        if (this.isWord(W.Async) && this.peekSameLine() === T.Function) return this.functionExpression(this.isAfterParen === lx.start);
        return this.reference();
      case T.Num:
        return this.literal(K.Num);
      case T.Str:
        return this.literal(K.Str);
      case T.BigInt:
        return this.literal(K.BigInt);
      case T.Template:
        return this.template(false);
      case T.Slash:
      case T.SlashEq:
        return this.regex();
      case T.This:
        this.usesThis();
        return this.simple(K.This);
      case T.Null:
        return this.simple(K.Null);
      case T.True:
        return this.simple(K.True);
      case T.False:
        return this.simple(K.False);
      case T.Super:
        return this.superKeyword();
      case T.Function:
        return this.functionExpression(this.isAfterParen === lx.start);
      case T.At:
      case T.Class:
        return this.classExpression();
      case T.LParen:
        return this.group();
      case T.LBracket:
        return this.data() ?? this.arrayLiteral();
      case T.LBrace:
        return this.data() ?? this.objectLiteral();
      case T.Import:
        return this.importExpression();
      default:
        if (lx.tok !== T.Lt || (this.text.syntax & Syntax.Jsx) === 0) this.unexpected();
        return this.element();
    }
  }

  private reader: Data | null = null;
  noDataBefore: int = 0;

  private data(): Node | null {
    const from = this.lx.start;
    if (from < this.noDataBefore || (this.text.syntax & Syntax.Lazy) === 0 || this.lx.len - from < MUCH_DATA) return null;
    const reader = (this.reader ??= new Data(this.text));
    const end = reader.read(from);
    if (end - from < MUCH_DATA || !reader.isWorthIt()) {
      if (end >= 0 || reader.reached - from < MUCH_DATA) this.noDataBefore = Math.max(end, reader.reached);
      return null;
    }
    const n = this.node(K.Data);
    if (!this.lx.skims) n.str = reader.json();
    this.lx.pos = end | 0;
    this.lx.next();
    return this.done(n);
  }

  /** With all its nodes */
  literalAt(pos: i32): Node {
    this.noDataBefore = this.lx.len;
    this.lx.pos = pos;
    this.lx.next();
    return this.primary();
  }

  private arrayLiteral(): Node {
    const n = this.simple(K.Array);
    const saved = this.ctx;
    this.ctx &= ~(Ctx.NoIn | Ctx.InWhenTrue);
    while (!this.eat(T.RBracket)) {
      if (this.lx.tok === T.Comma) {
        n.list.push(this.simple(K.Omitted));
        continue;
      }
      this.startOfValue = this.lx.start;
      n.list.push(this.lx.tok === T.Ellipsis ? this.spread(true) : this.assignmentKeepingCover());
      if (this.tok() === T.RBracket) continue;
      this.expect(T.Comma, "Expected either a closing ']' or a ',' following an array element.");
      if (this.tok() === T.RBracket) n.flags |= F.TrailingComma;
    }
    this.ctx = saved;
    return this.done(n);
  }

  private shorthand(p: Node, key: Node): void {
    this.checkName(key, "shorthand property name");
    this.uses(key);
    p.flags |= F.Shorthand;
    p.b = this.made(K.Ident, key, key.str, null, null);
    p.b.aux = key.aux;
    if (this.tok() !== T.Assign) return;
    if (this.coverInit < 0) this.coverInit = key.pos;
    p.b = this.withDefault(p.b);
  }

  private objectLiteral(): Node {
    const n = this.simple(K.Object);
    const saved = this.ctx;
    this.ctx &= ~(Ctx.NoIn | Ctx.InWhenTrue);
    let sawProto = false;
    while (!this.eat(T.RBrace)) {
      if (this.lx.tok === T.Ellipsis) {
        n.list.push(this.spread(true));
      } else {
        const p = this.node(K.Prop);
        this.methodPrefix(p);
        const wasName = this.tok() === T.Name;
        this.propertyKey(p, false, "Expected a property name.");
        const key = p.a!;
        if (this.tok() === T.LParen || (this.ts && this.tok() === T.Lt)) {
          this.methodBody(p, p.pos);
          if (p.b!.has(F.Declare)) this.unexpected();
        } else if ((p.flags & (F.Getter | F.Setter | F.Async | F.Star)) !== 0) {
          this.refuseWithoutParameters(p);
        } else if (this.eat(T.Colon)) {
          this.startOfValue = this.lx.start;
          p.b = this.assignmentKeepingCover();
          if (key.str === "__proto__" && !p.has(F.Computed)) {
            if (sawProto && this.coverInit < 0) this.coverInit = p.pos;
            sawProto = true;
          }
        } else {
          if (!wasName || this.tok() === T.Name) this.refuseShorthand(p, key, wasName);
          this.shorthand(p, key);
        }
        n.list.push(this.done(p));
      }
      if (this.tok() === T.RBrace) continue;
      this.expect(T.Comma, "Expected '}' to end an object literal.");
      if (this.tok() === T.RBrace) n.flags |= F.TrailingComma;
    }
    this.ctx = saved;
    return this.done(n);
  }

  refuseWithoutParameters(m: Node): never {
    "use cold";
    if (!m.has(F.Getter | F.Setter)) this.unexpected("Expected a parenthesis for argument list.");
    this.unexpected("Expected a parameter list for " + (m.has(F.Getter) ? "getter" : "setter") + " definition.");
  }

  private refuseShorthand(p: Node, key: Node, wasName: boolean): never {
    "use cold";
    const isComplete = this.tok() === T.RBrace || this.tok() === T.Comma;
    if (p.has(F.Computed) || (key.kind !== K.Ident && key.kind !== K.Str)) this.unexpected("Expected ':' after property name.");
    if (wasName && key.aux === W.Async) this.unexpected("Expected a property name following keyword 'async'.");
    if (!isComplete) this.unexpected("Expected a ':' following the property name '" + key.str + "'.");
    if (key.kind === K.Str) this.unexpected("Expected an identifier as property name.");
    this.lx.pos = key.pos;
    this.lx.next();
    this.refuseAsName("shorthand property name", "");
  }

  methodPrefix(m: Node): void {
    if (this.isWord(W.Async) && this.isModifier(true)) {
      m.flags |= F.Async;
      this.lx.next();
    }
    if (this.eat(T.Star)) {
      m.flags |= F.Star;
    } else if (!m.has(F.Async) && (this.isWord(W.Get) || this.isWord(W.Set)) && this.isModifier(false) && this.peek() !== T.Star) {
      m.flags |= this.lx.id === W.Get ? F.Getter : F.Setter;
      this.lx.next();
    }
  }

  propertyKey(p: Node, allowPrivate: boolean, why: string = ""): void {
    const lx = this.lx;
    if (lx.tok === T.LBracket) {
      lx.next();
      p.a = this.assignmentAllowingIn();
      p.flags |= F.Computed;
      this.expect(T.RBracket, "Expected ']' to end a computed property name.");
    } else if (lx.tok === T.Str || lx.tok === T.Num || lx.tok === T.BigInt) {
      p.a = this.primary();
    } else {
      if (lx.tok === T.Private && allowPrivate) p.flags |= F.Private;
      else if (!this.isNameOrKeyword()) this.unexpected(why);
      p.a = this.nameNode();
      lx.next();
    }
  }
}
