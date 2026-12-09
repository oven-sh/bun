"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf, unreachable } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, int } from "dough";
import { KIND_OF_EXPR_TABLE } from "../../../common/tables.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import { isMemberExpression } from "../ast-utils.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { BinOp, ExprTag, PropKind, UnOp } from "../../../sema/hir.ts";
import { Kind } from "../../../sema/node.ts";

const BINARY_OPERATOR_TOKEN_KIND_TABLE: Inline<Lasting<Kind[]>, 26> = [
  39, 40, 41, 43, 44, 42, 47, 48, 49, 50, 51, 52, 29, 32, 31, 33, 34, 35, 36, 37, 102, 103, 55, 56, 60, 27,
];

const GET_BINARY_OPERATOR_PRECEDENCE_OF_KIND_TABLE: Lasting<OperatorPrecedence[]> = [
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 11, -1, 11, 11, 11,
  10, 10, 10, 10, -1, 13, 13, 14, 15, 14, 14, -1, -1, 12, 12, 12, 9, 7, 8, -1, -1, 6, 5, -1, -1, -1, 4, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 11, 11,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 11, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1,
];

const TS_SYNTAX_KIND_TABLE: Inline<Lasting<Kind[]>, 13> = [219, 219, 220, 175, 178, 179, 219, 219, 219, 219, 219, 219, 219];

export function operatorPrecedenceCmp(self: OperatorPrecedence, other: OperatorPrecedence): int {
  return orderOf(self, other);
}

/**
 * typescript-eslint's `OperatorPrecedence`, which is TypeScript's. It's ordered: a greater value
 * binds tighter.
 */
export const enum OperatorPrecedence {
  /** Lower than all the others. */
  Invalid = -1,
  Comma,
  Spread,
  Yield,
  Assignment,
  Conditional,
  LogicalOR,
  LogicalAND,
  BitwiseOR,
  BitwiseXOR,
  BitwiseAND,
  Equality,
  Relational,
  Shift,
  Additive,
  Multiplicative,
  Exponentiation,
  Unary,
  Update,
  LeftHandSide,
  Member,
  Primary,
}

/** Upstream's `Coalesce = Conditional`. */
export const OPERATOR_PRECEDENCE_COALESCE: OperatorPrecedence = OperatorPrecedence.Conditional;

/**
 * typescript-eslint's `getOperatorPrecedenceForNode`. Parentheses around `e` don't count.
 *
 * As upstream, `==` has an assignment's precedence, and `=` is `Invalid`, as are `satisfies`,
 * `f<T>` and `import()`. The name in `a.b`, which isn't an `Expr`, is `Primary`.
 */
export function getOperatorPrecedenceForNode(e: Expr): OperatorPrecedence {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Spread:
      return OperatorPrecedence.Spread;
    case ExprKindTag.Yield:
      return OperatorPrecedence.Yield;
    case ExprKindTag.Fn: {
      const func = kind.value;
      if (func.isArrow()) return OperatorPrecedence.Yield;
      return OperatorPrecedence.Primary;
    }
    case ExprKindTag.Cond:
      return OperatorPrecedence.Conditional;
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Comma) return OperatorPrecedence.Comma;
      if (kind.op === BinOp.EqEq) return OperatorPrecedence.Assignment;
      return getBinaryOperatorPrecedence(kind.op);
    case ExprKindTag.Assign:
      if (kind.op !== 255) return OperatorPrecedence.Assignment;
      if (kind.op === 255) return OperatorPrecedence.Invalid;
      unreachable();
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
      if (e.isAngleBracketAssertion()) return OperatorPrecedence.Unary;
      return OperatorPrecedence.Relational;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return OperatorPrecedence.Update;
      return OperatorPrecedence.Unary;
    case ExprKindTag.NonNull:
    case ExprKindTag.Await:
      return OperatorPrecedence.Unary;
    case ExprKindTag.Call:
      return OperatorPrecedence.LeftHandSide;
    case ExprKindTag.New: {
      const call = kind.value;
      if (call.args().isEmpty(Expr)) return OperatorPrecedence.LeftHandSide;
      return OperatorPrecedence.Member;
    }
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
      return OperatorPrecedence.Member;
    case ExprKindTag.This:
    case ExprKindTag.Super:
    case ExprKindTag.Ident:
    case ExprKindTag.PrivateIdentifier:
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.Array:
    case ExprKindTag.Object:
    case ExprKindTag.Class:
    case ExprKindTag.Template:
    case ExprKindTag.Jsx:
      return OperatorPrecedence.Primary;
    case ExprKindTag.Satisfies:
    case ExprKindTag.Instantiation:
    case ExprKindTag.ImportCall:
    case ExprKindTag.Missing:
      return OperatorPrecedence.Invalid;
  }
}

/**
 * `esTreeNodeToTSNodeMap.get(node).kind`, from the syntax alone, because `e.tsNode().kind()`
 * needs a program. It's never `ParenthesizedExpression`, because ESTree has no node for the
 * parentheses.
 */
export function tsSyntaxKind(e: Expr): Kind {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Missing:
      return Kind.OmittedExpression;
    case ExprKindTag.Ident:
      return Kind.Identifier;
    case ExprKindTag.PrivateIdentifier:
      return Kind.PrivateIdentifier;
    case ExprKindTag.This:
      return Kind.ThisKeyword;
    case ExprKindTag.Super:
      return Kind.SuperKeyword;
    case ExprKindTag.Null:
      return Kind.NullKeyword;
    case ExprKindTag.True:
      return Kind.TrueKeyword;
    case ExprKindTag.False:
      return Kind.FalseKeyword;
    case ExprKindTag.Number:
      return Kind.NumericLiteral;
    case ExprKindTag.String:
      if (e.isJsxText()) return Kind.JsxText;
      return Kind.StringLiteral;
    case ExprKindTag.BigInt:
      return Kind.BigIntLiteral;
    case ExprKindTag.Regex:
      return Kind.RegularExpressionLiteral;
    case ExprKindTag.Template: {
      const template = kind.value;
      if (template.getExprs().isEmpty(Expr)) return Kind.NoSubstitutionTemplateLiteral;
      return Kind.TemplateExpression;
    }
    case ExprKindTag.TaggedTemplate:
      return Kind.TaggedTemplateExpression;
    case ExprKindTag.Array:
      return Kind.ArrayLiteralExpression;
    case ExprKindTag.Object:
      return Kind.ObjectLiteralExpression;
    case ExprKindTag.Fn: {
      const func = kind.value;
      // The value of an object literal's method or accessor is the declaration itself.
      return TS_SYNTAX_KIND_TABLE[func.kind()];
    }
    case ExprKindTag.Class:
      return Kind.ClassExpression;
    case ExprKindTag.Dot:
      return Kind.PropertyAccessExpression;
    case ExprKindTag.Index:
      return Kind.ElementAccessExpression;
    case ExprKindTag.Call:
    case ExprKindTag.ImportCall:
      return Kind.CallExpression;
    case ExprKindTag.New:
      return Kind.NewExpression;
    case ExprKindTag.Unary:
      return KIND_OF_EXPR_TABLE[kind.op];
    case ExprKindTag.Binary:
    case ExprKindTag.Assign:
      return Kind.BinaryExpression;
    case ExprKindTag.Cond:
      return Kind.ConditionalExpression;
    case ExprKindTag.Spread:
      return Kind.SpreadElement;
    case ExprKindTag.Await:
      return Kind.AwaitExpression;
    case ExprKindTag.Yield:
      return Kind.YieldExpression;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
      if (e.isAngleBracketAssertion()) return Kind.TypeAssertionExpression;
      return Kind.AsExpression;
    case ExprKindTag.Satisfies:
      return Kind.SatisfiesExpression;
    case ExprKindTag.NonNull:
      return Kind.NonNullExpression;
    case ExprKindTag.Instantiation:
      return Kind.ExpressionWithTypeArguments;
    case ExprKindTag.Jsx: {
      const jsx = kind.value;
      if (jsx.isFragment()) return Kind.JsxFragment;
      if (jsx.isSelfClosing()) return Kind.JsxSelfClosingElement;
      return Kind.JsxElement;
    }
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
      return Kind.MetaProperty;
  }
}

/** The `ts.SyntaxKind` of a binary operator's token. */
function binaryOperatorTokenKind(op: BinOp): Kind {
  return BINARY_OPERATOR_TOKEN_KIND_TABLE[op];
}

/** The `ts.SyntaxKind` of an assignment operator's token. `null` is `=`. */
function assignmentOperatorTokenKind(op: BinOp | null): Kind {
  if (op === null) return Kind.EqualsToken;
  if (op !== null && op === BinOp.Add) return Kind.PlusEqualsToken;
  if (op !== null && op === BinOp.Sub) return Kind.MinusEqualsToken;
  if (op !== null && op === BinOp.Mul) return Kind.AsteriskEqualsToken;
  if (op !== null && op === BinOp.Div) return Kind.SlashEqualsToken;
  if (op !== null && op === BinOp.Rem) return Kind.PercentEqualsToken;
  if (op !== null && op === BinOp.Pow) return Kind.AsteriskAsteriskEqualsToken;
  if (op !== null && op === BinOp.Shl) return Kind.LessThanLessThanEqualsToken;
  if (op !== null && op === BinOp.Shr) return Kind.GreaterThanGreaterThanEqualsToken;
  if (op !== null && op === BinOp.UShr) return Kind.GreaterThanGreaterThanGreaterThanEqualsToken;
  if (op !== null && op === BinOp.BitAnd) return Kind.AmpersandEqualsToken;
  if (op !== null && op === BinOp.BitOr) return Kind.BarEqualsToken;
  if (op !== null && op === BinOp.BitXor) return Kind.CaretEqualsToken;
  if (op !== null && op === BinOp.And) return Kind.AmpersandAmpersandEqualsToken;
  if (op !== null && op === BinOp.Or) return Kind.BarBarEqualsToken;
  if (op !== null && op === BinOp.Nullish) return Kind.QuestionQuestionEqualsToken;
  return Kind.Unknown;
}

/** `ts.isBinaryExpression(tsNode) ? tsNode.operatorToken.kind : ts.SyntaxKind.Unknown` */
export function tsOperatorKind(e: Expr): Kind {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Binary) return binaryOperatorTokenKind(kind.op);
  if (kind.kind === ExprKindTag.Assign) {
    const op = kind.op !== 255 ? (kind.op as BinOp) : null;
    return assignmentOperatorTokenKind(op);
  }
  return Kind.Unknown;
}

/**
 * `tsNode.parent`, if it's an expression other than a `ParenthesizedExpression`. `null` where
 * TypeScript has another kind of node in between: a template substitution (`TemplateSpan`), an
 * expression in JSX braces (`JsxExpression`), a tag's name, the default of `{ a = 1 }` in an
 * assignment, the `a` in `typeof a.b` (`QualifiedName`).
 */
function tsParentExpression(e: Expr): Expr | null {
  const parent2 = e.parent();
  if (parent2.kind !== NodeKind.Expr) {
    if (parent2.kind === NodeKind.Prop) {
      const prop = parent2.value;
      if (prop.func() !== null && prop.value()?.eq2(e) === true) return nodeAsExpr(prop.parent());
    }
    return null;
  }
  let parent: Expr;
  // A method's value is the `MethodDeclaration`, which is directly in the object.
  parent = parent2.value;
  switch (parent.tag()) {
    case ExprTag.Template:
      return null;
    case ExprTag.Jsx:
      return e.tag() === ExprTag.Jsx && e.jsxContainerSpan() === null ? parent : null;
    case ExprTag.Dot:
      if (!isMemberExpression(parent)) return null;
      break;
    case ExprTag.Assign: {
      const parent2 = parent.parent();
      if (parent2.kind === NodeKind.Prop && parent2.value.kind() === PropKind.Shorthand) return null;
      break;
    }
  }
  return parent;
}

/**
 * `esTreeNodeToTSNodeMap.get(node).parent.kind`: `ParenthesizedExpression` if `e` is
 * parenthesized, `ArrowFunction` if it's the body of one, `Unknown` if the parent isn't an
 * expression.
 */
function tsParentSyntaxKind(e: Expr): Kind {
  if (e.isParenthesized()) return Kind.ParenthesizedExpression;
  const parent = e.parent();
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    if (func.isArrow()) return Kind.ArrowFunction;
  }
  const parentExpression = tsParentExpression(e);
  return parentExpression !== null ? tsSyntaxKind(parentExpression) : Kind.Unknown;
}

/**
 * typescript-eslint's `getOperatorPrecedence` of `tsNode.parent`, with the operator if the parent
 * is a `BinaryExpression` and with `hasArguments` if it's a `NewExpression`.
 */
export function getOperatorPrecedenceOfTsParent(e: Expr): OperatorPrecedence {
  const parentExpression = tsParentExpression(e);
  const parent = parentExpression !== null && !e.isParenthesized() ? parentExpression : null;
  const nodeKind = tsParentSyntaxKind(e);
  return getOperatorPrecedence(
    nodeKind,
    parent !== null ? tsOperatorKind(parent) : Kind.Unknown,
    parent !== null && isSomeAnd(parent.asNew(), call => !call.args().isEmpty(Expr)),
  );
}

/**
 * typescript-eslint's `getOperatorPrecedence`. To get a node's kinds without a program, see
 * `tsSyntaxKind`, `tsOperatorKind` and `tsParentSyntaxKind`.
 *
 * `operatorKind` only matters for a `BinaryExpression`, which is `Invalid` with `Unknown`.
 */
export function getOperatorPrecedence(nodeKind: Kind, operatorKind: Kind, hasArguments: boolean): OperatorPrecedence {
  switch (nodeKind) {
    case Kind.SpreadElement:
      return OperatorPrecedence.Spread;
    case Kind.YieldExpression:
      return OperatorPrecedence.Yield;
    case Kind.ConditionalExpression:
      return OperatorPrecedence.Conditional;
    case Kind.BinaryExpression:
      switch (operatorKind) {
        case Kind.AmpersandAmpersandEqualsToken:
        case Kind.AmpersandEqualsToken:
        case Kind.AsteriskAsteriskEqualsToken:
        case Kind.AsteriskEqualsToken:
        case Kind.BarBarEqualsToken:
        case Kind.BarEqualsToken:
        case Kind.CaretEqualsToken:
        case Kind.EqualsToken:
        case Kind.GreaterThanGreaterThanEqualsToken:
        case Kind.GreaterThanGreaterThanGreaterThanEqualsToken:
        case Kind.LessThanLessThanEqualsToken:
        case Kind.MinusEqualsToken:
        case Kind.PercentEqualsToken:
        case Kind.PlusEqualsToken:
        case Kind.QuestionQuestionEqualsToken:
        case Kind.SlashEqualsToken:
          return OperatorPrecedence.Assignment;
        case Kind.CommaToken:
          return OperatorPrecedence.Comma;
        default:
          return getBinaryOperatorPrecedenceOfKind(operatorKind);
      }
      break;
    case Kind.TypeAssertionExpression:
    case Kind.NonNullExpression:
    case Kind.PrefixUnaryExpression:
    case Kind.TypeOfExpression:
    case Kind.VoidExpression:
    case Kind.DeleteExpression:
    case Kind.AwaitExpression:
      return OperatorPrecedence.Unary;
    case Kind.PostfixUnaryExpression:
      return OperatorPrecedence.Update;
    case Kind.CallExpression:
      return OperatorPrecedence.LeftHandSide;
    case Kind.NewExpression:
      if (hasArguments) return OperatorPrecedence.Member;
      return OperatorPrecedence.LeftHandSide;
    case Kind.TaggedTemplateExpression:
    case Kind.PropertyAccessExpression:
    case Kind.ElementAccessExpression:
    case Kind.MetaProperty:
      return OperatorPrecedence.Member;
    case Kind.AsExpression:
    case Kind.SatisfiesExpression:
      return OperatorPrecedence.Relational;
    case Kind.ThisKeyword:
    case Kind.SuperKeyword:
    case Kind.Identifier:
    case Kind.PrivateIdentifier:
    case Kind.NullKeyword:
    case Kind.TrueKeyword:
    case Kind.FalseKeyword:
    case Kind.NumericLiteral:
    case Kind.BigIntLiteral:
    case Kind.StringLiteral:
    case Kind.ArrayLiteralExpression:
    case Kind.ObjectLiteralExpression:
    case Kind.FunctionExpression:
    case Kind.ArrowFunction:
    case Kind.ClassExpression:
    case Kind.RegularExpressionLiteral:
    case Kind.NoSubstitutionTemplateLiteral:
    case Kind.TemplateExpression:
    case Kind.ParenthesizedExpression:
    case Kind.OmittedExpression:
    case Kind.JsxElement:
    case Kind.JsxSelfClosingElement:
    case Kind.JsxFragment:
      return OperatorPrecedence.Primary;
    default:
      return OperatorPrecedence.Invalid;
  }
}

/**
 * typescript-eslint's `getBinaryOperatorPrecedence`, for an ESTree node's operator. The comma is
 * `Invalid`, as upstream.
 */
function getBinaryOperatorPrecedence(op: BinOp): OperatorPrecedence {
  return getBinaryOperatorPrecedenceOfKind(binaryOperatorTokenKind(op));
}

/** typescript-eslint's `getBinaryOperatorPrecedence`, for a `ts.SyntaxKind`. */
function getBinaryOperatorPrecedenceOfKind(kind: Kind): OperatorPrecedence {
  return GET_BINARY_OPERATOR_PRECEDENCE_OF_KIND_TABLE[kind];
}

/**
 * typescript-eslint's `getWrappedCode`: `text`, parenthesized unless `nodePrecedence` is greater
 * than `parentPrecedence`.
 */
export function getWrappedCode(
  text: Bytes,
  nodePrecedence: OperatorPrecedence,
  parentPrecedence: OperatorPrecedence,
): Cow<Bytes, Pinned<Buf>> {
  if (operatorPrecedenceCmp(nodePrecedence, parentPrecedence) > 0) return { kind: CowKind.Borrowed, value: text };
  return { kind: CowKind.Owned, value: parenthesize(text) };
}

/** `(text)` */
export function parenthesize(text: Bytes): Buf {
  "use inline";
  const out = pinned(new Buf(text.length + 2));
  out.push(ch("("));
  out.add(text);
  out.push(ch(")"));
  return out.moved();
}

/**
 * typescript-eslint's `isHigherPrecedenceThanAwait`. Upstream takes an ESTree node's `ts.Node`, so
 * parentheses around `e` don't count.
 */
export function isHigherPrecedenceThanAwait(e: Expr): boolean {
  "use inline";
  return operatorPrecedenceCmp(getOperatorPrecedence(tsSyntaxKind(e), tsOperatorKind(e), false), OperatorPrecedence.Unary) > 0;
}
