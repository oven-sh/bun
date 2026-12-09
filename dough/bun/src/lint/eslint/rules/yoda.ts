"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut } from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf, unreachable } from "../../../../rust/core.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { wtf8FirstCodepoint } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Expr, ExprKindTag, binOpText } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject, optionsStr } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { firstToken_SpanSpan, lastToken_SpanSpan, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import {
  canTokensBeAdjacent,
  getStaticStringValue,
  isNumericLiteral,
  isParenthesised,
  isSameReference,
  isStaticTemplateLiteral,
} from "../../utils/ast-utils.ts";
import { lastCodePoint } from "../../utils/text.ts";
import { type Cow, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow "Yoda" conditions. */
export class Yoda implements Value {
  constructor(
    readonly isAlways: boolean,
    readonly exceptRange: boolean,
    readonly onlyEquality: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("yoda", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.EqEq, BinOp.EqEqEq, BinOp.NotEq, BinOp.NotEqEq, BinOp.Lt, BinOp.Gt, BinOp.Le, BinOp.Ge]);
  }

  static new(options: Lasting<Json[]>): Yoda {
    "use inline";
    const object = optionsObject(options, 1);
    return new Yoda(
      optionsStr(options, 0) === "always",
      objectBoolOr(object, "exceptRange", false),
      objectBoolOr(object, "onlyEquality", false),
    );
  }

  onBinary(e: Expr, cx: Pinned<Cx<Yoda>>): void {
    const op = e.binaryOp();
    const left = e.left();
    const right = e.right();
    if (!(op !== null && left !== null && right !== null)) return;
    const flipped = yodaFlipped(op);
    if (flipped === null) return;
    if (this.onlyEquality && !(op === BinOp.EqEq || op === BinOp.EqEqEq)) return;
    let expectedLiteral: Expr;
    let expectedNonLiteral: Expr;
    if (this.isAlways) {
      expectedLiteral = left;
      expectedNonLiteral = right;
    } else {
      expectedLiteral = right;
      expectedNonLiteral = left;
    }
    // oxlint looks through type-only wrappers: `"a" as T`.
    const isOxlint = cx.base.file.language.isOxlint;
    if (
      !isLiteralLike(isOxlint ? getInnerExpression(expectedNonLiteral) : expectedNonLiteral) ||
      isLiteralLike(isOxlint ? getInnerExpression(expectedLiteral) : expectedLiteral) ||
      (this.exceptRange && isRangeTest(e.parent()))
    )
      return;
    const gone = pinned(
      cx
        .report(e, EXPECTED)
        .data("operator", binOpText(op))
        .data("expectedSide", this.isAlways ? "left" : "right")
        .fix((fixer): Pinned<Fix> | null => {
          const text = flippedText(fixer, e, left, right, flipped);
          if (text === null) return null;
          return fixerReplace<Expr, Pinned<Buf>>(fixer, e, text);
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const EXPECTED: Message = Message.new("expected", "Expected literal to be on the {{expectedSide}} side of {{operator}}.");

/** Returns the operator to use when the operands are swapped, or `null` if `op` isn't a comparison. */
function yodaFlipped(op: BinOp): BinOp | null {
  switch (op) {
    case BinOp.EqEq:
    case BinOp.EqEqEq:
    case BinOp.NotEq:
    case BinOp.NotEqEq:
      return op;
    case BinOp.Lt:
      return BinOp.Gt;
    case BinOp.Gt:
      return BinOp.Lt;
    case BinOp.Le:
      return BinOp.Ge;
    case BinOp.Ge:
      return BinOp.Le;
    default:
      return null;
  }
}

/** Returns the operand, if `e` is a negative number that's treated as a literal. */
function asNegativeNumericLiteral(e: Expr): Expr | null {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) {
    const operand = kind.operand;
    if (isNumericLiteral(operand)) return operand;
  }
  return null;
}

/** True for a `Literal`, or if ESLint's `looksLikeLiteral` is true. */
function isLiteralLike(e: Expr): boolean {
  switch (e.tag()) {
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Number:
    case ExprTag.String:
    case ExprTag.BigInt:
    case ExprTag.Regex:
      return true;
    case ExprTag.Unary:
      return asNegativeNumericLiteral(e) !== null;
    case ExprTag.Template:
      return isStaticTemplateLiteral(e);
    default:
      return false;
  }
}

/** A literal's value, with only the distinctions that matter to `<=`. */
const enum ValueKind {
  Number,
  String,
  /** In decimal notation. */
  BigInt,
}
type YodaValue =
  | { readonly kind: ValueKind.Number; readonly value: number }
  | { readonly kind: ValueKind.String; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: ValueKind.BigInt; readonly isNegative: boolean; readonly digits: Bytes };

function valueToNumber(self: YodaValue): number {
  switch (self.kind) {
    case ValueKind.Number:
      return self.value;
    case ValueKind.String:
      return jsStringToNumber(cowDeref_U8s(self.value));
    case ValueKind.BigInt: {
      const isNegative = self.isNegative;
      const magnitude = jsStringToNumber(self.digits);
      if (isNegative) return -magnitude;
      return magnitude;
    }
  }
}

/** `self <= other` */
function valueIsAtMost(self: YodaValue, other: YodaValue): boolean {
  if (self.kind === ValueKind.String && other.kind === ValueKind.String) {
    const a = self.value;
    const b = other.value;
    return orderUtf16(cowDeref_U8s(a), cowDeref_U8s(b)) !== 1;
  }
  if (self.kind === ValueKind.BigInt && other.kind === ValueKind.BigInt) {
    const { isNegative: aIsNegative, digits: a } = self;
    const { isNegative: bIsNegative, digits: b } = other;
    const order = orderOf(a.length, b.length);
    const magnitudes = order !== 0 ? order : orderOfBytes(a, b);
    if (aIsNegative && !bIsNegative) return true;
    if (!aIsNegative && bIsNegative) return false;
    if (!aIsNegative && !bIsNegative) return magnitudes !== 1;
    return magnitudes !== -1;
  }
  return valueToNumber(self) <= valueToNumber(other);
}

/** Returns the value of ESLint's `getNormalizedLiteral`. */
function normalizedLiteral(e: Expr): YodaValue | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Number: {
      const n = kind.value;
      return { kind: ValueKind.Number, value: n };
    }
    case ExprKindTag.True:
      return { kind: ValueKind.Number, value: 1 };
    case ExprKindTag.False:
    case ExprKindTag.Null:
      return { kind: ValueKind.Number, value: 0 };
    case ExprKindTag.BigInt: {
      const digits = kind.value;
      return { kind: ValueKind.BigInt, isNegative: false, digits: digits.bytes() };
    }
    case ExprKindTag.String:
    case ExprKindTag.Regex:
    case ExprKindTag.Template: {
      const staticStringValue = getStaticStringValue(e);
      if (staticStringValue === null) return null;
      return { kind: ValueKind.String, value: staticStringValue };
    }
    case ExprKindTag.Unary: {
      const negativeNumericLiteral = asNegativeNumericLiteral(e);
      if (negativeNumericLiteral === null) return null;
      const kind = negativeNumericLiteral.kind();
      if (kind.kind === ExprKindTag.Number) {
        const n = kind.value;
        return { kind: ValueKind.Number, value: -n };
      }
      if (kind.kind === ExprKindTag.BigInt) {
        const digits = kind.value;
        return { kind: ValueKind.BigInt, isNegative: !digits.eqString("0"), digits: digits.bytes() };
      }
      return null;
    }
    default:
      return null;
  }
}

/** Returns the operands of a `<` or a `<=`. */
function asRangeComparison(e: Expr): [Expr, Expr] | null {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Lt || kind.op === BinOp.Le)) return [kind.left, kind.right];
  return null;
}

/**
 * ESLint's `isRangeTest`: a "between" test like `(0 <= x && x < 1)` or an "outside" test like
 * `(x < 0 || 1 <= x)`, in parentheses.
 */
function isRangeTest(node: Node): boolean {
  if (node.kind !== NodeKind.Expr) return false;
  const e = node.value;
  const binary = e.asBinary();
  if (binary === null) return false;
  const [op, left, right] = binary;
  const left2 = asRangeComparison(left);
  const right2 = asRangeComparison(right);
  if (!(left2 !== null && right2 !== null)) return false;
  let subjects: [Expr, Expr];
  let lower: Expr;
  let upper: Expr;
  if (op === BinOp.And) {
    subjects = [left2[1], right2[0]];
    lower = left2[0];
    upper = right2[1];
  } else if (op === BinOp.Or) {
    subjects = [left2[0], right2[1]];
    lower = left2[1];
    upper = right2[0];
  } else {
    return false;
  }
  if (!isSameReference(subjects[0], subjects[1], false)) return false;
  const lower2 = normalizedLiteral(lower);
  const upper2 = normalizedLiteral(upper);
  let isInOrder: boolean;
  if (lower2 === null && upper2 === null) {
    isInOrder = false;
  } else if ((lower2 === null && upper2 !== null) || (lower2 !== null && upper2 === null)) {
    isInOrder = true;
  } else {
    if (!(lower2 !== null && upper2 !== null)) unreachable();
    isInOrder = valueIsAtMost(lower2, upper2);
  }
  return isInOrder && isParenthesised(e);
}

/**
 * Returns whether oxlint adds a space before, and after, the flipped comparison at `whole`. It goes by the adjacent
 * characters.
 */
function oxlintNeedsSpaces(source: Bytes, whole: Span, left: Expr, right: Expr): [boolean, boolean] {
  const before = whole.start <= source.length ? cut(source, 0, whole.start) : NOTHING;
  const after = whole.end <= source.length ? cut(source, whole.end) : NOTHING;
  let holds = before.length !== 0;
  if (holds) {
    let isParenthesized = !right.isParenthesized();
    if (isParenthesized) {
      switch (right.tag()) {
        case ExprTag.True:
        case ExprTag.False:
        case ExprTag.Null:
        case ExprTag.Number:
        case ExprTag.BigInt:
        case ExprTag.Regex:
        case ExprTag.String:
        case ExprTag.Ident:
          isParenthesized = true;
          break;
        default:
          isParenthesized = false;
      }
    }
    holds = isParenthesized;
    if (!holds) {
      holds = !right.isParenthesized();
      if (holds) {
        const kind = right.kind();
        if (kind.kind === ExprKindTag.Unary) {
          const op = kind.op;
          if (op === UnOp.Typeof || op === UnOp.Void || op === UnOp.Delete) holds = true;
          else holds = false;
        } else if (kind.kind === ExprKindTag.Await || kind.kind === ExprKindTag.Yield || kind.kind === ExprKindTag.New) {
          holds = true;
        } else {
          holds = false;
        }
      }
    }
  }
  let x = holds;
  if (x) {
    const c = lastCodePoint(before);
    let holds: boolean;
    if (c !== null) {
      const all = " (){}/=;";
      holds = anyFrom(0, 8, i => all.charCodeAt(i) === c);
    } else {
      holds = false;
    }
    x = !holds;
  }
  let afterHolds = after.length !== 0;
  if (afterHolds) {
    let isParenthesized = !left.isParenthesized();
    if (isParenthesized) {
      switch (left.tag()) {
        case ExprTag.True:
        case ExprTag.False:
        case ExprTag.Null:
        case ExprTag.Number:
        case ExprTag.BigInt:
        case ExprTag.Regex:
        case ExprTag.String:
        case ExprTag.Ident:
          isParenthesized = true;
          break;
        default:
          isParenthesized = false;
      }
    }
    afterHolds = isParenthesized;
  }
  let holds2 = afterHolds;
  if (holds2) {
    const c = wtf8FirstCodepoint(after);
    let holds: boolean;
    if (c !== null) {
      const all = " (){}/=;";
      holds = anyFrom(0, 8, i => all.charCodeAt(i) === c);
    } else {
      holds = false;
    }
    holds2 = !holds;
  }
  return [x, holds2];
}

/** ESLint's `getFlippedString`: returns the text of the comparison `e` with its sides swapped and its operator flipped. */
function flippedText(file: File, e: Expr, left: Expr, right: Expr, flipped: BinOp): Pinned<Buf> | null {
  const whole = e.span();
  const operator = e.operatorSpan();
  if (operator === null) return null;
  const left2 = left.outerSpan();
  const right2 = right.outerSpan();
  let needsSpaceBefore: boolean;
  let needsSpaceAfter: boolean;
  if (file.language.isOxlint) {
    const needsSpaces = oxlintNeedsSpaces(file.hir.text, whole, left, right);
    needsSpaceBefore = needsSpaces[0];
    needsSpaceAfter = needsSpaces[1];
  } else {
    const before = tokenBefore(file, e);
    const holds =
      before !== null &&
      before.raw.end === whole.start &&
      isSomeAnd(firstToken_SpanSpan(file, right2), firstToken2 => !canTokensBeAdjacent(before, firstToken2));
    const after = tokenAfter(file, e);
    const holds2 =
      after !== null &&
      whole.end === after.raw.start &&
      isSomeAnd(lastToken_SpanSpan(file, left2), lastToken2 => !canTokensBeAdjacent(lastToken2, after));
    needsSpaceBefore = holds;
    needsSpaceAfter = holds2;
  }
  return concat(
    needsSpaceBefore ? letters(" ") : NOTHING,
    slice(file, Span.new(right2.start, whole.end)),
    slice(file, left2.between(operator)),
    bytesNear(binOpText(flipped)),
    slice(file, operator.between(right2)),
    slice(file, Span.new(whole.start, left2.end)),
    needsSpaceAfter ? letters(" ") : NOTHING,
  );
}
