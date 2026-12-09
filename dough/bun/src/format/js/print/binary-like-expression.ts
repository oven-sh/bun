"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned, reversePart } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import {
  type Line,
  align,
  group,
  inGroup,
  inIndent,
  inIndentIfGroupBreaks,
  inSoftBlockIndent,
  softLineBreak,
  softLineBreakOrSpace,
  softLineIndentOrSpace,
  sourceText,
  space as irBuildersSpace,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesIsCallLikeCallee,
  astNodesParent,
  exprAsAstNodes,
  exprAstParent,
  expressionStatementIsArrowFunctionBody,
} from "../ast-nodes.ts";
import { type CommentList, commentLooksLikeTypeCast } from "../comments.ts";
import { exprFmt } from "../format.ts";
import { isMatchExpressionCase } from "./flow.ts";
import {
  asLeadingComments,
  formatLeadingCommentsFmt,
  formatTrailingCommentsFmt,
  leadingComments as triviaLeadingComments,
  trailingComments,
} from "../trivia.ts";
import { Precedence, binOpAsStr, binOpIsLogical, binOpIsRemainder, binOpPrecedence } from "../utils/operators.ts";
import {
  commentsOfExpression,
  hasComments,
  hasLeadingOwnLineComment,
  isCastTarget,
  isCastTargetThatHidesItsKind,
  isChainExpressionWithoutComments,
} from "../utils/typecast.ts";
import { HtmlRoot, flavorIsOxfmt, htmlRootIsAngular, operatorPositionIsEnd } from "../../options.ts";
import { Prop } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { StmtKindTag } from "../../../lint/ast/stmt.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";

/** ESTree's `BinaryExpression` or `LogicalExpression`. Not `a, b`. */
export class BinaryLikeExpression implements Value {
  constructor(
    readonly expr: Expr,
    readonly operator: BinOp,
    readonly left: Expr,
    readonly right: Expr,
  ) {}

  static new(e: Expr): BinaryLikeExpression | null {
    const operator = e.binaryOp();
    if (!(operator !== null && operator !== BinOp.Comma)) return null;
    const left = e.left();
    if (left === null) return null;
    const right = e.right();
    if (right === null) return null;
    return new BinaryLikeExpression(/* expr */ e, operator, left, right);
  }

  isLogical(): boolean {
    return binOpIsLogical(this.operator);
  }

  parent(): AstNodes {
    return exprAstParent(this.expr);
  }

  /** True if it's the condition of `parent`: `if (a + b) {}`, `switch (a + b) {}`. */
  isInsideCondition(parent: AstNodes): boolean {
    if (
      parent.kind === AstNodesKind.IfStatement ||
      parent.kind === AstNodesKind.DoWhileStatement ||
      parent.kind === AstNodesKind.WhileStatement ||
      parent.kind === AstNodesKind.SwitchStatement
    ) {
      const statement = parent.value;
      const kind = statement.kind();
      if (
        kind.kind === StmtKindTag.If ||
        kind.kind === StmtKindTag.DoWhile ||
        kind.kind === StmtKindTag.While ||
        kind.kind === StmtKindTag.Switch
      ) {
        const test =
          kind.kind === StmtKindTag.If
            ? kind.test
            : kind.kind === StmtKindTag.DoWhile
              ? kind.test
              : kind.kind === StmtKindTag.While
                ? kind.test
                : kind.kind === StmtKindTag.Switch
                  ? kind.expr
                  : unreachable();
        return test.eq2(this.expr);
      }
      return false;
    }
    return false;
  }

  /** Returns the left side if it's printed as part of the same chain: the `a + b` in `a + b + c`. */
  canFlatten(f: Pinned<IrFormatterFormatter>): BinaryLikeExpression | null {
    "use inline";
    const left = BinaryLikeExpression.new(this.left);
    return left !== null && shouldFlatten(this.operator, left.operator) && !isCastTarget(left.expr, f) ? left : null;
  }

  /**
   * Returns the right side if it's a logical expression with the same operator: `a && (b && c)`. Prettier rebalances
   * the tree after parsing, so it sees `(a && b) && c`.
   */
  rightWithSameOperator(f: Pinned<IrFormatterFormatter>): BinaryLikeExpression | null {
    if (this.isLogical() && !skipsLogicalRebalancing(f)) {
      const right = BinaryLikeExpression.new(this.right);
      return right !== null && right.operator === this.operator && !isCastTarget(right.expr, f) ? right : null;
    }
    return null;
  }

  /** Prettier's `shouldInlineLogicalExpression`: `a && { b }`, `a || [b]`, `a && <b />`. */
  shouldInlineLogicalExpression(f: Pinned<IrFormatterFormatter>): boolean {
    if (!this.isLogical()) return false;
    let last: BinaryLikeExpression = this;
    for (let right: BinaryLikeExpression | null = last.rightWithSameOperator(f); right !== null; right = last.rightWithSameOperator(f)) {
      last = right;
    }
    return isInlinedOperand(last.right) && !isCastTargetThatHidesItsKind(last.right, f);
  }

  /** True if `parent` already indents it. */
  shouldNotIndentIfParentIndents(parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
    switch (parent.kind) {
      case AstNodesKind.Program: {
        const root = f.options().inHtml.root;
        if (root === HtmlRoot.NgAction || root === HtmlRoot.NgDirective || root === HtmlRoot.NgInterpolation) return false;
        if (root === HtmlRoot.SvelteExpression) return false;
        // Same for `__ng_binding`, and `JsExpressionRoot`.
        return this.operator !== BinOp.BitOr;
      }
      case AstNodesKind.ReturnStatement:
      case AstNodesKind.ThrowStatement:
      case AstNodesKind.ForStatement:
      case AstNodesKind.TemplateLiteral:
      case AstNodesKind.UnaryExpression:
        return true;
      case AstNodesKind.JSXExpressionContainer:
        if (astNodesParent(parent).kind === AstNodesKind.JSXAttribute) return true;
        // Prettier's `NGRoot`.
        // A `File`.
        return false;
      case AstNodesKind.ExpressionStatement: {
        const statement = parent.value;
        return expressionStatementIsArrowFunctionBody(statement);
      }
      case AstNodesKind.ConditionalExpression: {
        const conditional = parent.value;
        const astNodes = astNodesParent(parent);
        return (
          !(
            astNodes.kind === AstNodesKind.ReturnStatement ||
            astNodes.kind === AstNodesKind.ThrowStatement ||
            astNodes.kind === AstNodesKind.CallExpression ||
            astNodes.kind === AstNodesKind.NewExpression
          ) ||
          (htmlRootIsAngular(f.options().inHtml.root) && isArgumentOfAngularPipe(conditional))
        );
      }
      case AstNodesKind.CallExpression: {
        const callExpression = parent.value;
        // `Boolean(a && b)`
        const call = callExpression.asCallLike();
        if (call === null) return false;
        const callee = call.callee();
        return (
          !callee.eq2(this.expr) &&
          !callExpression.isOptional() &&
          call.args().getLen(Expr) === 1 &&
          callee.kind().kind === ExprKindTag.Ident &&
          isText(callee.text(), "Boolean")
        );
      }
      default:
        return false;
    }
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (this.operator !== BinOp.BitOr || f.options().inHtml.root !== HtmlRoot.VueExpression) {
      this.write(f);
      return;
    }
    // Prettier's `isVueFilterSequenceExpression`: every ancestor up to the root is also a `|` expression. The
    // ancestors are being written right now, so the flag in the context holds their answer.
    const parent = this.parent();
    let isFilterSequence: boolean;
    if (parent.kind === AstNodesKind.Program) {
      isFilterSequence = true;
    } else {
      if (parent.kind === AstNodesKind.BinaryExpression && parent.value.binaryOp() === BinOp.BitOr) {
        isFilterSequence = f.context.isVueFilterSequence;
      } else {
        isFilterSequence = false;
      }
    }
    const outer = f.context.isVueFilterSequence;
    f.context.isVueFilterSequence = isFilterSequence;
    this.write(f);
    f.context.isVueFilterSequence = outer;
  }

  write(f: Pinned<IrFormatterFormatter>): void {
    const parent = this.parent();
    // In that case its parent is a `ParenthesizedExpression` for Prettier, which matches none of the checks below.
    const isInTypeCast = castParenthesesAreANode(f) && isCastTarget(this.expr, f);
    // A condition has its own indentation and group.
    if (!isInTypeCast && this.isInsideCondition(parent)) {
      const position = new ChainPosition(true, false);
      formatFlattenedLogicalExpression(this, position, f);
      return;
    }
    // Positions where it gets parentheses: `(a + b)()`, `!(a + b)`, `(a + b).c`.
    // A unary expression prints the parentheses itself and indents an argument with comments.
    const isInsideParenthesis =
      parent.kind === AstNodesKind.StaticMemberExpression ||
      parent.kind === AstNodesKind.PrivateFieldExpression ||
      (parent.kind === AstNodesKind.UnaryExpression ? !hasComments(this.expr, f) : astNodesIsCallLikeCallee(parent, this.expr));
    if (isInsideParenthesis && !isInTypeCast) {
      inGroup(f, () => {
        inSoftBlockIndent(f, f2 => {
          formatFlattenedLogicalExpression(this, ChainPosition.default(), f2);
        });
      });
      return;
    }
    if (!isInTypeCast && this.shouldNotIndentIfParentIndents(parent, f)) {
      inGroup(f, f2 => {
        formatFlattenedLogicalExpression(this, ChainPosition.default(), f2);
      });
      return;
    }
    const inlineLogicalExpression = this.shouldInlineLogicalExpression(f);
    const shouldIndentIfInlines = !isInTypeCast && shouldIndentIfParentInlines(parent, f);
    const parts = pinned(new Vec<BinaryLeftOrRightSide>(512));
    splitIntoLeftAndRightSides(this, ChainPosition.default(), parts, f);
    const flattened = parts.length > 2 || this.rightWithSameOperator(f) !== null;
    if ((inlineLogicalExpression && !flattened) || (!inlineLogicalExpression && shouldIndentIfInlines)) {
      inGroup(f, f2 => {
        for (const entry of parts.all()) binaryLeftOrRightSideFmt(entry, f2);
      });
      return;
    }
    if (parts.length === 0) return;
    const first = parts.room[0];
    const rest = subarray(parts.room, 1, parts.length);
    // A JSX element at the end gets its own group, so it doesn't break the chain.
    const binaryLeftOrRightSide = rest.length > 0 ? binaryLeftOrRightSideOnlyLastOperand(rest[rest.length - 1]) : null;
    const jsxElement =
      binaryLeftOrRightSide !== null && binaryLeftOrRightSideIsJsx(binaryLeftOrRightSide, f) ? binaryLeftOrRightSide : null;
    const beforeJsxElement =
      rest.length > 0 && jsxElement !== null ? binaryLeftOrRightSideWithoutLastOperand(rest[rest.length - 1], f) : null;
    const tailParts = jsxElement !== null ? subarray(rest, 0, rest.length - 1) : rest;
    const groupId = f.groupId("logicalChain");
    const formatNonJsxParts = (f2: Pinned<IrFormatterFormatter>): void => {
      const holds = tailParts.length !== 0 || beforeJsxElement !== null;
      inGroup(
        f2,
        () => {
          write(f2, first);
          if (holds) {
            inIndent(f2, f3 => {
              for (const entry of tailParts) binaryLeftOrRightSideFmt(entry, f3);
              if (beforeJsxElement !== null) binaryLeftOrRightSideFmt(beforeJsxElement, f3);
            });
          }
        },
        groupId,
      );
    };
    if (jsxElement !== null) {
      inGroup(f, () => {
        formatNonJsxParts(f);
        inIndentIfGroupBreaks(f, () => binaryLeftOrRightSideFmt(jsxElement, f), groupId);
      });
      return;
    }
    formatNonJsxParts(f);
  }
}

export function writeBinaryLikeExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  const binary = BinaryLikeExpression.new(e);
  if (binary !== null) binary.fmt(f);
}

/** `const a = /** @type {T} * / (⏎b ||⏎c⏎)`: oxfmt looks at the cast's parent, and doesn't indent `c`. */
function castParenthesesAreANode(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/** An operand of a chain of binary expressions. */
export const enum BinaryLeftOrRightSideKind {
  /** The left side of `parent`, which the chain starts with. */
  Left,
  /** The operator and the right side of `parent`. */
  Right,
}
export type BinaryLeftOrRightSide =
  | {
      readonly isBinaryLeftOrRightSide: true;
      readonly kind: BinaryLeftOrRightSideKind.Left;
      readonly parent: BinaryLikeExpression;
      readonly chain: BinaryLikeExpression;
      readonly isChainNested: boolean;
    }
  | {
      readonly isBinaryLeftOrRightSide: true;
      readonly kind: BinaryLeftOrRightSideKind.Right;
      readonly parent: BinaryLikeExpression;
      readonly insideCondition: boolean;
      readonly operands: Operands;
      readonly isNested: boolean;
    };

/**
 * Selects which operands to write when the right side is a logical expression with the same operator, as in
 * `a && (b && c)`. Any other right side is its own last operand.
 */
const enum Operands {
  All,
  AllButLast,
  Last,
}

/** A chain's position. By default it isn't in a condition and is a separate node. */
class ChainPosition implements Value {
  constructor(
    /** See `BinaryLeftOrRightSide.Right.insideCondition`. */
    readonly insideCondition: boolean,
    /** See `BinaryLeftOrRightSide.Right.isNested`, for the whole chain. */
    readonly isNested: boolean,
  ) {}

  static default(): ChainPosition {
    return new ChainPosition(false, false);
  }
}

/** Writes all operands of a chain one after the other. */
function formatFlattenedLogicalExpression(binary: BinaryLikeExpression, position: ChainPosition, f: Pinned<IrFormatterFormatter>): void {
  // `a && ((b && ((c && ..) && d)) && e)`: this bypasses `Expr`'s `Format` impl, which does the stack check.
  if (!f.context.hasStackLeft()) return;
  const parts = pinned(new Vec<BinaryLeftOrRightSide>(512));
  splitIntoLeftAndRightSides(binary, position, parts, f);
  for (const entry of parts.all()) binaryLeftOrRightSideFmt(entry, f);
}

/**
 * `(/* comment * / a + b) + c`: writes the leading comments of the expressions in `chain` that aren't written as
 * separate nodes.
 */
function writeLeadingCommentsOfNested(chain: BinaryLikeExpression, isChainNested: boolean, f: Pinned<IrFormatterFormatter>): void {
  if (isChainNested) formatLeadingCommentsFmt(triviaLeadingComments(exprAsAstNodes(chain.expr)), f);
  let current = chain;
  for (let left = current.canFlatten(f); left !== null; left = current.canFlatten(f)) {
    formatLeadingCommentsFmt(triviaLeadingComments(exprAsAstNodes(left.expr)), f);
    current = left;
  }
}

/** Prettier's `hasComment(node.left, CommentCheckFlags.Trailing | CommentCheckFlags.Line)`. */
function hasTrailingLineComment(left: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (!(!f.isQuiet() && !isChainExpressionWithoutComments(left, f))) return false;
  const iterator = pinned(commentsOfExpression(left, f).trailing.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isLine()) {
      found = true;
      break;
    }
  }
  return found;
}

export function binaryLeftOrRightSideFmt(self: BinaryLeftOrRightSide, f: Pinned<IrFormatterFormatter>): void {
  let binaryLikeExpression: BinaryLikeExpression;
  let insideParenthesis: boolean;
  let operands: Operands;
  let isNested: boolean;
  switch (self.kind) {
    case BinaryLeftOrRightSideKind.Left: {
      const parent = self.parent;
      if (f.isQuiet() && printsAsSingleText(parent.left) && f.isAtStartOfGroup()) {
        exprFmt(parent.left, f);
        return;
      }
      const { parent: parent2, chain, isChainNested } = self;
      if (!f.isQuiet()) writeLeadingCommentsOfNested(chain, isChainNested, f);
      group(parent2.left).fmt(f);
      return;
    }
    case BinaryLeftOrRightSideKind.Right: {
      const { parent, insideCondition, operands: operands2, isNested: isNested2 } = self;
      binaryLikeExpression = parent;
      insideParenthesis = insideCondition;
      operands = operands2;
      isNested = isNested2;
      break;
    }
  }
  let binaryLikeExpression2 = binaryLikeExpression;
  const logicalOperator = binaryLikeExpression2.isLogical() ? binaryLikeExpression2.operator : null;
  const outermost = binaryLikeExpression2;
  // `a && (b && c)` is written like `a && b && c`, in one group. Prettier rebalances the
  // tree for that after parsing.
  while (logicalOperator !== null) {
    const rightLogical = binaryLikeExpression2.rightWithSameOperator(f);
    if (rightLogical === null) break;
    if (operands !== Operands.Last) {
      const right = rightLogical.left;
      writeOperator(logicalOperator, rightLogical.expr, isInlinedOperand(right), f);
      // In the rebalanced tree they lead `b`.
      if (!f.isQuiet()) formatLeadingCommentsFmt(triviaLeadingComments(exprAsAstNodes(rightLogical.expr)), f);
      const left = BinaryLikeExpression.new(rightLogical.left);
      if (left !== null && left.operator === logicalOperator && !isCastTarget(left.expr, f)) {
        const position: ChainPosition = new ChainPosition(insideParenthesis, true);
        formatFlattenedLogicalExpression(left, position, f);
      } else {
        exprFmt(rightLogical.left, f);
      }
    }
    binaryLikeExpression2 = rightLogical as BinaryLikeExpression;
  }
  if ((operands as Operands) === Operands.AllButLast) return;
  const left = binaryLikeExpression2.left;
  const right = binaryLikeExpression2.right;
  const operatorAndRightExpression = (f2: Pinned<IrFormatterFormatter>): void => {
    if (isAngularPipe(binaryLikeExpression2.operator, f2)) {
      writeNameAndArgumentsOfAngularPipe(right, f2);
      return;
    }
    const isInlined = binaryLikeExpression2.shouldInlineLogicalExpression(f2) || wouldEndTypeArguments(binaryLikeExpression2, f2);
    writeOperator(binaryLikeExpression2.operator, right, isInlined, f2);
    if (isInlined && operandHasLeadingOwnLineComment(right, f2)) softLineIndentOrSpace(right).fmt(f2);
    else exprFmt(right, f2);
    // `a && (b && c /* comment */)`: in the rebalanced tree the comment trails `c`.
    let inParentheses = binaryLikeExpression2.expr;
    while (!f2.isQuiet() && !inParentheses.eq2(outermost.expr)) {
      formatTrailingCommentsFmt(trailingComments(exprAsAstNodes(inParentheses)), f2);
      const parent = inParentheses.parent();
      if (parent.kind === NodeKind.Expr) inParentheses = parent.value;
      else break;
    }
  };
  // Both are logical expressions, or both are binary expressions, or both are Angular pipes.
  const isPipe = isAngularPipe(binaryLikeExpression2.operator, f);
  // For Prettier the content of type cast parentheses is inside a `ParenthesizedExpression`.
  const parent = binaryLikeExpression2.expr.parent();
  let holds: boolean = false;
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const operator = parent2.binaryOp();
    if (
      !(operator === null || (operator !== null && operator === BinOp.Comma)) &&
      binOpIsLogical(operator) === binaryLikeExpression2.isLogical() &&
      isAngularPipe(operator, f) === isPipe
    ) {
      holds = true;
    }
  }
  const isInSameKind = holds && !isCastTargetThatHidesItsKind(binaryLikeExpression2.expr, f);
  let holds2: boolean = isInSameKind || (isPipe && isArgumentOfAngularPipe(binaryLikeExpression2.expr));
  if (!holds2) {
    const operator = left.binaryOp();
    holds2 =
      !(operator === null || (operator !== null && operator === BinOp.Comma)) &&
      binOpIsLogical(operator) === binaryLikeExpression2.isLogical() &&
      isAngularPipe(operator, f) === isPipe &&
      !isCastTargetThatHidesItsKind(left, f);
  }
  let holds3 = holds2;
  if (!holds3) {
    const operator = right.binaryOp();
    holds3 =
      !(operator === null || (operator !== null && operator === BinOp.Comma)) &&
      binOpIsLogical(operator) === binaryLikeExpression2.isLogical() &&
      isAngularPipe(operator, f) === isPipe &&
      !isCastTargetThatHidesItsKind(right, f);
  }
  const shouldGroup = !(holds3 || (insideParenthesis && logicalOperator !== null));
  // A line comment after the left side breaks the line after the operator:
  //
  //     a =
  //       b || // comment
  //       c;
  //
  // Without its own group, the line break belongs to the same group as the comment.
  if (shouldGroup) {
    inGroup(f, operatorAndRightExpression, null, hasTrailingLineComment(left, f));
  } else operatorAndRightExpression(f);
  if (isNested && !f.isQuiet()) formatTrailingCommentsFmt(trailingComments(exprAsAstNodes(outermost.expr)), f);
}

/** True if `operator`, which is being written, is the `|` before a Vue filter. The line breaks before it. */
function isBeforeVueFilter(operator: BinOp, f: Pinned<IrFormatterFormatter>): boolean {
  return operator === BinOp.BitOr && f.context.isVueFilterSequence;
}

/** Prettier rebalances the trees from its JavaScript parsers, but not the tree from its Angular parser. */
function skipsLogicalRebalancing(f: Pinned<IrFormatterFormatter>): boolean {
  return htmlRootIsAngular(f.options().inHtml.root);
}

/**
 * True if an expression with `operator` is Prettier's `NGPipeExpression`. Angular has no bitwise operators:
 * `a | b: c : d` is parsed as `a | b(c, d)`.
 */
export function isAngularPipe(operator: BinOp, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return operator === BinOp.BitOr && htmlRootIsAngular(f.options().inHtml.root);
}

/** True if `e`, which is in an Angular expression, is one of the `arguments` of an `NGPipeExpression`. */
export function isArgumentOfAngularPipe(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const call = parent.value;
    if (call.tag() === ExprTag.Call && call.callee()?.eq2(e) !== true) {
      const parent = call.parent();
      if (parent.kind === NodeKind.Expr && parent.value.binaryOp() === BinOp.BitOr && parent.value.right()?.eq2(call) === true) return true;
    }
  }
  return false;
}

/** `| b: c : d`. `right` is `b(c, d)`. */
function writeNameAndArgumentsOfAngularPipe(right: Expr, f: Pinned<IrFormatterFormatter>): void {
  const call = right.asCall();
  const name = call !== null ? call.callee() : right;
  write(f, softLineBreakOrSpace(), "| ", sourceText(name.span()));
  if (call === null) return;
  const arguments_ = (f2: Pinned<IrFormatterFormatter>): void => {
    write(f2, softLineBreak(), ": ");
    const room = pinned(f2.joinWith<[Line, string]>([softLineBreakOrSpace(), ": "]));
    for (const argument of call.args().each(Expr)) {
      const entry = (f3: Pinned<IrFormatterFormatter>): void => {
        const needsParentheses = argument.tag() === ExprTag.Cond || argument.binaryOp() === BinOp.BitOr;
        const open = needsParentheses ? "(" : null;
        const close = needsParentheses ? ")" : null;
        align(2, group<[string | null, Expr, string | null]>([open, argument, close])).fmt(f3);
      };
      room.entryWith(entry);
    }
  };
  inGroup(f, () => {
    inIndent(f, arguments_);
  });
}

/**
 * To TypeScript, `a < b >` at the end of a line is `a` with a type argument, and the next line another statement.
 * Prettier breaks the line there.
 */
function wouldEndTypeArguments(binary: BinaryLikeExpression, f: Pinned<IrFormatterFormatter>): boolean {
  return (
    binary.operator === BinOp.Gt &&
    binary.left.binaryOp() === BinOp.Lt &&
    !f.file().isJs &&
    !f.file().isFlow &&
    operatorPositionIsEnd(f.options().experimentalOperatorPosition)
  );
}

/**
 * Returns the leading comments of the operand that `right` starts with. `right` is what follows `operator` in the
 * tree.
 *
 * `a && (b && c)`: in the tree that Prettier has rebalanced, `b` follows the first `&&`, and the comments that lead
 * `b && c` here lead `b`.
 */
function leadingCommentsOfOperand(operator: BinOp, right: Expr, f: Pinned<IrFormatterFormatter>): Vec<CommentList> {
  const lists = pinned(new Vec<CommentList>(64));
  let operand = right;
  for (;;) {
    lists.push(commentsOfExpression(operand, f).leading);
    const it = BinaryLikeExpression.new(operand);
    const startsWith =
      it !== null && it.isLogical() && it.operator === operator && !skipsLogicalRebalancing(f) && !isCastTarget(it.expr, f) ? it : null;
    if (startsWith !== null) operand = startsWith.left;
    else return lists.moved();
  }
}

/** Prettier's `hasLeadingOwnLineComment(options.originalText, rightNodeToCheckComments)`. */
function operandHasLeadingOwnLineComment(right: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet()) return false;
  if (right.tag() === ExprTag.Jsx) return hasLeadingOwnLineComment(right, f);
  const iterator = pinned(commentsOfExpression(right, f).leading.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasNewlineAfter()) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Writes `operator` and the whitespace and comments around it. `right` is what follows it in the tree. `isInlined`
 * means the operand after it stays on the operator's line.
 */
function writeOperator(operator: BinOp, right: Expr, isInlined: boolean, f: Pinned<IrFormatterFormatter>): void {
  if (isInlined) {
    write(f, operatorAfterSpace(operator), irBuildersSpace());
    return;
  }
  const isOperatorAtEnd = operatorPositionIsEnd(f.options().experimentalOperatorPosition);
  const beforeVueFilter = isBeforeVueFilter(operator, f);
  // At the end of the line, the operator is written the same with and without comments.
  const leadingComments =
    f.isQuiet() || (isOperatorAtEnd && !beforeVueFilter)
      ? pinned(new Vec<CommentList>(64))
      : pinned(leadingCommentsOfOperand(operator, right, f));
  const tag = right.tag() === ExprTag.Jsx;
  let hasLeadingOwnLineComment: boolean;
  if (tag) {
    hasLeadingOwnLineComment = operandHasLeadingOwnLineComment(right, f);
  } else {
    const all = leadingComments.all();
    let found: boolean = false;
    outer: for (const part of all) {
      const iterator = pinned(part.intoIter());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (next.hasNewlineAfter()) {
          found = true;
          break outer;
        }
      }
    }
    hasLeadingOwnLineComment = found;
  }
  if (beforeVueFilter && !hasLeadingOwnLineComment) {
    write(f, softLineBreakOrSpace(), binOpAsStr(operator), irBuildersSpace());
    return;
  }
  if (isOperatorAtEnd) {
    write(f, operatorAfterSpace(operator), softLineBreakOrSpace());
    return;
  }
  // A comment that ends its line stays before the operator.
  let hasCommentBeforeOperator = hasLeadingOwnLineComment;
  if (hasCommentBeforeOperator) {
    const all = leadingComments.all();
    let found: boolean = false;
    outer: for (const part of all) {
      const iterator = pinned(part.intoIter());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (commentLooksLikeTypeCast(next)) {
          found = true;
          break outer;
        }
      }
    }
    hasCommentBeforeOperator = !found;
  }
  if (hasCommentBeforeOperator) {
    // Prettier prints a space here. It shows up before a line comment that trails the left side, and it's one more
    // column that has to fit.
    const space = writesSpaceBeforeCommentsBeforeOperator(f) ? " " : null;
    write(f, space, softLineBreakOrSpace());
    for (const comments of leadingComments.all()) {
      formatLeadingCommentsFmt(asLeadingComments(comments), f);
    }
  } else {
    softLineBreakOrSpace().fmt(f);
  }
  write(f, binOpAsStr(operator), irBuildersSpace());
}

/** oxfmt has no such space. */
function writesSpaceBeforeCommentsBeforeOperator(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/** A space and `operator`. */
function operatorAfterSpace(operator: BinOp): string {
  switch (operator) {
    case BinOp.Add:
      return " +";
    case BinOp.Sub:
      return " -";
    case BinOp.Mul:
      return " *";
    case BinOp.Div:
      return " /";
    case BinOp.Rem:
      return " %";
    case BinOp.Pow:
      return " **";
    case BinOp.Shl:
      return " <<";
    case BinOp.Shr:
      return " >>";
    case BinOp.UShr:
      return " >>>";
    case BinOp.BitAnd:
      return " &";
    case BinOp.BitOr:
      return " |";
    case BinOp.BitXor:
      return " ^";
    case BinOp.Lt:
      return " <";
    case BinOp.Le:
      return " <=";
    case BinOp.Gt:
      return " >";
    case BinOp.Ge:
      return " >=";
    case BinOp.EqEq:
      return " ==";
    case BinOp.NotEq:
      return " !=";
    case BinOp.EqEqEq:
      return " ===";
    case BinOp.NotEqEq:
      return " !==";
    case BinOp.In:
      return " in";
    case BinOp.Instanceof:
      return " instanceof";
    case BinOp.And:
      return " &&";
    case BinOp.Or:
      return " ||";
    case BinOp.Nullish:
      return " ??";
    default:
      return " ,";
  }
}

/** True if `right`, the right side of a logical expression, stays on the operator's line. */
function isInlinedOperand(right: Expr): boolean {
  const tag = right.tag();
  if (tag === ExprTag.Object || tag === ExprTag.Array) {
    const kind = right.kind();
    if (kind.kind === ExprKindTag.Object) {
      const props = kind.value;
      return !props.isEmpty(Prop);
    }
    if (kind.kind === ExprKindTag.Array) {
      const elements = kind.value;
      return !elements.isEmpty(Expr);
    }
    return false;
  }
  if (tag === ExprTag.Jsx) return true;
  return false;
}

/** True if `e` is printed as a single text on one line. */
function printsAsSingleText(e: Expr): boolean {
  "use inline";
  switch (e.tag()) {
    case ExprTag.Ident:
    case ExprTag.This:
    case ExprTag.Number:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Null:
      return true;
    default:
      return false;
  }
}

/** Returns the operand that's written last. */
function binaryLeftOrRightSideLastOperand(self: BinaryLeftOrRightSide, f: Pinned<IrFormatterFormatter>): Expr {
  if (self.kind === BinaryLeftOrRightSideKind.Left) return self.parent.left;
  let last = self.parent;
  for (let right = last.rightWithSameOperator(f); right !== null; right = last.rightWithSameOperator(f)) last = right;
  return last.right;
}

function binaryLeftOrRightSideIsJsx(self: BinaryLeftOrRightSide, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  if (binaryLeftOrRightSideLastOperand(self, f).kind().kind === ExprKindTag.Jsx) return true;
  return false;
}

function binaryLeftOrRightSideWithOperands(self: BinaryLeftOrRightSide, operands: Operands): BinaryLeftOrRightSide | null {
  "use inline";
  if (self.kind === BinaryLeftOrRightSideKind.Left) return null;
  return {
    isBinaryLeftOrRightSide: true,
    kind: BinaryLeftOrRightSideKind.Right,
    parent: self.parent,
    insideCondition: self.insideCondition,
    operands,
    isNested: self.isNested,
  };
}

function binaryLeftOrRightSideOnlyLastOperand(self: BinaryLeftOrRightSide): BinaryLeftOrRightSide | null {
  return binaryLeftOrRightSideWithOperands(self, Operands.Last);
}

/** Returns `null` if there's only one. */
function binaryLeftOrRightSideWithoutLastOperand(
  self: BinaryLeftOrRightSide,
  f: Pinned<IrFormatterFormatter>,
): BinaryLeftOrRightSide | null {
  if (self.kind === BinaryLeftOrRightSideKind.Right) {
    if (self.parent.rightWithSameOperator(f) !== null) return binaryLeftOrRightSideWithOperands(self, Operands.AllButLast);
  }
  return null;
}

/**
 * Fills `items` with the operands of a chain in order: first the leftmost operand, which isn't itself part of the chain, then the
 * right side of each expression on the way up.
 */
function splitIntoLeftAndRightSides(
  binary: BinaryLikeExpression,
  position: ChainPosition,
  items: Pinned<Vec<BinaryLeftOrRightSide>>,
  f: Pinned<IrFormatterFormatter>,
): void {
  const { insideCondition, isNested } = position;
  let current = binary;
  for (;;) {
    items.push({
      isBinaryLeftOrRightSide: true,
      kind: BinaryLeftOrRightSideKind.Right,
      parent: current,
      insideCondition,
      operands: Operands.All,
      isNested: isNested || !current.expr.eq2(binary.expr),
    });
    const left = current.canFlatten(f);
    if (left !== null) current = left;
    else break;
  }
  items.push({
    isBinaryLeftOrRightSide: true,
    kind: BinaryLeftOrRightSideKind.Left,
    parent: current,
    chain: binary,
    isChainNested: isNested,
  });
  reversePart(items.room, 0, items.length);
}

/**
 * ```js
 * a = {                 a = {
 *   ["b" +                ["b" +
 *     "c"]() {},          "c"]() {},
 * };                    };
 * ```
 *
 * Prettier is on the left and oxfmt on the right. Both print the key of `["b" + "c"]: 1` like the right one.
 */
function keyOfMethodIsIndented(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/** True if `parent` keeps it on its operator's line, so it has to indent itself. */
function shouldIndentIfParentInlines(parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  switch (parent.kind) {
    case AstNodesKind.ObjectProperty: {
      const property = parent.value;
      const kind = property.kind();
      return (kind === PropKind.Init || kind === PropKind.Shorthand || !keyOfMethodIsIndented(f)) && !isMatchExpressionCase(property);
    }
    case AstNodesKind.AssignmentExpression:
    case AstNodesKind.AssignmentTargetPropertyProperty:
    case AstNodesKind.VariableDeclarator:
    case AstNodesKind.PropertyDefinition:
      return true;
    default:
      return false;
  }
}

/** Prettier's `shouldFlatten`: true if `a op b parent_op c` is printed as one chain. */
export function shouldFlatten(parentOperator: BinOp, operator: BinOp): boolean {
  const precedence = binOpPrecedence(operator);
  if (binOpPrecedence(parentOperator) !== precedence) return false;
  // `**` is right associative. `(a == b) == c`, `(a << 3) << 4`.
  // `(a * 3) % 5`, `(a * 3) / 5`
  if (precedence === Precedence.Exponentiation || precedence === Precedence.Equals || precedence === Precedence.Shift) return false;
  if (precedence === Precedence.Multiply)
    return !binOpIsRemainder(parentOperator) && !binOpIsRemainder(operator) && parentOperator === operator;
  return true;
}
