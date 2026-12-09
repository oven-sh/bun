"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned, sortPart, vecOf } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { StackCheck } from "../../../bun-core/util.ts";
import { Expr, ExprKindTag, type Template } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAsExpr, nodeFromExprExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokensBetween2 } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import {
  hasOctalOrNonOctalDecimalEscapeSequence as astUtilsHasOctalOrNonOctalDecimalEscapeSequence,
  isStartOfExpressionStatement,
  isStringLiteral,
  needsPrecedingSemicolon,
} from "../../utils/ast-utils.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require template literals instead of string concatenation. */
export class PreferTemplate implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-template", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Add]);
  }

  static new(given: Lasting<Json[]>): PreferTemplate {
    return new PreferTemplate();
  }

  start(given: File): Pinned<AncestorMemo<true>> | null {
    return AncestorMemo.default();
  }

  onBinary(e: Expr, cx: Pinned<Cx<PreferTemplate, Pinned<AncestorMemo<true>>>>): void {
    let concatenation = asConcatenation(e) === null;
    if (!concatenation) {
      const parent = e.parent();
      concatenation = parent.kind === NodeKind.Expr && asConcatenation(parent.value) !== null;
    }
    if (concatenation || !hasStringLiteral(e) || !hasNonStringLiteral(e) || startsWithCheckedConcatenation(e)) return;
    // oxlint doesn't report a concatenation nested anywhere in another one: `a + f("b" + c)`
    const isConcatenation = (given: Node, it: Node): true | null => {
      const expr = nodeAsExpr(it);
      const operands = expr !== null ? asConcatenation(expr) : null;
      return operands !== null || null;
    };
    if (cx.base.file.language.isOxlint && cx.state.find(nodeFromExprExpr(e), isConcatenation) !== null) return;
    const gone = pinned(
      cx.report(e, UNEXPECTED_STRING_CONCATENATION).fix((fixer): Pinned<Fix> | null => {
        if (hasOctalOrNonOctalDecimalEscapeSequence(e)) return null;
        const needsSemicolon = !fixer.language.isOxlint && isStartOfExpressionStatement(e) && needsPrecedingSemicolon(e);
        const writer = pinned(TemplateWriter.new(fixer, e));
        if (needsSemicolon) writer.text.push(ch(";"));
        if (writer.write(e, NOTHING, NOTHING, false) === null) return null;
        return fixerReplace<Expr, Pinned<Buf>>(fixer, e, writer.text);
      }),
    );
    gone.drop();
  }
}

const UNEXPECTED_STRING_CONCATENATION: Message = Message.new("unexpectedStringConcatenation", "Unexpected string concatenation.");

class Operands implements Value {
  constructor(
    readonly left: Expr,
    readonly right: Expr,
  ) {}
}

/** ESLint's `isConcatenation`: returns the operands of a `+`. */
function asConcatenation(e: Expr): Operands | null {
  const binaryOp = e.binaryOp();
  const left = e.left();
  const right = e.right();
  if (binaryOp !== null && binaryOp === BinOp.Add && left !== null && right !== null) return new Operands(left, right);
  return null;
}

/** True if `test` is true for one of the operands that `e` concatenates. */
function anyOperand(e: Expr, test: (a: Expr) => boolean): boolean {
  // The left operands still to visit. The walk goes down the right operands first.
  const pending = pinned(new Vec<Expr>(96));
  let at = e;
  for (;;) {
    const concatenation = asConcatenation(at);
    if (concatenation !== null) {
      const { left, right } = concatenation;
      pending.push(left);
      at = right;
    } else {
      if (test(at)) return true;
      const next = pending.length > 0 ? pending.pop() : null;
      if (next !== null) at = next;
      else return false;
    }
  }
}

function hasStringLiteral(e: Expr): boolean {
  "use inline";
  return anyOperand(e, isStringLiteral);
}

function hasNonStringLiteral(e: Expr): boolean {
  "use inline";
  return anyOperand(e, it => !isStringLiteral(it));
}

function hasOctalOrNonOctalDecimalEscapeSequence(e: Expr): boolean {
  return anyOperand(e, it => it.asString() !== null && astUtilsHasOctalOrNonOctalDecimalEscapeSequence(it.text()));
}

/** Returns the operands of ESLint's `BinaryExpression`. */
function asBinaryExpression(e: Expr): Operands | null {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Binary) {
    const { op, left, right } = kind;
    if (!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma)) return new Operands(left, right);
  }
  return null;
}

/**
 * True if `e` starts with `${` once it's a template. For a template, upstream checks whether the range of its first
 * `TemplateElement` is empty, which it never is, because it includes the delimiters.
 */
function startsWithTemplateCurly(e: Expr): boolean {
  "use inline";
  for (;;) {
    const binaryExpression = asBinaryExpression(e);
    if (binaryExpression === null) break;
    e = binaryExpression.left;
  }
  return hasCurlyAt(e, given => 0);
}

function endsWithTemplateCurly(e: Expr): boolean {
  const binaryExpression = asBinaryExpression(e);
  if (binaryExpression !== null) return startsWithTemplateCurly(binaryExpression.right);
  return hasCurlyAt(e, template => template.getExprs().getLen(Expr));
}

/**
 * For an `e` that isn't a `BinaryExpression`. In oxlint a `TemplateElement`'s range only covers its text. `quasi`
 * returns the index of the element to check.
 */
function hasCurlyAt(e: Expr, quasi: (a: Template) => usize): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    if (e.file.language.isOxlint) return !template.getExprs().isEmpty(Expr) && template.raw(quasi(template)).length === 0;
  }
  return !isStringLiteral(e);
}

/**
 * ESLint remembers the concatenations it has checked by their start offset, and visits the literals in source order.
 * So in `'a' + b - c + 'd'` the inner one hides the outer one.
 */
function startsWithCheckedConcatenation(top: Expr): boolean {
  const start = top.span().start;
  let at = top;
  for (;;) {
    const kind = at.kind();
    let first: Expr;
    switch (kind.kind) {
      case ExprKindTag.Binary:
        first = kind.left;
        break;
      case ExprKindTag.Cond:
        first = kind.test;
        break;
      case ExprKindTag.As:
        first = kind.expr;
        break;
      case ExprKindTag.Satisfies:
        first = kind.expr;
        break;
      case ExprKindTag.AsConst:
        first = kind.value;
        break;
      case ExprKindTag.NonNull:
        first = kind.value;
        break;
      default:
        return false;
    }
    if (first.span().start !== start) return false;
    if (asConcatenation(at) === null && asConcatenation(first) !== null && hasStringLiteral(first)) return true;
    at = first;
  }
}

/** Returns the text between `a` and `b` that isn't in a token: whitespace and comments. */
function getTextBetween(file: File, a: Span, b: Span): Cow<Bytes, Pinned<Buf>> {
  // Fast path: there's nearly always nothing but spaces, line breaks and parentheses.
  const between = slice(file, a.between(b));
  if (between.every(x => x === 32 || x === 9 || x === 10 || x === 13 || x === 40 || x === 41)) {
    if (between.some(x => x === 40 || x === 41)) {
      const all = pinned(new Buf());
      for (const item of between) {
        if (!!(item === 40 || item === 41)) continue;
        all.push(item);
      }
      return { kind: CowKind.Owned, value: all };
    }
    return { kind: CowKind.Borrowed, value: between };
  }
  const tokens = pinned(tokensBetween2(file, a, b));
  const first = tokens.next();
  if (first === null) return { kind: CowKind.Borrowed, value: slice(file, a.between(b)) };
  const text = pinned(Buf.of(slice(file, Span.after(a, first.raw.start))));
  let at: u32 = first.raw.end;
  const iterator = pinned(tokens.copy());
  for (let token: TokensToken | null = iterator.next(); token !== null; token = iterator.next()) {
    text.add(slice(file, Span.new(at, token.raw.start)));
    at = token.raw.end;
  }
  text.add(slice(file, Span.before(at, b)));
  return { kind: CowKind.Owned, value: text };
}

/** Converts the string literal `raw` to a template. */
function stringLiteralToTemplate(raw: Bytes): Buf {
  if (raw.length < 2) return Buf.of(raw);
  const quote = raw[0];
  const content = cut(raw, 1, raw.length - 1);
  // A `${` or a backtick needs a backslash, unless it's already escaped.
  const escaped = pinned(new Buf(content.length + 2));
  let backslashes: i32 = 0;
  for (let i = 0; i < content.length; i++) {
    const byte = content[i];
    const opens = byte === ch("`") || (byte === ch("$") && holdsFor(i + 1, at => at < content.length && content[at] === ch("{")));
    if (opens && 0 + (backslashes % 2) === 0) escaped.push(ch("\\"));
    backslashes = byte === ch("\\") ? (backslashes + 1) | 0 : 0;
    escaped.push(byte);
  }
  // The quotes no longer need a backslash.
  const template = pinned(new Buf(escaped.length + 2));
  template.push(ch("`"));
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= escaped.length) break;
    const byte = escaped.room[at2];
    if (byte === ch("\\") && holdsFor(at + 1, at2 => at2 < escaped.length && escaped.room[at2] === quote)) {
      at++;
    } else {
      template.push(byte);
      at++;
    }
  }
  template.push(ch("`"));
  return template.moved();
}

/** How a concatenation's operands are joined into one text. */
const enum PreferTemplateJoin {
  /** `foo${bar}` /* comment * / + 'baz' --> `foo${bar /* comment * /  }${baz}` */
  AfterLeft,
  /** 'foo' /* comment * / + `${bar}baz` --> `foo${ /* comment * /  bar}baz` */
  BeforeRight,
  /** There's nowhere to put the text between them. */
  Sum,
}

/** A concatenation that has a string literal. */
class Concatenation implements Value {
  constructor(
    readonly right: Expr,
    readonly join: PreferTemplateJoin,
    readonly textBeforePlus: Cow<Bytes, Pinned<Buf>>,
    readonly textAfterPlus: Cow<Bytes, Pinned<Buf>>,
  ) {}

  textAroundPlus(): Buf {
    return concat(cowDeref_U8s(this.textBeforePlus), cowDeref_U8s(this.textAfterPlus));
  }

  /** Returns the text to put in the braces at the end of the left operand. */
  textAfterLeft(): Buf {
    "use inline";
    if (this.join === PreferTemplateJoin.AfterLeft) return this.textAroundPlus();
    return new Buf();
  }
}

/** ESLint's `getTemplateLiteral`, in time linear in the text. */
class TemplateWriter implements Value {
  constructor(
    readonly file: File,
    /** The start offsets of the string literals that the reported expression concatenates, in ascending order. */
    readonly stringLiterals: Inline<Pinned<Vec<u32>>>,
    readonly stack: StackCheck,
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  static new(file: File, top: Expr): TemplateWriter {
    const stringLiterals = pinned(new Vec<u32>());
    const pending = pinned(vecOf([top]));
    while (pending.length > 0) {
      const e = pending.pop();
      const concatenation = asConcatenation(e);
      if (concatenation !== null) {
        pending.pushAll(concatenation.left, concatenation.right);
      } else if (isStringLiteral(e)) {
        stringLiterals.push(e.span().start);
      }
    }
    sortPart(stringLiterals.room, 0, stringLiterals.length, (x, y) => orderOf(x, y));
    return new TemplateWriter(file, stringLiterals.moved(), init(), /* text */ new Buf());
  }

  /** `has_string_literal(e)` for a part of the reported expression. */
  hasStringLiteral(this: Pinned<TemplateWriter>, e: Expr): boolean {
    const span = e.span();
    const first = partitionPoint(this.stringLiterals.room, 0, this.stringLiterals.length, given => given < span.start);
    return first < this.stringLiterals.length && this.stringLiterals.room[first] < span.end;
  }

  asConcatenation(this: Pinned<TemplateWriter>, e: Expr): [Expr, Concatenation] | null {
    const operands = asConcatenation(e);
    if (operands === null) return null;
    const { left, right } = operands;
    if (!this.hasStringLiteral(e)) return null;
    const plus = e.operatorSpan();
    if (plus === null) return null;
    const join = endsWithTemplateCurly(left)
      ? PreferTemplateJoin.AfterLeft
      : startsWithTemplateCurly(right)
        ? PreferTemplateJoin.BeforeRight
        : PreferTemplateJoin.Sum;
    // For oxlint an operand includes its parentheses.
    let before: Span;
    let after: Span;
    if (this.file.language.isOxlint) {
      before = left.outerSpan();
      after = right.outerSpan();
    } else {
      before = left.span();
      after = right.span();
    }
    const concatenation = new Concatenation(right, join, getTextBetween(this.file, before, plus), getTextBetween(this.file, plus, after));
    return [left, concatenation];
  }

  /**
   * Appends `e` as a template, or as a sum of templates. `text_before` and `text_after` go into the braces with it.
   * If `continues` is true, this continues an open template, so the first backtick is dropped. Returns `None` if the
   * parentheses nest too deep.
   */
  write(this: Pinned<TemplateWriter>, e: Expr, textBefore: Bytes, textAfter: Bytes, continues: boolean): true | null {
    if (!isSafeToRecurse(this.stack)) return null;
    // Walk down from `e` along the left operands.
    const concatenations = pinned(new Vec<Concatenation>());
    let first = e;
    for (;;) {
      const concatenation2 = this.asConcatenation(first);
      if (concatenation2 === null) break;
      const [left, concatenation] = concatenation2;
      concatenations.push(concatenation);
      first = left;
    }
    const start = this.text.length;
    const kind = first.kind();
    if (kind.kind === ExprKindTag.String) {
      const buffer = pinned(stringLiteralToTemplate(first.text()));
      this.text.add(buffer.bytes());
    } else if (kind.kind === ExprKindTag.Template) {
      this.text.add(first.text());
    } else {
      const textAfterLeft: Pinned<Buf> | null =
        concatenations.length > 0 ? concatenations.room[concatenations.length - 1].textAfterLeft() : null;
      this.text.addShort(0x7b2460n, 3);
      this.text.add(textBefore);
      this.text.add(first.text());
      this.text.add(textAfterLeft !== null ? textAfterLeft.bytes() : textAfter);
      this.text.addShort(0x607dn, 2);
    }
    if (continues && start < this.text.length && this.text.room[start] === ch("`")) this.text.remove(start);
    while (concatenations.length > 0) {
      const concatenation = concatenations.pop();
      const textAfterLeft: Pinned<Buf> | null =
        concatenations.length > 0 ? concatenations.room[concatenations.length - 1].textAfterLeft() : null;
      const textAfter2: Bytes = textAfterLeft !== null ? textAfterLeft.bytes() : textAfter;
      const right = concatenation.right;
      switch (concatenation.join) {
        case PreferTemplateJoin.AfterLeft:
          this.text.length > 0 && this.text.room[this.text.length - 1] === ch("`") ? (() => this.text.pop())() : null;
          if (this.write(right, NOTHING, textAfter2, true) === null) return null;
          break;
        case PreferTemplateJoin.BeforeRight:
          this.text.length > 0 && this.text.room[this.text.length - 1] === ch("`") ? (() => this.text.pop())() : null;
          if (this.write(right, concatenation.textAroundPlus().bytes(), textAfter2, true) === null) return null;
          break;
        default:
          this.text.add(cowDeref_U8s(concatenation.textBeforePlus));
          this.text.push(ch("+"));
          this.text.add(cowDeref_U8s(concatenation.textAfterPlus));
          // Like upstream, this puts the text that should follow the sum before its right operand.
          if (this.write(right, textAfter2, NOTHING, false) === null) return null;
          break;
      }
    }
    return true;
  }
}
