"use on demand";
"use among threads";
import { Buf, concat, stripSuffixBytes, trimAscii } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsJsLineBreak } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { endOfTokenBefore, slice } from "../../ast/index.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import { CompilerOption, isStrictCompilerOptionEnabled } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstraintInfo } from "../../types/utils/get-constraint-info.ts";
import { isPossiblyTruthy } from "../../types/utils/truthiness-utils.ts";
import { isConditionalTest, reportAtLineZero } from "../../utils/ts-utils/nodes.ts";
import { isMissingSemicolonBefore, isStrongPrecedenceNode, isWeakPrecedenceParent } from "../../utils/ts-utils/wrapping-fixer.ts";
import {
  TYPE_FLAGS_BOOLEAN,
  TYPE_FLAGS_BOOLEAN_LITERAL,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_VOID,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary equality comparisons against boolean literals. */
export class NoUnnecessaryBooleanLiteralCompare implements Value {
  constructor(
    readonly allowComparingNullableBooleansToFalse: boolean,
    readonly allowComparingNullableBooleansToTrue: boolean,
    readonly allowRuleToRunWithoutStrictNullChecks: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-boolean-literal-compare", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().finish().withExprs([ExprTag.Binary]);
  }

  check(node: Expr, cx: Pinned<Cx<NoUnnecessaryBooleanLiteralCompare>>): void {
    const comparison = getBooleanComparison(node);
    if (comparison === null) return;
    if (comparison.expressionIsNullableBoolean && comparison.booleanLiteral && this.allowComparingNullableBooleansToTrue) return;
    if (comparison.expressionIsNullableBoolean && !comparison.booleanLiteral && this.allowComparingNullableBooleansToFalse) return;
    const message =
      comparison.expressionIsNullableBoolean && comparison.booleanLiteral && comparison.negated
        ? COMPARING_NULLABLE_TO_TRUE_NEGATED
        : comparison.expressionIsNullableBoolean && comparison.booleanLiteral
          ? COMPARING_NULLABLE_TO_TRUE_DIRECT
          : comparison.expressionIsNullableBoolean && !comparison.booleanLiteral
            ? COMPARING_NULLABLE_TO_FALSE
            : !comparison.expressionIsNullableBoolean && comparison.negated
              ? NEGATED
              : DIRECT;
    const isOxlint = cx.base.file.language.isOxlint;
    const gone = pinned(
      cx.report(node, message).fix((fixer): Pinned<Fix> | null => {
        if (isOxlint) return fixAsTsgolint(fixer, node, comparison);
        return fix(fixer, node, comparison);
      }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): NoUnnecessaryBooleanLiteralCompare {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoUnnecessaryBooleanLiteralCompare(
      objectBoolOr(options2, "allowComparingNullableBooleansToFalse", true),
      objectBoolOr(options2, "allowComparingNullableBooleansToTrue", true),
      objectBoolOr(options2, "allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing", false),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    const compilerOptions = typesCompilerOptions(file);
    if (!isStrictCompilerOptionEnabled(compilerOptions, CompilerOption.StrictNullChecks) && !this.allowRuleToRunWithoutStrictNullChecks)
      on = on.finish();
    return on.withExprs([ExprTag.Binary]);
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnnecessaryBooleanLiteralCompare>>): void {
    this.check(node, cx);
  }

  finish(cx: Pinned<Cx<NoUnnecessaryBooleanLiteralCompare>>): void {
    reportAtLineZero(cx, NO_STRICT_NULL_CHECK);
  }

  start(given: File): true | null {
    return true;
  }
}

const COMPARING_NULLABLE_TO_FALSE: Message = Message.new(
  "comparingNullableToFalse",
  "This expression unnecessarily compares a nullable boolean value to false instead of using the ?? operator to provide a default.",
);

const COMPARING_NULLABLE_TO_TRUE_DIRECT: Message = Message.new(
  "comparingNullableToTrueDirect",
  "This expression unnecessarily compares a nullable boolean value to true instead of using it directly.",
);

const COMPARING_NULLABLE_TO_TRUE_NEGATED: Message = Message.new(
  "comparingNullableToTrueNegated",
  "This expression unnecessarily compares a nullable boolean value to true instead of negating it.",
);

const DIRECT: Message = Message.new(
  "direct",
  "This expression unnecessarily compares a boolean value to a boolean instead of using it directly.",
);

const NEGATED: Message = Message.new(
  "negated",
  "This expression unnecessarily compares a boolean value to a boolean instead of negating it.",
);

const NO_STRICT_NULL_CHECK: Message = Message.new(
  "noStrictNullCheck",
  "This rule requires the `strictNullChecks` compiler option to be turned on to function correctly.",
);

class BooleanComparison implements Value {
  constructor(
    readonly expression: Expr,
    readonly booleanLiteral: boolean,
    readonly negated: boolean,
    readonly expressionIsNullableBoolean: boolean,
  ) {}
}

function isBooleanType(expressionType: Type): boolean {
  return expressionType.hasFlags(TYPE_FLAGS_BOOLEAN | TYPE_FLAGS_BOOLEAN_LITERAL);
}

/**
 * A union that has `null` or `undefined`, has `true`, `false` or `boolean`, and has nothing else. tsgolint skips the
 * last condition, so `boolean | string | undefined` is a nullable boolean there.
 */
function isNullableBoolean(expressionType: Type, isOxlint: boolean): boolean {
  if (!expressionType.isUnion()) return false;
  let hasNonNullishType: boolean = false;
  let hasNullableType: boolean = false;
  const iterator = pinned(expressionType.types().intoIter());
  for (let ty = iterator.next(); ty !== null; ty = iterator.next()) {
    if (ty.hasFlags(TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_NULL)) hasNullableType = true;
    else if (isBooleanType(ty)) hasNonNullishType = true;
    else if (!isOxlint) return false;
  }
  return hasNonNullishType && hasNullableType;
}

function booleanLiteral(against: Expr): boolean | null {
  const kind = against.withJsdocCast().kind();
  if (kind.kind === ExprKindTag.True) return true;
  if (kind.kind === ExprKindTag.False) return false;
  return null;
}

function getBooleanComparison(node: Expr): BooleanComparison | null {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Binary) return null;
  const { op, left, right } = kind;
  let negated: boolean;
  if (op === BinOp.NotEq || op === BinOp.NotEqEq) negated = true;
  else if (op === BinOp.EqEq || op === BinOp.EqEqEq) negated = false;
  else return null;
  const value = booleanLiteral(right);
  const value2 = booleanLiteral(left);
  let booleanLiteral2: boolean;
  let expression: Expr;
  if (value !== null) {
    booleanLiteral2 = value;
    expression = left;
  } else if (value === null && value2 !== null) {
    booleanLiteral2 = value2;
    expression = right;
  } else {
    return null;
  }
  const constraintType = getConstraintInfo(expression.ty()).constraintType;
  if (constraintType === null) return null;
  const booleanType = isBooleanType(constraintType);
  let expressionIsNullableBoolean: boolean;
  if (booleanType) expressionIsNullableBoolean = false;
  else if (!booleanType && isNullableBoolean(constraintType, expression.file.language.isOxlint)) expressionIsNullableBoolean = true;
  else return null;
  return new BooleanComparison(expression, booleanLiteral2, negated, expressionIsNullableBoolean);
}

function parenthesize(text: Pinned<Buf>): void {
  "use inline";
  text.insert(0, ch("("));
  text.push(ch(")"));
}

function fix(fixer: File, node: Expr, comparison: BooleanComparison): Fix {
  const parent = node.parent();
  let unaryNegation: Expr | null = null;
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) unaryNegation = parent2;
  }
  const mutatedNode = unaryNegation ?? node;
  // True if the truth table of everything being replaced is negated, ignoring the nullish cases.
  const isOverallNegated = ((unaryNegation !== null) !== comparison.negated) !== !comparison.booleanLiteral;
  const replacementText = pinned(Buf.of(comparison.expression.text()));
  let mayNeedParentheses = !isStrongPrecedenceNode(comparison.expression);
  const fixWouldReturnExpressionDirectly = !isOverallNegated && comparison.expressionIsNullableBoolean;
  if (fixWouldReturnExpressionDirectly && !isConditionalTest(mutatedNode)) {
    if (mayNeedParentheses) parenthesize(replacementText);
    replacementText.addText(" ?? false");
    mayNeedParentheses = true;
  } else {
    // In `maybeNullish === false`, nullish values have the same truth table as `true`.
    if (comparison.expressionIsNullableBoolean && !comparison.booleanLiteral) {
      if (mayNeedParentheses) parenthesize(replacementText);
      replacementText.addShort(0x65757274203f3f20n, 8);
      mayNeedParentheses = true;
    }
    if (isOverallNegated) {
      if (mayNeedParentheses) parenthesize(replacementText);
      replacementText.insert(0, ch("!"));
      mayNeedParentheses = false;
    }
  }
  if (mayNeedParentheses && isWeakPrecedenceParent(mutatedNode)) parenthesize(replacementText);
  return fixerReplace<Expr, Pinned<Buf>>(fixer, mutatedNode, replacementText);
}

/** tsgolint's `isConditionalTest`: it only looks through `&&` and `||`, and everything under a `!` counts as a test. */
function isConditionalTestAsTsgolint(node: Expr): boolean {
  let node2 = node;
  for (;;) {
    const parent = node2.parent();
    let expr: Expr;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Or) {
            expr = parent2;
            break;
          }
          return false;
        case ExprKindTag.Cond:
          return kind.test.eq2(node2);
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not) return true;
          return false;
        default:
          return false;
      }
    } else {
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtKindTag.DoWhile || kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.While) {
          return kind.test.eq2(node2);
        }
        if (kind.kind === StmtKindTag.For) {
          const test = kind.test;
          return test !== null && test.eq2(node2);
        }
        return false;
      }
      return false;
    }
    node2 = expr;
  }
}

/** True if `node` is the first thing after a `return`, `throw` or `yield`, where a line break would end the statement. */
function isInRestrictedProduction(node: Expr): boolean {
  let node2 = node;
  for (;;) {
    if (node2.isParenthesized()) return false;
    const parent = node2.parent();
    let expr: Expr;
    switch (parent.kind) {
      case NodeKind.Stmt: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtKindTag.Return || kind.kind === StmtKindTag.Throw) return true;
        return false;
      }
      case NodeKind.Expr: {
        const parent2 = parent.value;
        if (parent2.kind().kind === ExprKindTag.Yield) return true;
        const parent3 = parent.value;
        if (parent3.span().start === node2.span().start) {
          expr = parent3;
          break;
        }
        return false;
      }
      default:
        return false;
    }
    node2 = expr;
  }
}

/** True if a statement begins with `node`, with no parenthesis before it. */
function isAtStatementStart(node: Expr): boolean {
  let parent = node.parent();
  for (;;) {
    if (parent.kind === NodeKind.Stmt) {
      const statement = parent.value;
      return statement.span().start === node.span().start;
    }
    if (parent.kind !== NodeKind.Expr) return false;
    parent = parent.value.parent();
  }
}

/**
 * tsgolint 7.0's fix. Its replacement text starts at the end of the token before the expression, so `a = b === true`
 * becomes `a =  b`. Returns `null` where tsgolint's text would behave differently from the comparison.
 */
function fixAsTsgolint(fixer: File, node: Expr, comparison: BooleanComparison): Pinned<Fix> | null {
  const parent = node.parent();
  let unaryNegation: Expr | null = null;
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) unaryNegation = parent2;
  }
  const mutatedNode = unaryNegation ?? node;
  const { expression, expressionIsNullableBoolean: isNullable } = comparison;
  if (isNullable) {
    // tsgolint also rewrites `boolean | string | undefined`, where `x === true` isn't `!!x`. A `void` member is
    // `undefined`, and an always-falsy member such as `0` is never `true`.
    const constraintType = getConstraintInfo(expression.ty()).constraintType;
    if (constraintType === null) return null;
    const iterator = pinned(constraintType.types().intoIter());
    for (let member = iterator.next(); member !== null; member = iterator.next()) {
      const isBooleanOrNullish = isBooleanType(member) || member.hasFlags(TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_NULL | TYPE_FLAGS_VOID);
      if (!isBooleanOrNullish && (!comparison.booleanLiteral || isPossiblyTruthy(member))) return null;
    }
  }
  const whole = expression.outerSpan();
  let text = slice(fixer, Span.new(endOfTokenBefore(fixer, whole.start), whole.end));
  // For tsgolint every member access and call is strong, even an optional chain.
  const isStrong =
    expression.isParenthesized() ||
    isStrongPrecedenceNode(expression) ||
    holdsFor(expression.tag(), tag => tag === ExprTag.Call || tag === ExprTag.Dot || tag === ExprTag.Index);
  const addsNegation = (comparison.negated !== comparison.booleanLiteral) === (unaryNegation !== null);
  const before = pinned(new Buf());
  const after = pinned(new Buf());
  if (isNullable && comparison.booleanLiteral && !addsNegation && !isConditionalTestAsTsgolint(mutatedNode)) {
    let open: Bytes;
    let close: Bytes;
    if (isStrong) {
      open = letters("(!!");
      close = letters(")");
    } else {
      open = letters("(!!(");
      close = letters("))");
    }
    before.add(open);
    after.add(close);
    text = trimAscii(text);
  } else {
    if (addsNegation) {
      before.push(ch("!"));
      if (!isStrong) {
        before.push(ch("("));
        after.push(ch(")"));
      }
    }
    if (isNullable && !comparison.booleanLiteral) {
      before.push(ch("("));
      after.addText(" ?? true)");
    }
    // tsgolint adds no parentheses here, so `return true ===\n x` would return nothing and `!!(a < b !== true)`
    // would become `!a < b`.
    const holds =
      mutatedNode.span().start !== whole.start &&
      isSomeAnd(stripSuffixBytes(text, slice(fixer, whole)), stripSuffixBytes2 => containsJsLineBreak(stripSuffixBytes2));
    const breaksLine = holds && isInRestrictedProduction(mutatedNode);
    let isOperand: boolean = unaryNegation !== null && !isStrong && !mutatedNode.isParenthesized() && isWeakPrecedenceParent(mutatedNode);
    if (isOperand) {
      const parent = mutatedNode.parent();
      let holds: boolean = false;
      if (parent.kind === NodeKind.Expr) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (
          (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) ||
          kind.kind === ExprKindTag.Cond
        ) {
          holds = true;
        }
      }
      isOperand = !holds;
    }
    if (before.length === 0 && (breaksLine || isOperand)) {
      before.push(ch("("));
      after.push(ch(")"));
    }
  }
  // tsgolint adds no `;` here, so `a()\n(!!x)` would be a call.
  if (before.length > 0 && before.room[0] === ch("(") && isAtStatementStart(mutatedNode) && isMissingSemicolonBefore(mutatedNode))
    before.insert(0, ch(";"));
  return fixerReplace<Expr, Pinned<Buf>>(fixer, mutatedNode, concat(before.bytes(), text, after.bytes()));
}
