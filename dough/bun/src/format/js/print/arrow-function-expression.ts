"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref, isSomeAnd } from "../../../../rust/core.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { hasEmbedLabel as cssEmbedHasEmbedLabel } from "../../css/embed.ts";
import { hasEmbedLabel as graphqlEmbedHasEmbedLabel } from "../../graphql/embed.ts";
import { Label, label } from "../../html/in-js.ts";
import {
  type IfGroupBreaks,
  type Indent,
  type Line,
  group,
  hardLineBreak,
  ifGroupBreaks,
  ifGroupFitsOnLine,
  inGroup,
  inIndent,
  inIndentIfGroupBreaks,
  inSoftLineIndentOrSpace,
  indent,
  softLineBreak,
  softLineBreakOrSpace,
  space,
} from "../../ir/builders.ts";
import type { Interned } from "../../ir/element.ts";
import { FormatElementKind, type FormatFmt, type IrFormatterFormatter, formatterFmt_AstStmtStmt, write } from "../../ir/formatter.ts";
import {
  AstNodesKind,
  astNodesIsCallLikeCallee,
  astNodesSpan,
  exprAsAstNodes,
  exprAsChainElement,
  exprAstParent,
  funcAsAstNodes,
} from "../ast-nodes.ts";
import { Marker } from "../attach/index.ts";
import type { CommentList } from "../comments.ts";
import { exprArrowFunction } from "../fields.ts";
import { ExprOptionsKind, FormatTypeAnnotation, exprFmt, writeExpression } from "../format.ts";
import { danglingCommentsWithMarker } from "./class.ts";
import { FormatContentWithCacheMode, FormatContentWithCacheMode2, FormatFunctionBody, inCache } from "./function.ts";
import { FormatFormalParameters, hasOnlySimpleParameters } from "./parameters.ts";
import { typeParameters } from "./type-parameters.ts";
import { sourceTextContainsNewline, sourceTextHasLineTerminatorBefore } from "../source-text.ts";
import {
  type FormatLeadingComments,
  type FormatTrailingComments,
  asLeadingComments,
  asTrailingComments,
  commentsStayBetweenHeadAndBody,
  formatTrailingCommentsFmt,
  trailingComments,
} from "../trivia.ts";
import { AssignmentLikeLayout } from "../utils/assignment-like.ts";
import { ExpressionLeftSide } from "../utils/expression.ts";
import { FormatSuppressedNode } from "../utils/suppressed.ts";
import { castParentheses, hasLeadingOwnLineComment, isCastTarget, isCastTargetThatHidesItsKind } from "../utils/typecast.ts";
import { hasEmbedLabel as markdownEmbedHasEmbedLabel } from "../../markdown/embed.ts";
import { FormatTrailingCommas, flavorIsOxfmt } from "../../options.ts";
import { FnBodyKind, type Func, Param, TypeParam } from "../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag, type Template } from "../../../lint/ast/expr.ts";
import type { Iter } from "../../../lint/ast/index.ts";
import { nodeAsExpr } from "../../../lint/ast/node.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { Span } from "../../../lint/span.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";

export class FormatJsArrowFunctionExpressionOptions implements Value {
  constructor(
    readonly assignmentLayout: AssignmentLikeLayout | null,
    readonly callArgumentLayout: GroupedCallArgumentLayout | null,
    /** Controls whether the formatted output is cached so it can be written again. */
    readonly cacheMode: FunctionCacheMode,
  ) {}

  static default(): FormatJsArrowFunctionExpressionOptions {
    return new FormatJsArrowFunctionExpressionOptions(null, null, FunctionCacheMode.NoCache);
  }
}

/**
 * The call argument that's hugged: printed right after the `(` or right before the `)`, while the others stay on one
 * line.
 */
export const enum GroupedCallArgumentLayout {
  GroupedFirstArgument,
  GroupedLastArgument,
}

export function groupedCallArgumentLayoutIsGroupedFirst(self: GroupedCallArgumentLayout): boolean {
  "use inline";
  if (self === GroupedCallArgumentLayout.GroupedFirstArgument) return true;
  return false;
}

export function groupedCallArgumentLayoutIsGroupedLast(self: GroupedCallArgumentLayout): boolean {
  "use inline";
  if (self === GroupedCallArgumentLayout.GroupedLastArgument) return true;
  return false;
}

export const enum FunctionCacheMode {
  NoCache,
  /** Caches the formatted output, and reuses cached output if there is any. */
  Cache,
}

/** Returns the body if it's an expression. */
function getExpression(arrow: Func): Expr | null {
  "use inline";
  const body = arrow.body();
  if (body.kind === FnBodyKind.Expr) return body.value;
  return null;
}

function isSequence(e: Expr): boolean {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) return true;
  return false;
}

/**
 * Returns the arrow function that's the body of `arrow`. For Prettier, one inside type cast parentheses is a
 * `ParenthesizedExpression` instead: `() => /** @type {T} * / ((a) => a)`
 */
function nextInChain(arrow: Func, f: Pinned<IrFormatterFormatter>): Func | null {
  const expression = getExpression(arrow);
  const exprExpr = expression !== null && !isCastTargetThatHidesItsKind(expression, f) ? expression : null;
  return exprExpr !== null ? exprArrowFunction(exprExpr) : null;
}

/**
 * `f(a, b =>⏎ // comment⏎ c ? d : e)`: for oxfmt the line with the `=>` counts as one column longer than it looks, as
 * if a space followed it.
 */
function countsSpaceBeforeCommentedConditional(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * `a => b => (c ? d : e)`: for oxfmt the conditional expression goes on the next line, without the parentheses, if the
 * chain doesn't fit on its line. For Prettier it's a separate group after a space, and that space counts, so a line
 * that the `=>` fills to the last column is too long.
 */
function conditionalBodyBreaksWithTheChain(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * ```ts
 * return (                   return (
 *   a: A,                        a: A,
 *   b: B,                        b: B,
 * ) =>                         ) =>
 *   (c) => {};                 (c) => {};
 * ```
 *
 * oxfmt is on the left and Prettier on the right. oxfmt does this wherever the chain is, not only when it's an
 * argument or an operand.
 */
function firstSignatureStartsWhereChainStarts(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * `((a) /* comment * / => (b) =>⏎c⏎)()` for Prettier, for which any comment of the first arrow function counts.
 * `(⏎(a) /* comment * / => (b) =>⏎c⏎)()` for oxfmt, for which `a /* comment * / = (b) => (c) => d` doesn't count either.
 */
function onlyCommentDirectlyBeforeChainReplacesLineBreak(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** Prettier's `printArrowFunction`. `e` is `arrow`'s expression. */
export function writeArrowFunctionExpression(
  e: Expr,
  arrow: Func,
  options: FormatJsArrowFunctionExpressionOptions,
  f: Pinned<IrFormatterFormatter>,
): void {
  writeArrow(e, arrow, options, false, f);
}

/** `isNested` means `arrow` is the body of an arrow function that's the expanded last argument of a call. */
function writeArrow(
  e: Expr,
  arrow: Func,
  options: FormatJsArrowFunctionExpressionOptions,
  isNested: boolean,
  f: Pinned<IrFormatterFormatter>,
): void {
  const expandLastArg = options.callArgumentLayout === GroupedCallArgumentLayout.GroupedLastArgument;
  // A chain of arrow functions, each the body of the previous one, breaks after each `=>`:
  //
  //     const x =
  //       (a): string =>
  //       (b) =>
  //       (c) =>
  //         d;
  const shouldPrintAsChain = !expandLastArg && nextInChain(arrow, f) !== null;
  let tail = arrow;
  let shouldBreakChain: boolean = false;
  if (shouldPrintAsChain) {
    for (;;) {
      shouldBreakChain = shouldBreakChain || hasComplexSignature(tail);
      const next = nextInChain(tail, f);
      if (next !== null) tail = next as Func;
      else break;
    }
  }
  const hasOwnLineComment = bodyHasLeadingOwnLineComment(tail, f);
  const isBlockAfterComments =
    hasOwnLineComment &&
    options.callArgumentLayout !== null &&
    !isNested &&
    getExpression(tail) === null &&
    blockOfGroupedArgumentStaysAfterArrow(f);
  const hasOwnLineComment2 = hasOwnLineComment && !isBlockAfterComments;
  // In that case the body is a `ParenthesizedExpression` for Prettier, no matter what's inside.
  const expression = getExpression(tail);
  const isBodyTypeCast = expression !== null && isCastTarget(expression, f);
  const addParensIfNotBreak = !isBodyTypeCast && shouldAddParensIfNotBreak(tail);
  let holds: boolean = !hasOwnLineComment2 && !isBodyTypeCast;
  if (holds) {
    const body = getExpression(tail);
    holds = body === null || isSequence(body) || mayBreakAfterShortPrefix(body, f) || (!shouldBreakChain && addParensIfNotBreak);
  }
  const isBodyOnSameLine = holds || (addParensIfNotBreak && expandLastArg && countsSpaceBeforeCommentedConditional(f));
  const breaksWithChain = shouldPrintAsChain && isBodyOnSameLine && addParensIfNotBreak && conditionalBodyBreaksWithTheChain(f);
  const formatBody = new FormatArrowBody(tail, options, hasOwnLineComment2);
  // Prettier's `bodyComments`: the trailing comments of the arrow functions after the first in a chain.
  const formatBodyComments = (f2: Pinned<IrFormatterFormatter>): void => {
    if (shouldPrintAsChain && !f2.isQuiet()) {
      writeTrailingCommentsOfChain(arrow, options.cacheMode, f2);
      return;
    }
  };
  // Prettier's `printArrowFunctionBody`.
  const formatBody2 = (f2: Pinned<IrFormatterFormatter>): void => {
    if (isBodyOnSameLine && !addParensIfNotBreak) {
      if (isBlockAfterComments && writeCommentsOnLineOfArrowForOxfmt(tail, options.cacheMode, f2)) hardLineBreak().fmt(f2);
      write(f2, space(), formatBody);
      formatBodyComments(f2);
      return;
    }
    const trailingComma = expandLastArg ? FormatTrailingCommas.All : null;
    // The `)` of the call, or the `}` in JSX, goes on its own line if the body does.
    const shouldAddSoftLine =
      (expandLastArg || exprAstParent(e).kind === AstNodesKind.JSXExpressionContainer) && !f2.comments().hasComments(funcAsAstNodes(arrow));
    const trailingLine = shouldAddSoftLine ? softLineBreak() : null;
    if (breaksWithChain) {
      inSoftLineIndentOrSpace(f2, () => {
        write(f2, ifGroupFitsOnLine("("), formatBody, ifGroupFitsOnLine(")"));
        formatBodyComments(f2);
      });
      write(f2, trailingComma, trailingLine);
      return;
    }
    if (isBodyOnSameLine) {
      write(f2, space(), new FormatConditionalBody(formatBody, trailingComma, trailingLine));
      formatBodyComments(f2);
      return;
    }
    if (!shouldPrintAsChain) writeCommentsOnLineOfArrowForOxfmt(tail, options.cacheMode, f2);
    inSoftLineIndentOrSpace(f2, () => {
      write(f2, formatBody);
      formatBodyComments(f2);
    });
    write(f2, trailingComma, trailingLine);
  };
  if (!shouldPrintAsChain) {
    write(f, FormatSignature.new(arrow, options, isNested), space(), "=>");
    if (isBodyOnSameLine && !addParensIfNotBreak) {
      formatBody2(f);
      return;
    }
    inGroup(f, formatBody2);
    return;
  }
  // `(() => () => a)()`: as a callee, the chain breaks onto its own lines, to show that it's the result that gets
  // called.
  const parent = exprAstParent(e);
  const isCallee = astNodesIsCallLikeCallee(parent, e);
  // As a callee or on the right of an assignment, all signatures are indented by one level.
  const shouldIndentSignatures = isCallee || options.assignmentLayout !== null;
  // Prettier checks `CommentCheckFlags.Leading & CommentCheckFlags.Line`, which evaluates to no flags at all.
  const onlyCommentDirectlyBeforeChainReplacesLineBreak2 = onlyCommentDirectlyBeforeChainReplacesLineBreak(f);
  const followsComment = onlyCommentDirectlyBeforeChainReplacesLineBreak2
    ? isSomeAnd(f.comments().ofNode(funcAsAstNodes(arrow)).leading.last(), ofNode => ofNode.nextTokenStart() >= e.outerSpan().start)
    : f.comments().hasComments(funcAsAstNodes(arrow));
  const shouldPrintSoftLine =
    shouldIndentSignatures && options.assignmentLayout !== AssignmentLikeLayout.BreakAfterOperator && !followsComment;
  const shouldBreakSignatures =
    options.assignmentLayout === AssignmentLikeLayout.ChainTailArrowFunction || (isCallee && (!isBodyOnSameLine || breaksWithChain));
  // As an argument or an operand, the first signature starts where the chain starts.
  let firstSignatureStartsWhereChainStarts2 = !firstSignatureStartsWhereChainStarts(f);
  if (firstSignatureStartsWhereChainStarts2) {
    let holds: boolean;
    switch (parent.kind) {
      case AstNodesKind.CallExpression:
      case AstNodesKind.NewExpression:
      case AstNodesKind.ImportExpression:
      case AstNodesKind.BinaryExpression:
      case AstNodesKind.LogicalExpression:
        holds = true;
        break;
      default:
        holds = false;
    }
    firstSignatureStartsWhereChainStarts2 = !holds;
  }
  const isFirstIndented = firstSignatureStartsWhereChainStarts2;
  // Prettier's `printArrowFunctionSignatures`.
  const formatRest = (f2: Pinned<IrFormatterFormatter>): void => {
    let current = arrow;
    for (;;) {
      const next = nextInChain(current, f2);
      if (!(next !== null && !current.eq(tail))) break;
      write(f2, space(), "=>", softLineBreakOrSpace());
      writeLeadingCommentsOfArrow(next, options.cacheMode, f2);
      FormatSignature.new(next, options, false).fmt(f2);
      current = next as Func;
    }
  };
  const formatFirst = FormatSignature.new(arrow, options, false);
  const formatSignatures = (f2: Pinned<IrFormatterFormatter>): void => {
    // If the assignment has broken after the operator, Prettier breaks the line
    // once more. The empty text is what makes this line break count.
    if (shouldIndentSignatures) {
      inIndent(f2, () => {
        write(f2, shouldPrintSoftLine ? "" : null, shouldPrintSoftLine ? softLineBreak() : null);
        inGroup(
          f2,
          () => {
            write(f2, formatFirst);
            formatRest(f2);
          },
          null,
          shouldBreakChain,
        );
      });
      return;
    }
    if (isFirstIndented) {
      inGroup(
        f2,
        () => {
          inIndent(f2, () => {
            write(f2, formatFirst);
            formatRest(f2);
          });
        },
        null,
        shouldBreakChain,
      );
      return;
    }
    inGroup(
      f2,
      () => {
        write(f2, formatFirst);
        inIndent(f2, formatRest);
      },
      null,
      shouldBreakChain,
    );
  };
  // `(⏎// comment⏎(a) => (b) =>⏎c⏎⏎)()`: another line break follows if there are comments in the parentheses.
  // The empty text makes it count.
  const groupId = f.groupId("arrow-chain");
  const groupBreaks = ifGroupBreaks<[Line, string]>([softLineBreak(), ""]).withWithGroupId(groupId);
  inGroup(f, () => {
    inGroup(f, formatSignatures, groupId, shouldBreakSignatures);
    write(f, space(), "=>");
    inIndentIfGroupBreaks(f, formatBody2, groupId);
    write(f, isCallee ? groupBreaks : null);
  });
}

/**
 * A conditional expression as the body gets parentheses, `a => (b ? c : d)`, so it isn't mistaken for
 * `a <= b ? c : d`. If it breaks, it goes on the next line without the parentheses.
 */
class FormatConditionalBody implements Value {
  constructor(
    readonly first: FormatArrowBody,
    readonly second: FormatTrailingCommas | null,
    readonly third: Line | null,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    group<[IfGroupBreaks<string>, Indent<[Line, FormatArrowBody]>, IfGroupBreaks<string>, FormatTrailingCommas | null, Line | null]>([
      ifGroupFitsOnLine("("),
      indent<[Line, FormatArrowBody]>([softLineBreak(), this.first]),
      ifGroupFitsOnLine(")"),
      this.second,
      this.third,
    ]).fmt(f);
  }
}

/**
 * True if the signature is too complex to share a line with others: it has type parameters, a destructuring, rest or
 * default parameter, or parameters and a return type.
 */
function hasComplexSignature(arrow: Func): boolean {
  if (!arrow.typeParams().isEmpty(TypeParam) || !hasOnlySimpleParameters(arrow, true)) return true;
  if (arrow.returnType() === null) return false;
  arrow.thisParam();
  const iterator = arrow.params().intoIter();
  const thisParam = arrow.thisParam();
  const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const arrowIterator: Pinned<Iter<Param>> = arrow.params().intoIter();
  let found: Param | null = null;
  outer: {
    for (const param of params) {
      found = param;
      break outer;
    }
    for (let next: Param | null = arrowIterator.next(Param); next !== null; next = arrowIterator.next(Param)) {
      found = next;
      break outer;
    }
  }
  return found !== null;
}

/** Prettier's `hasLeadingOwnLineComment` for the body of `arrow`: the body goes on the next line, after the comment. */
function bodyHasLeadingOwnLineComment(arrow: Func, f: Pinned<IrFormatterFormatter>): boolean {
  const body = arrow.body();
  if (f.isQuiet()) return false;
  if (body.kind === FnBodyKind.Expr) {
    const body2 = body.value;
    return hasLeadingOwnLineComment(body2, f);
  }
  // `() =>⏎/* comment */ {}` stays as it is for oxfmt. See `writeSpaceBeforeBody`.
  const keepsLineBreakBefore = commentsStayBetweenHeadAndBody(f);
  const iterator = pinned(f.comments().ofNode({ kind: AstNodesKind.FunctionBody, value: arrow }).leading.iter());
  let found: boolean = false;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (comment.hasNewlineAfter() || (keepsLineBreakBefore && comment.hasNewlineBefore())) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Prettier's `mayBreakAfterShortPrefix`: an array, an object, an arrow function, JSX and a
 * template have their own way to break, so they start right after the `=>`.
 */
function mayBreakAfterShortPrefix(body: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = body.kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
    case ExprKindTag.Object:
    case ExprKindTag.Jsx:
      return true;
    case ExprKindTag.Fn:
      return kind.value.isArrow();
    case ExprKindTag.Template:
    case ExprKindTag.TaggedTemplate: {
      const html = label(body, f);
      return (
        html !== Label.EmbedWithoutHug &&
        (html !== null ||
          isMultilineAndStartsOnSameLine(body, f.sourceText()) ||
          cssEmbedHasEmbedLabel(body, f) ||
          graphqlEmbedHasEmbedLabel(body, f) ||
          markdownEmbedHasEmbedLabel(body, f))
      );
    }
    default:
      return false;
  }
}

/**
 * Writes the parameters and return type of a function that's hugged as an argument. Prettier uses `removeLines`, after
 * which the printer still chooses how to lay out a member chain or call arguments inside them, and breaks those if the
 * line is too long. oxfmt prints them on one line.
 */
export function writeSignatureWithoutLines(content: Interned, f: Pinned<IrFormatterFormatter>): void {
  if (flavorIsOxfmt(f.options().flavor)) {
    f.writeWithoutSoftLines(content);
    return;
  }
  f.writeWithLinesRemoved(content);
}

/**
 * True if `expression` is a template that has a line break in its text and starts on the same line as the token before
 * it.
 */
export function isMultilineTemplateStartingOnSameLine(expression: Expr, sourceText: Bytes): boolean {
  "use inline";
  const tag = expression.tag();
  return (tag === ExprTag.Template || tag === ExprTag.TaggedTemplate) && isMultilineAndStartsOnSameLine(expression, sourceText);
}

/** `expression` must be a template. */
function isMultilineAndStartsOnSameLine(expression: Expr, sourceText: Bytes): boolean {
  const kind = expression.kind();
  let template: Template;
  if (kind.kind === ExprKindTag.Template) {
    template = kind.value;
  } else if (kind.kind === ExprKindTag.TaggedTemplate) {
    const call = kind.value;
    const callTemplate = call.template();
    const exprKind = callTemplate !== null ? callTemplate.kind() : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Template) template = exprKind.value;
    else return false;
  } else {
    return false;
  }
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
  const from = ref.value[0];
  const end = ref.value[1];
  return (
    anyFrom(from, end, i => sourceTextContainsNewline(sourceText, template.quasiSpan(i))) &&
    !sourceTextHasLineTerminatorBefore(sourceText, expression.span().start)
  );
}

/**
 * Prettier's `shouldAddParensIfNotBreak`: `a => (b ? c : d)`, so it isn't mistaken for `a <= b ? c : d`. This doesn't
 * apply if the condition starts with something that gets parentheses anyway.
 */
function shouldAddParensIfNotBreak(arrow: Func): boolean {
  const expression = getExpression(arrow);
  if (expression === null) return false;
  return expression.kind().kind === ExprKindTag.Cond && ExpressionLeftSide.leftmost(expression).kind().kind !== ExprKindTag.Object;
}

/**
 * Writes `content`, which prints `comments`. A call argument can be formatted twice, but a comment can only be printed
 * once, so the output is cached under the first comment's span.
 */
function writeCommentsOnce<U extends FormatFmt>(
  comments: CommentList,
  content: U,
  cacheMode: FunctionCacheMode,
  f: Pinned<IrFormatterFormatter>,
): void {
  const first = comments.first();
  if (first !== null) FormatContentWithCacheMode2.new<U>(() => first.span(), content, cacheMode).fmt(f);
}

/**
 * For oxfmt a block's leading comments that are on the same line as the `=>` stay there. The block writes the others.
 * Returns true if the last of them ends the line.
 *
 * ```js
 * a = () => // comment
 *   {};
 * ```
 */
function writeCommentsOnLineOfArrowForOxfmt(arrow: Func, cacheMode: FunctionCacheMode, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet() || !commentsStayBetweenHeadAndBody(f) || arrow.body().kind !== FnBodyKind.Block) return false;
  const owned = f.comments().ofNode({ kind: AstNodesKind.FunctionBody, value: arrow });
  const leadingComments = owned.leading;
  const iterator = pinned(leadingComments.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasNewlineBefore()) break;
    count++;
  }
  const comments = leadingComments.slice(0, count);
  const content: FormatTrailingComments = asTrailingComments(comments);
  writeCommentsOnce<FormatTrailingComments>(comments, content, cacheMode, f);
  // `a(() => /* prettier-ignore */⏎{ b( ) })` is `a(() => /* prettier-ignore */ { b( ) })`
  const comment = comments.last();
  return comment !== null && (comment.isLine() || (comment.hasNewlineAfter() && !owned.isIgnored));
}

/** `arrow` is the body of another arrow function: `(a) => /* comment * / (b) => c` */
function writeLeadingCommentsOfArrow(arrow: Func, cacheMode: FunctionCacheMode, f: Pinned<IrFormatterFormatter>): void {
  if (f.isQuiet()) return;
  // `() => /** @type {A} */ (/** @type {B} */ ((a) => a))` is `() => /** @type {A} */ /** @type {B} */ (a) => a` for
  // oxfmt, which drops type cast parentheses here.
  for (const parenthesis of castParenthesesOfArrow(arrow, f).all()) {
    const comments = f.comments().ofCastParens(parenthesis.start).leading;
    const content: FormatLeadingComments = asLeadingComments(comments);
    writeCommentsOnce<FormatLeadingComments>(comments, content, cacheMode, f);
  }
  const comments = f.comments().ofNode(funcAsAstNodes(arrow)).leading;
  const content: FormatLeadingComments = asLeadingComments(comments);
  writeCommentsOnce<FormatLeadingComments>(comments, content, cacheMode, f);
}

/** `arrow` is the body of another arrow function: `(a) => ((b) => c /* comment * /)` */
function writeTrailingCommentsOfArrow(arrow: Func, cacheMode: FunctionCacheMode, f: Pinned<IrFormatterFormatter>): void {
  if (f.isQuiet()) return;
  const comments = f.comments().ofNode(funcAsAstNodes(arrow)).trailing;
  const content: FormatTrailingComments = asTrailingComments(comments);
  writeCommentsOnce<FormatTrailingComments>(comments, content, cacheMode, f);
  const all = castParenthesesOfArrow(arrow, f).all();
  for (let i = all.length - 1; i >= 0; i--) {
    const parenthesis = all[i];
    const comments = f.comments().ofCastParens(parenthesis.start).trailing;
    const content: FormatTrailingComments = asTrailingComments(comments);
    writeCommentsOnce<FormatTrailingComments>(comments, content, cacheMode, f);
  }
}

/** Returns the type cast parentheses around `arrow`, from the outside in. */
function castParenthesesOfArrow(arrow: Func, f: Pinned<IrFormatterFormatter>): Vec<Span> {
  const e = nodeAsExpr(arrow.owner());
  if (e !== null && isCastTarget(e, f)) return castParentheses(e, f);
  return new Vec<Span>(64);
}

/**
 * Writes the trailing comments of the arrow functions in the chain that starts with `head`, from the innermost to the
 * second. `head`'s own are written along with its expression.
 */
function writeTrailingCommentsOfChain(head: Func, cacheMode: FunctionCacheMode, f: Pinned<IrFormatterFormatter>): void {
  const chain = pinned(new Vec<Func>(64));
  let current = head;
  for (;;) {
    const next = nextInChain(current, f);
    if (next === null) break;
    chain.push(next);
    current = next;
  }
  const all = chain.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const arrow = all[i];
    writeTrailingCommentsOfArrow(arrow, cacheMode, f);
  }
}

/**
 * Prettier's `printArrowFunctionSignature`: `async`, the type parameters, the parameters, the
 * return type and the comments before the `=>`.
 */
class FormatSignature implements Value {
  constructor(
    readonly arrow: Func,
    readonly cacheMode: FunctionCacheMode,
    /**
     * In an expanded call argument the signature has no soft line breaks. For the argument itself, the arguments
     * printer has already removed them from the cached output.
     */
    readonly shouldRemoveSoftLines: boolean,
  ) {}

  static new(arrow: Func, options: FormatJsArrowFunctionExpressionOptions, shouldRemoveSoftLines: boolean): FormatSignature {
    return new FormatSignature(arrow, options.cacheMode, shouldRemoveSoftLines);
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const { arrow, cacheMode, shouldRemoveSoftLines } = this;
    const params = new FormatFormalParameters(arrow);
    const typeParams = typeParameters(arrow.typeParams(), { kind: NodeKind.Func, value: arrow });
    const returnType = arrow.returnType();
    const returnType2 = returnType !== null ? new FormatTypeAnnotation(returnType) : null;
    arrow.thisParam();
    const iterator = arrow.params().intoIter();
    const thisParam = arrow.thisParam();
    const params2: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const arrowIterator: Pinned<Iter<Param>> = arrow.params().intoIter();
    let found: Param | null = null;
    outer: {
      for (const item of params2) {
        found = item;
        break outer;
      }
      for (let next: Param | null = arrowIterator.next(Param); next !== null; next = arrowIterator.next(Param)) {
        found = next;
        break outer;
      }
    }
    const hasParameters = found !== null;
    // The part that loses its soft line breaks in an expanded argument is cached under the parameters' span.
    // Without parameters, that's only the return type.
    const fixed = (f2: Pinned<IrFormatterFormatter>): void => {
      if (!hasParameters) {
        const key = (): Span => Span.new(params.span().start, (params.span().start + 1) >>> 0);
        inCache(f2, f3 => write(f3, typeParams, params), key, cacheMode);
        return;
      }
    };
    const flattened = (f2: Pinned<IrFormatterFormatter>): void => {
      if (hasParameters && returnType2 !== null) {
        // The arguments printer checks whether the return type breaks.
        const key = (): Span => {
          const returnType = arrow.returnType();
          return returnType !== null ? returnType.span() : Span.default();
        };
        const returnType = FormatContentWithCacheMode.new(key, returnType2, cacheMode);
        write(f2, typeParams, params, returnType);
        return;
      }
      if (hasParameters && returnType2 === null) {
        write(f2, typeParams, params);
        return;
      }
      if (!hasParameters && returnType2 !== null) {
        formatterFmt_AstStmtStmt(returnType2, f2);
        return;
      }
      if (!hasParameters && returnType2 === null && cacheMode === FunctionCacheMode.Cache) {
        // The arguments printer expects a cache entry.
        f2.writeElement({ kind: FormatElementKind.Nop });
        return;
      }
    };
    const flattened2 = (f2: Pinned<IrFormatterFormatter>): void => inCache(f2, flattened, () => params.span(), cacheMode);
    const flattened3 = (f2: Pinned<IrFormatterFormatter>): void => {
      if (shouldRemoveSoftLines) {
        writeSignatureWithoutLines(f2.captureWith(flattened2), f2);
        return;
      }
      flattened2(f2);
    };
    inGroup(f, () => {
      write(f, arrow.isAsync() ? "async " : null);
      fixed(f);
      flattened3(f);
    });
    if (f.isQuiet()) return;
    // `(a) /* comment */ => b`. Prettier breaks the line between two such comments, which is a syntax error before
    // `=>`.
    const comments = danglingCommentsWithMarker(funcAsAstNodes(arrow), Marker.CommentBeforeArrow, f);
    const content: FormatTrailingComments = asTrailingComments(comments);
    writeCommentsOnce<FormatTrailingComments>(comments, content, cacheMode, f);
  }
}

/**
 * `a((b) => // comment⏎{ c; })` is `a((b) => // comment⏎{⏎  c;⏎});` for oxfmt. Anywhere else, as in
 * `a((b) => (c) => ..)`, the comment and the block are indented, on their own lines. Prettier moves the comment into
 * the block: `a((b) => {⏎  // comment⏎  c;⏎});`
 */
function blockOfGroupedArgumentStaysAfterArrow(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * `a((b) => /* prettier-ignore * / (c) => { d( ) })`: oxfmt formats `(c) => ..`, as both do in a chain that isn't the
 * last argument of a call.
 */
function arrowInArrowIsNeverIgnored(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** The body of a function that isn't an arrow function. */
export class FormatMaybeCachedFunctionBody implements Value {
  constructor(
    readonly func: Func,
    readonly mode: FunctionCacheMode,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const body = new FormatFunctionBody(this.func);
    FormatContentWithCacheMode.new(() => body.span(), body, this.mode).fmt(f);
  }
}

/** The body after the `=>`, with its leading comments. */
class FormatArrowBody implements Value {
  constructor(
    readonly arrow: Func,
    readonly options: FormatJsArrowFunctionExpressionOptions,
    /** See `hasLeadingOwnLineComment`. */
    readonly hasOwnLineComment: boolean,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const arrow = this.arrow;
    const cacheMode = this.options.cacheMode;
    // In the expanded last argument of a call. Anywhere else it's part of a chain.
    const body = arrow.body();
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      const next = nextInChain(arrow, f);
      if (next !== null) {
        // This bypasses `Expr`'s `Format` impl, which does the stack check.
        if (!f.context.hasStackLeft()) return;
        writeLeadingCommentsOfArrow(next, cacheMode, f);
        if (!f.isQuiet() && !arrowInArrowIsNeverIgnored(f) && f.comments().isIgnored(funcAsAstNodes(next))) {
          new FormatSuppressedNode(body2.span()).fmt(f);
        } else {
          writeArrow(body2, next, this.options, true, f);
        }
        writeTrailingCommentsOfArrow(next, cacheMode, f);
        return;
      }
    }
    const span = (): Span => astNodesSpan({ kind: AstNodesKind.FunctionBody, value: arrow });
    const content = (f2: Pinned<IrFormatterFormatter>): void => {
      const body = arrow.body();
      if (body.kind === FnBodyKind.Expr) {
        const body2 = body.value;
        writeExpressionBody(arrow, body2, this.hasOwnLineComment, f2);
        return;
      }
      new FormatFunctionBody(arrow).fmt(f2);
    };
    inCache(f, content, span, cacheMode);
  }
}

/**
 * `() =>⏎ /* comment * / (a, b)` for oxfmt, `() => /* comment * / (a, b)` for Prettier. For oxfmt a comment anywhere in
 * the arrow function before the sequence counts: `(/* comment * / a) =>⏎ (b, c)`.
 */
function sequenceAfterCommentsIsOnItsOwnLine(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `body` is `arrow`'s body. `isOnItsOwnLine` means a comment has already moved it off the line with the `=>`. */
function writeExpressionBody(arrow: Func, body: Expr, isOnItsOwnLine: boolean, f: Pinned<IrFormatterFormatter>): void {
  const sequence = isSequence(body) && !isCastTarget(body, f);
  if (!sequence) {
    exprFmt(body, f);
    return;
  }
  if (f.isQuiet()) {
    write(f, "(", body, ")");
    return;
  }
  // The comments go outside the parentheses.
  const owned = f.comments().ofNode(exprAsAstNodes(body));
  const content = (f2: Pinned<IrFormatterFormatter>): void => {
    write(f2, asLeadingComments(owned.leading), "(");
    if (owned.isIgnored as boolean) new FormatSuppressedNode(body.span()).fmt(f2);
    else writeExpression(body, { kind: ExprOptionsKind.None }, f2);
    write(f2, ")");
    // `((/* prettier-ignore */ a, b) /* comment */)`: the comment trails `b`, which is copied without it.
    if (owned.isIgnored) {
      const list = pinned(body.sequence());
      if (list.length > 0) {
        const last = list.room[list.length - 1];
        formatTrailingCommentsFmt(trailingComments(exprAsChainElement(last)), f2);
      }
    }
    formatTrailingCommentsFmt(asTrailingComments(owned.trailing), f2);
  };
  if (
    !isOnItsOwnLine &&
    sequenceAfterCommentsIsOnItsOwnLine(f) &&
    (!owned.leading.isEmpty() || f.comments().hasCommentInSpan(Span.before(arrow.span().start, body.span())))
  ) {
    inGroup(f, () => {
      inIndent(f, () => {
        write(f, hardLineBreak());
        content(f);
      });
    });
    return;
  }
  content(f);
}
