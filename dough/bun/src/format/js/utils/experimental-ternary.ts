"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { isTooLong } from "../../index.ts";
import {
  type Line,
  buildersText,
  dedent,
  expandParent,
  group,
  hardLineBreak,
  ifGroupBreaks,
  ifGroupFitsOnLine,
  inGroup,
  inIfGroupBreaks,
  inIfGroupFits,
  inIndent,
  indent as buildersIndent,
  softBlockIndent,
  softEmptyLine,
  softLineBreak,
  softLineBreakOrSpace,
  space,
} from "../../ir/builders.ts";
import { type FormatElement, type FormatFmt, type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesParent,
  exprAsAstNodes,
  exprAstParent,
  typeNodeAsAstNodes,
  typeNodeAstParent,
} from "../ast-nodes.ts";
import { CommentList, type OwnedComments } from "../comments.ts";
import { exprAlternate, exprTest } from "../fields.ts";
import { typeNodeFmt } from "../format.ts";
import { needsParentheses } from "../parentheses/ts-type.ts";
import { isAngularPipe } from "../print/binary-like-expression.ts";
import { parenthesisBeforeNeedsSemicolon } from "../print/statements.ts";
import { DanglingIndentMode, type FormatDanglingComments, FormatDanglingCommentsKind } from "../trivia.ts";
import { isShortArgument } from "./assignment-like.ts";
import { type ConditionalLike, ConditionalLikeKind, operandFmt, operandIsConditional, shouldExtraIndent } from "./conditional.ts";
import { commentsOfExpression, isChainExpressionWithoutComments } from "./typecast.ts";
import { indentStyleIsTab } from "../../options.ts";
import { FnBodyKind, TypeParam } from "../../../lint/ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { repeat } from "../../../model/alloc/slice.ts";
import { BinOp } from "../../../sema/hir.ts";

/** An operand of either kind of conditional. */
export const enum OperandKind {
  Expr,
  Type,
}
export type Operand =
  | { readonly isConditionalOperand: true; readonly kind: OperandKind.Expr; readonly value: Expr }
  | { readonly isConditionalOperand: true; readonly kind: OperandKind.Type; readonly value: TypeNode };

/** True if one of its comments is a block comment that spans several lines. */
function operandHasMultilineBlockComment(self: Operand, f: Pinned<IrFormatterFormatter>): boolean {
  let comments: OwnedComments;
  switch (self.kind) {
    case OperandKind.Expr:
      if (isChainExpressionWithoutComments(self.value, f)) return false;
      comments = commentsOfExpression(self.value, f);
      break;
    case OperandKind.Type: {
      const ty = self.value;
      comments = f.comments().ofNode(typeNodeAsAstNodes(ty));
      break;
    }
  }
  const iterator = pinned(comments.leading.iter());
  const commentsIterator = pinned(comments.trailing.intoIter());
  const iterator2 = pinned(comments.dangling.intoIter());
  let found: boolean = false;
  outer: {
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isMultilineBlock()) {
        found = true;
        break outer;
      }
    }
    for (let next = commentsIterator.next(); next !== null; next = commentsIterator.next()) {
      if (next.isMultilineBlock()) {
        found = true;
        break outer;
      }
    }
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next.isMultilineBlock()) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/** Prettier's `hasMultilineBlockComments`. */
function hasMultilineBlockComments(conditional: ConditionalLike, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet()) return false;
  if (conditional.kind === ConditionalLikeKind.ConditionalExpression) {
    const kind = conditional.value.kind();
    if (kind.kind === ExprKindTag.Cond) {
      const { test, yes, no } = kind;
      const all: Lasting<Operand[]> = [
        { isConditionalOperand: true, kind: OperandKind.Expr, value: test },
        { isConditionalOperand: true, kind: OperandKind.Expr, value: yes },
        { isConditionalOperand: true, kind: OperandKind.Expr, value: no },
      ];
      return all.some(x => operandHasMultilineBlockComment(x, f));
    }
    return false;
  }
  const kind = conditional.value.kind();
  if (kind.kind === TypeKindTag.Cond) {
    const { check_, extends_, yes, no } = kind;
    const all: Lasting<Operand[]> = [
      { isConditionalOperand: true, kind: OperandKind.Type, value: check_ },
      { isConditionalOperand: true, kind: OperandKind.Type, value: extends_ },
      { isConditionalOperand: true, kind: OperandKind.Type, value: yes },
      { isConditionalOperand: true, kind: OperandKind.Type, value: no },
    ];
    return all.some(x => operandHasMultilineBlockComment(x, f));
  }
  return false;
}

/** Formatted content that's printed more than once. */
export class Interned implements Value {
  constructor(readonly value: FormatElement | null) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const element = this.value;
    if (element !== null) f.writeElement(element);
  }
}

/** Prettier's `wrapInParens`: wrapped in parentheses, on its own lines, if the enclosing group breaks. */
class WrapInParens<T extends FormatFmt> implements Value {
  constructor(readonly value: T) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    write(f, ifGroupBreaks("("), softBlockIndent<T>(this.value), ifGroupBreaks(")"));
  }
}

/**
 * True if `conditional`, an expression, breaks regardless of its width: there's a conditional after its `?` or `:`, or
 * an operand has a multi-line block comment. Prettier's `shouldBreak`.
 */
export function shouldBreak(conditional: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = conditional.kind();
  if (kind.kind !== ExprKindTag.Cond) return false;
  const { yes, no } = kind;
  return (
    operandIsConditional({ isConditionalOperand: true, kind: OperandKind.Expr, value: yes }) ||
    operandIsConditional({ isConditionalOperand: true, kind: OperandKind.Expr, value: no }) ||
    hasMultilineBlockComments({ kind: ConditionalLikeKind.ConditionalExpression, value: conditional }, f)
  );
}

export function writeTernary(conditional: ConditionalLike, f: Pinned<IrFormatterFormatter>): void {
  // The last operand before the `?`, the one after it, and the one after the `:`.
  let test: Operand;
  let consequent: Operand;
  let alternate: Operand;
  let parent: AstNodes;
  if (conditional.kind === ConditionalLikeKind.ConditionalExpression) {
    const e = conditional.value;
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Cond) {
      const { test: test2, yes, no } = kind;
      test = { isConditionalOperand: true, kind: OperandKind.Expr, value: test2 };
      consequent = { isConditionalOperand: true, kind: OperandKind.Expr, value: yes };
      alternate = { isConditionalOperand: true, kind: OperandKind.Expr, value: no };
      parent = exprAstParent(e);
    } else {
      return;
    }
  } else {
    const ty = conditional.value;
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Cond) {
      const { extends_, yes, no } = kind;
      test = { isConditionalOperand: true, kind: OperandKind.Type, value: extends_ };
      consequent = { isConditionalOperand: true, kind: OperandKind.Type, value: yes };
      alternate = { isConditionalOperand: true, kind: OperandKind.Type, value: no };
      parent = typeNodeAstParent(ty);
    } else {
      return;
    }
  }
  const test2 = test;
  const consequent2 = consequent;
  const alternate2 = alternate;
  const isTsConditional = conditional.kind === ConditionalLikeKind.TSConditionalType;
  let isParentTernary: boolean;
  let isInTest: boolean;
  let isInAlternate: boolean;
  if (conditional.kind === ConditionalLikeKind.ConditionalExpression && parent.kind === AstNodesKind.ConditionalExpression) {
    const e = conditional.value;
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Cond) {
      const { test, no } = kind;
      isParentTernary = true;
      isInTest = test.eq2(e);
      isInAlternate = no.eq2(e);
    } else {
      isParentTernary = false;
      isInTest = false;
      isInAlternate = false;
    }
  } else if (conditional.kind === ConditionalLikeKind.TSConditionalType && parent.kind === AstNodesKind.TSConditionalType) {
    const ty = conditional.value;
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === TypeKindTag.Cond) {
      const { check_, extends_, no } = kind;
      isParentTernary = true;
      isInTest = check_.eq(ty) || extends_.eq(ty);
      isInAlternate = no.eq(ty);
    } else {
      isParentTernary = false;
      isInTest = false;
      isInAlternate = false;
    }
  } else {
    isParentTernary = false;
    isInTest = false;
    isInAlternate = false;
  }
  const isParentTernary2 = isParentTernary;
  const isConsequentTernary = operandIsConditional(consequent2);
  const isAlternateTernary = operandIsConditional(alternate2);
  const isInChain = isAlternateTernary || isInAlternate;
  const useTabs = indentStyleIsTab(f.options().indentStyle);
  const indentWidth = f.options().indentWidth;
  const isBigTabs = indentWidth > 2 || useTabs;
  const isOnSameLineAsReturn =
    (parent.kind === AstNodesKind.ReturnStatement || parent.kind === AstNodesKind.ThrowStatement) &&
    !isConsequentTernary &&
    !isAlternateTernary;
  const isInJsx =
    conditional.kind === ConditionalLikeKind.ConditionalExpression &&
    firstNonConditionalParent(conditional.value).kind === AstNodesKind.JSXExpressionContainer &&
    astNodesParent(parent).kind !== AstNodesKind.JSXAttribute;
  const conditionalShouldExtraIndent =
    conditional.kind === ConditionalLikeKind.ConditionalExpression && shouldExtraIndent(conditional.value);
  // So that what follows comes right after the `)`: `(a ? b : c\n).d`
  let holds = !isTsConditional;
  if (holds) {
    if (parent.kind === AstNodesKind.StaticMemberExpression || parent.kind === AstNodesKind.PrivateFieldExpression) {
      holds = true;
    } else if (parent.kind === AstNodesKind.BinaryExpression) {
      const binary = parent.value;
      // It's the left side.
      const operator = binary.binaryOp();
      holds = operator !== null && isAngularPipe(operator, f);
    } else {
      holds = false;
    }
  }
  const breakClosingParen = holds;
  const breakTsClosingParen = conditional.kind === ConditionalLikeKind.TSConditionalType && needsParentheses(conditional.value, f);
  // A chain breaks as a whole.
  const shouldBreak = isConsequentTernary || isAlternateTernary || hasMultilineBlockComments(conditional, f);
  // So that a short consequent isn't pushed to the next line:
  //
  //   const result = foo != null ? foo : (
  //     some + long + expression
  //   );
  let holds2: boolean = !isInChain && !isParentTernary2;
  if (holds2) {
    if (test2.kind === OperandKind.Expr && consequent2.kind === OperandKind.Expr && isInJsx) {
      const consequent = consequent2.value;
      if (consequent.kind().kind === ExprKindTag.Null) holds2 = true;
      else holds2 = false;
    } else if (test2.kind === OperandKind.Expr && consequent2.kind === OperandKind.Expr) {
      const test = test2.value;
      const consequent = consequent2.value;
      holds2 = isShortArgument(consequent, Math.trunc(f.options().lineWidth / 4), f) && isSimpleExpressionByNodeCount(test, 3, f);
    } else {
      holds2 = false;
    }
  }
  const tryToParenthesizeAlternate = holds2;
  const holds3 =
    isInChain ||
    (isTsConditional && !isParentTernary2) ||
    (isParentTernary2 && test2.kind === OperandKind.Expr && isSimpleExpressionByNodeCount(test2.value, 1, f));
  const shouldGroupTestAndConsequent = holds3 || tryToParenthesizeAlternate;
  // Prettier's `alternateComments`: they go on their own lines before the `:`. Prettier also prints the test's
  // dangling comments here, a second time: `f(/* comment */) ? a : b`.
  const isQuiet = f.isQuiet();
  let commentsBeforeColon: CommentList;
  if (isQuiet) {
    commentsBeforeColon = CommentList.empty();
  } else if (!isQuiet && conditional.kind === ConditionalLikeKind.ConditionalExpression) {
    const e = conditional.value;
    commentsBeforeColon = f.comments().ofNode(exprAsAstNodes(e)).dangling;
  } else {
    if (!(!isQuiet && conditional.kind === ConditionalLikeKind.TSConditionalType)) unreachable();
    const ty = conditional.value;
    commentsBeforeColon = f.comments().ofNode(typeNodeAsAstNodes(ty)).dangling;
  }
  const commentsBeforeColon2 = commentsBeforeColon;
  const testId = f.groupId("test");
  const testAndConsequentId = f.groupId("test-and-consequent");
  const formatTestWithQuestionMark = (f2: Pinned<IrFormatterFormatter>): void => {
    const formatTest = (f3: Pinned<IrFormatterFormatter>): void => {
      if (conditional.kind === ConditionalLikeKind.ConditionalExpression) {
        const e = conditional.value;
        const isConditional2 = operandIsConditional(test2);
        if (parenthesisBeforeNeedsSemicolon(e, f3)) ifGroupBreaks(";").fmt(f3);
        write(f3, new WrapInParens<Operand>(test2), isConditional2 ? expandParent() : null);
        return;
      }
      const kind = conditional.value.kind();
      if (kind.kind !== TypeKindTag.Cond) return;
      const { check_, extends_ } = kind;
      write(f3, check_, space(), "extends", space());
      const kind2 = extends_.kind();
      if (kind2.kind === TypeKindTag.Cond || kind2.kind === TypeKindTag.Mapped) {
        typeNodeFmt(extends_, f3);
        return;
      }
      group(new WrapInParens<TypeNode>(extends_)).fmt(f3);
    };
    inGroup(
      f2,
      () => {
        formatTest(f2);
        write(f2, space(), "?");
      },
      testId,
    );
  };
  const formatConsequent = (f2: Pinned<IrFormatterFormatter>): void => {
    const isOnItsOwnLine =
      isConsequentTernary ||
      (isInJsx &&
        (isParentTernary2 || isInChain || (consequent2.kind === OperandKind.Expr && consequent2.value.kind().kind === ExprKindTag.Jsx)));
    const line = isOnItsOwnLine ? hardLineBreak() : softLineBreakOrSpace();
    buildersIndent<[Line, Operand]>([line, consequent2]).fmt(f2);
  };
  const formatTestAndConsequent = (f2: Pinned<IrFormatterFormatter>): void => {
    if (!shouldGroupTestAndConsequent) {
      formatTestWithQuestionMark(f2);
      formatConsequent(f2);
      return;
    }
    const content = (f3: Pinned<IrFormatterFormatter>): void => {
      formatTestWithQuestionMark(f3);
      if (isInChain) {
        formatConsequent(f3);
        return;
      }
      // If the test breaks, so does the consequent.
      const consequent = new Interned(f3.internWith(formatConsequent));
      write(f3, ifGroupBreaks(consequent).withWithGroupId(testId), ifGroupFitsOnLine(group(consequent)).withWithGroupId(testId));
    };
    inGroup(f2, content, testAndConsequentId);
  };
  const formatAlternate = (f2: Pinned<IrFormatterFormatter>): void => {
    if (!tryToParenthesizeAlternate) {
      operandFmt(alternate2, f2);
      return;
    }
    const alternate = new Interned(f2.intern(alternate2));
    write(
      f2,
      ifGroupBreaks(alternate).withWithGroupId(testAndConsequentId),
      ifGroupFitsOnLine(dedent(new WrapInParens<Interned>(alternate))).withWithGroupId(testAndConsequentId),
    );
  };
  // Lines the alternate up with the consequent, which is indented.
  const fillTab = (f2: Pinned<IrFormatterFormatter>): void => {
    if (useTabs) {
      buildersText(letters("\t")).fmt(f2);
      // A width that's too long for a text is also too long for the consequent's indentation, which the printer
      // rejects.
      return;
    }
    if (!useTabs && isTooLong(indentWidth)) return;
    buildersText(repeat(letters(" "), Math.max(indentWidth - 1, 0)).bytes()).fmt(f2);
  };
  const formatParts = (f2: Pinned<IrFormatterFormatter>): void => {
    formatTestAndConsequent(f2);
    if (!commentsBeforeColon2.isEmpty()) {
      const comments: FormatDanglingComments = {
        isFormatDanglingComments: true,
        kind: FormatDanglingCommentsKind.Comments,
        comments: commentsBeforeColon2,
        indent: DanglingIndentMode.None,
      };
      write(f2, buildersIndent<[Line, FormatDanglingComments]>([hardLineBreak(), comments]), hardLineBreak());
    } else if (isAlternateTernary) {
      hardLineBreak().fmt(f2);
    } else if (tryToParenthesizeAlternate) {
      write(
        f2,
        ifGroupBreaks(softLineBreakOrSpace()).withWithGroupId(testAndConsequentId),
        ifGroupFitsOnLine(space()).withWithGroupId(testAndConsequentId),
      );
    } else {
      softLineBreakOrSpace().fmt(f2);
    }
    write(f2, ":");
    if (isAlternateTernary || !isBigTabs) {
      space().fmt(f2);
    } else if (shouldGroupTestAndConsequent) {
      const ifItFits = (f3: Pinned<IrFormatterFormatter>): void => {
        if (isInChain || tryToParenthesizeAlternate) {
          space().fmt(f3);
          return;
        }
        inIfGroupBreaks(f3, fillTab);
        write(f3, ifGroupFitsOnLine(space()));
      };
      inIfGroupBreaks(f2, fillTab, testAndConsequentId);
      inIfGroupFits(f2, ifItFits, testAndConsequentId);
    } else {
      inIfGroupBreaks(f2, fillTab);
      write(f2, ifGroupFitsOnLine(space()));
    }
    if (isAlternateTernary) {
      formatAlternate(f2);
    } else {
      let line: Line | null;
      if (isInJsx && !tryToParenthesizeAlternate) {
        if (conditional.kind === ConditionalLikeKind.ConditionalExpression && isFollowedByLineBreak(conditional.value)) {
          // Prettier prints both line breaks, which makes an empty line.
          line = softEmptyLine();
        } else {
          line = softLineBreak();
        }
      } else {
        line = null;
      }
      const part1 = line;
      inGroup(f2, () => {
        inIndent(f2, formatAlternate);
        write(f2, part1);
      });
    }
    write(f2, breakClosingParen && !conditionalShouldExtraIndent ? softLineBreak() : null, shouldBreak ? expandParent() : null);
  };
  if (isOnSameLineAsReturn) {
    inGroup(f, () => {
      inIndent(f, formatParts);
    });
    return;
  }
  if (conditionalShouldExtraIndent || (isTsConditional && isInTest)) {
    inGroup(f, () => {
      inIndent(f, () => {
        write(f, softLineBreak());
        formatParts(f);
      });
      write(f, breakTsClosingParen ? softLineBreak() : null);
    });
    return;
  }
  if (!isParentTernary2 || isInTest) {
    inGroup(f, formatParts);
    return;
  }
  formatParts(f);
}

/** The parent of the outermost conditional that has `e` as a consequent or alternate, directly or nested. */
function firstNonConditionalParent(e: Expr): AstNodes {
  let previous = e;
  let current = exprAstParent(e);
  for (;;) {
    const astNodes = current;
    if (astNodes.kind !== AstNodesKind.ConditionalExpression) break;
    const conditional = astNodes.value;
    if (exprTest(conditional)?.eq2(previous) === true) break;
    previous = conditional;
    current = astNodesParent(current);
  }
  return current;
}

/**
 * True if a line break is printed right after `e`, which is in JSX: `e` ends a conditional's consequent or an
 * attribute's value.
 */
function isFollowedByLineBreak(e: Expr): boolean {
  let last = e;
  let parent = exprAstParent(e);
  for (;;) {
    const astNodes = parent;
    if (astNodes.kind !== AstNodesKind.ConditionalExpression) break;
    const conditional = astNodes.value;
    if (exprAlternate(conditional)?.eq2(last) !== true) return exprTest(conditional)?.eq2(last) !== true;
    last = conditional;
    parent = astNodesParent(parent);
  }
  return parent.kind === AstNodesKind.JSXExpressionContainer && astNodesParent(parent).kind === AstNodesKind.JSXAttribute;
}

/**
 * Prettier's `isSimpleExpressionByNodeCount`: true if `e` has at most `max` nodes, counting only those that are the
 * value of an ESTree node's property. Nodes in a list, like a call's arguments, don't count.
 */
function isSimpleExpressionByNodeCount(e: Expr, max: u32, f: Pinned<IrFormatterFormatter>): boolean {
  return innerNodeCount(e, max, f.context.hasBabelTree) <= max;
}

/**
 * The count can stop at anything above `max`. Babel, which Prettier uses to parse JavaScript, has no `ChainExpression`
 * and wraps a name in a `PrivateName`.
 */
function innerNodeCount(e: Expr, max: u32, isJavascript: boolean): u32 {
  const privateName = bitOf(isJavascript);
  const kind = e.kind();
  let count: u32;
  matched: {
    let call: Call;
    let expr: Expr;
    let ty: TypeNode;
    arm2: {
      switch (kind.kind) {
        case ExprKindTag.Missing:
        case ExprKindTag.Ident:
        case ExprKindTag.This:
        case ExprKindTag.Super:
        case ExprKindTag.Null:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Number:
        case ExprKindTag.String:
        case ExprKindTag.BigInt:
        case ExprKindTag.Regex:
        case ExprKindTag.Template:
        case ExprKindTag.Array:
        case ExprKindTag.Object:
          count = 0;
          break matched;
        case ExprKindTag.Binary: {
          if (kind.op === BinOp.Comma) {
            count = 0;
            break matched;
          }
          const { left, right } = kind;
          const count2 = 0 as u32;
          const count3 = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(left, (max - count2) >>> 0, isJavascript)) >>> 0;
          count = count3 > max ? count3 : (((count3 + 1) >>> 0) + innerNodeCount(right, (max - count3) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.PrivateIdentifier:
          count = privateName;
          break matched;
        case ExprKindTag.ImportMeta:
        case ExprKindTag.NewTarget:
          count = 2;
          break matched;
        case ExprKindTag.Dot: {
          const obj = kind.obj;
          const count2 = 1 + (startsWithText(kind.name.bytes(), "#") ? privateName : 0);
          count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(obj, (max - count2) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.Index: {
          const { obj, index } = kind;
          const count2 = 0 as u32;
          const count3 = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(obj, (max - count2) >>> 0, isJavascript)) >>> 0;
          count = count3 > max ? count3 : (((count3 + 1) >>> 0) + innerNodeCount(index, (max - count3) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.Call:
          call = kind.value;
          break;
        case ExprKindTag.New:
          call = kind.value;
          break;
        case ExprKindTag.TaggedTemplate: {
          const call = kind.value;
          // The template is a node.
          const e = call.callee();
          const count2 = 1 + bitOf(!call.typeArgs().isEmpty(TypeNode));
          count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(e, (max - count2) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.Unary: {
          const operand = kind.operand;
          const count2 = 0 as u32;
          count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(operand, (max - count2) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.Await: {
          const operand = kind.value;
          const count2 = 0 as u32;
          count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(operand, (max - count2) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.Spread: {
          const operand = kind.value;
          const count2 = 0 as u32;
          count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(operand, (max - count2) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.Yield: {
          const value = kind.value;
          if (value !== null) {
            const count2 = 0 as u32;
            count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(value, (max - count2) >>> 0, isJavascript)) >>> 0;
          } else {
            count = 0;
          }
          break matched;
        }
        case ExprKindTag.Assign: {
          const { target, value } = kind;
          const count2 = 0 as u32;
          const count3 = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(target, (max - count2) >>> 0, isJavascript)) >>> 0;
          count = count3 > max ? count3 : (((count3 + 1) >>> 0) + innerNodeCount(value, (max - count3) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.Cond: {
          const { test, yes, no } = kind;
          const count2 = 0 as u32;
          const count3 = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(test, (max - count2) >>> 0, isJavascript)) >>> 0;
          const count4 = count3 > max ? count3 : (((count3 + 1) >>> 0) + innerNodeCount(yes, (max - count3) >>> 0, isJavascript)) >>> 0;
          count = count4 > max ? count4 : (((count4 + 1) >>> 0) + innerNodeCount(no, (max - count4) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.NonNull: {
          const expression = kind.value;
          const count2 = Math.max(e.nonNullCount() - 1, 0) >>> 0;
          count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(expression, (max - count2) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.As: {
          const { expr: expr2, ty: ty2 } = kind;
          expr = expr2;
          ty = ty2;
          break arm2;
        }
        case ExprKindTag.Satisfies: {
          const { expr: expr2, ty: ty2 } = kind;
          expr = expr2;
          ty = ty2;
          break arm2;
        }
        case ExprKindTag.AsConst: {
          const expr = kind.value;
          // `const` is a `TSTypeReference` with a name.
          const count2 = 2 as u32;
          count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(expr, (max - count2) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.Instantiation: {
          const expr = kind.expr;
          const count2 = 1 as u32;
          count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(expr, (max - count2) >>> 0, isJavascript)) >>> 0;
          break matched;
        }
        case ExprKindTag.ImportCall: {
          const args = kind.args;
          let sum: u32 = 0;
          for (const arg of args.each(Expr)) {
            sum = sum > max ? sum : (((sum + 1) >>> 0) + innerNodeCount(arg, (max - sum) >>> 0, isJavascript)) >>> 0;
          }
          count = sum;
          break matched;
        }
        case ExprKindTag.Fn: {
          const func = kind.value;
          const x = bitOf(func.getName() !== null) + bitOf(!func.typeParams().isEmpty(TypeParam));
          const ty = func.returnType();
          const signature = (x + (ty !== null ? (2 + innerTypeNodeCount(ty)) >>> 0 : 0)) >>> 0;
          const body = func.body();
          if (body.kind === FnBodyKind.Expr) {
            const body2 = body.value;
            count =
              signature > max ? signature : (((signature + 1) >>> 0) + innerNodeCount(body2, (max - signature) >>> 0, isJavascript)) >>> 0;
          } else {
            count = (signature + 1) >>> 0;
          }
          break matched;
        }
        case ExprKindTag.Class: {
          const class_ = kind.value;
          // At least the body, or the opening element and its name.
          const x = 1 + bitOf(class_.getName() !== null);
          const extends2 = class_.extends();
          let x2: u32;
          if (extends2 !== null) {
            const count = 0 as u32;
            x2 = count > max ? count : (((count + 1) >>> 0) + innerNodeCount(extends2, (max - count) >>> 0, isJavascript)) >>> 0;
          } else {
            x2 = 0;
          }
          count = (x + x2) >>> 0;
          break matched;
        }
        case ExprKindTag.Jsx:
          count = 2;
          break matched;
      }
      const callE = call.callee();
      const isEmpty = bitOf(!call.typeArgs().isEmpty(TypeNode));
      count = isEmpty > max ? isEmpty : (((isEmpty + 1) >>> 0) + innerNodeCount(callE, (max - isEmpty) >>> 0, isJavascript)) >>> 0;
      break matched;
    }
    const count2 = (1 + innerTypeNodeCount(ty)) >>> 0;
    count = count2 > max ? count2 : (((count2 + 1) >>> 0) + innerNodeCount(expr, (max - count2) >>> 0, isJavascript)) >>> 0;
  }
  if (!isJavascript && e.isChainRoot()) return (count + 1) >>> 0;
  return count;
}

/** The same for a type. Anything but the simplest types counts as many nodes. */
function innerTypeNodeCount(ty: TypeNode): u32 {
  let arrays: u32 = 0;
  for (;;) {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Array) break;
    const element = kind.value;
    const next = saturatingAddU32(arrays, 1);
    ty = element;
    arrays = next;
  }
  const kind = ty.kind();
  let x2: u32;
  switch (kind.kind) {
    case TypeKindTag.Keyword:
      x2 = 0;
      break;
    case TypeKindTag.StringLit:
    case TypeKindTag.BoolLit:
      x2 = 1;
      break;
    case TypeKindTag.Ref: {
      const { name, args } = kind;
      x2 = (Math.max((Math.imul(2, name.len() >>> 0) >>> 0) - 1, 0) + bitOf(!args.isEmpty(TypeNode))) >>> 0;
      break;
    }
    default:
      x2 = 4;
  }
  return saturatingAddU32(arrays, x2);
}
