"use on demand";
"use among threads";
import { isText } from "../../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../../rust/core.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { immutableCountChar } from "../../../../bun-core/string/immutable.ts";
import { hasEmbedLabel as cssEmbedHasEmbedLabel } from "../../../css/embed.ts";
import { hasEmbedLabel as graphqlEmbedHasEmbedLabel } from "../../../graphql/embed.ts";
import { Label, label } from "../../../html/in-js.ts";
import {
  type Line,
  type Space,
  captureVariant,
  emptyLine,
  expandParent,
  inGroup,
  inSoftBlockIndent,
  inSoftBlockIndentWithMaybeSpace,
  softLineBreakOrSpace,
  space,
  writeWith,
  written,
} from "../../../ir/builders.ts";
import "../../../ir/element.ts";
import { type FormatElement, type IrFormatterFormatter, formatElementWillBreak, write } from "../../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, exprAsAstNodes, exprAsChainElement, exprAstParent } from "../../ast-nodes.ts";
import { exprArrowFunction, exprTypeAnnotation } from "../../fields.ts";
import { type ExprOptions, ExprOptionsKind, FormatExpr, exprFmt } from "../../format.ts";
import { canConciselyPrintArrayList } from "../array-element-list.ts";
import {
  FormatJsArrowFunctionExpressionOptions,
  FunctionCacheMode,
  GroupedCallArgumentLayout,
  groupedCallArgumentLayoutIsGroupedFirst,
  groupedCallArgumentLayoutIsGroupedLast,
  writeSignatureWithoutLines,
} from "../arrow-function-expression.ts";
import { FormatArgumentsOnOneLine, isTemplateOnItsOwnLineOnlyArgument } from "./index.ts";
import { FormatFormalParameters, hasOnlySimpleParameters } from "../parameters.ts";
import { isNextLineEmpty } from "../program.ts";
import { sourceTextGetLinesBefore, sourceTextTextFor } from "../../source-text.ts";
import { danglingComments, formatDanglingCommentsWithSoftBlockIndent } from "../../trivia.ts";
import { isCallExpression, stripChainElementWrappers } from "../../utils/call-expression.ts";
import { isLongCurriedCall } from "../../utils/index.ts";
import { SimpleArgument } from "../../utils/member-chain/simple-argument.ts";
import { commentsOfExpression, commentsOfOutermostNode, hasComments, hasCommentsThatCount, isCastTarget } from "../../utils/typecast.ts";
import { hasEmbedLabel as markdownEmbedHasEmbedLabel } from "../../../markdown/embed.ts";
import { FormatTrailingCommas, TrailingSeparator, flavorIsOxfmt, formatTrailingCommasTrailingSeparator } from "../../../options.ts";
import { FnBodyKind, type Func, Param, Prop, TypeParam } from "../../../../lint/ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../../lint/ast/index.ts";
import { StmtKindTag, VarDecl } from "../../../../lint/ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../../../lint/ast/ty.ts";
import { NodeKind } from "../../../../lint/ast/walk.ts";
import { Span } from "../../../../lint/span.ts";
import { BinOp, ExprTag, VarKind } from "../../../../sema/hir.ts";

/** `(a, b)` */
export class FormatArguments implements Value {
  constructor(
    readonly args: List<Expr>,
    /** The `CallExpression`, the `NewExpression` or the `ImportExpression`. */
    readonly parent: AstNodes,
  ) {}

  static new(args: List<Expr>, parent: AstNodes): FormatArguments {
    return new FormatArguments(args, parent);
  }

  /** `e` is the call or `new` expression that `call` belongs to. */
  static fromCall(e: Expr, call: Call): FormatArguments {
    return new FormatArguments(
      call.args(),
      e.tag() === ExprTag.Call ? { kind: AstNodesKind.CallExpression, value: e } : exprAsChainElement(e),
    );
  }

  len(): usize {
    "use inline";
    return this.args.getLen(Expr);
  }

  iterList(): Iter<Expr> {
    return this.args.iter();
  }

  /** No comma is allowed after the last argument of `import()`. */
  trailingCommas(): FormatTrailingCommas | null {
    return this.parent.kind !== AstNodesKind.ImportExpression ? FormatTrailingCommas.Arguments : null;
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const len = this.len();
    if (len === 0 && f.isQuiet()) {
      write(f, "()");
      return;
    }
    if (len === 0) {
      // `call(/* comment */)`
      write(f, "(", formatDanglingCommentsWithSoftBlockIndent(danglingComments(this.parent)), ")");
      return;
    }
    const lastIndex = len - 1;
    // The bit set of argument kinds seen. Most calls have none of the kinds that can trigger a layout other than
    // the plain one.
    let has: u64 = 0n;
    // An empty line between two arguments is kept, which requires breaking all of them.
    let hasEmptyLine: boolean = false;
    let previousEnd: u32 | null = null;
    const iterator: Pinned<Iter<Expr>> = this.iterList();
    let count = 0;
    for (;;) {
      const argument: Expr | null = iterator.next(Expr);
      if (argument === null) break;
      const i = count++;
      const more = kind(argument.tag());
      has |= more;
      hasEmptyLine = hasEmptyLine || isSomeAnd(previousEnd, it => isEmptyLineBetween(it, argument, f));
      previousEnd = i !== lastIndex ? argument.span().end : null;
    }
    const hasFunction = (has & kind(ExprTag.Fn)) !== 0n;
    if (hasFunction && (has & kind(ExprTag.Array)) !== 0n && isReactHookWithDepsArray(this, f)) {
      write(f, "(");
      writeWith(f, f2 => {
        const room = pinned(f2.joinWith(space()));
        room.entriesWithTrailingSeparator<Space, Expr, Pinned<Iter<Expr>>, typeof Expr>(this.iterList(), ",", TrailingSeparator.Omit, Expr);
      });
      write(f, ")");
      return;
    }
    if (
      (has & (kind(ExprTag.Template) | kind(ExprTag.TaggedTemplate))) !== 0n &&
      hugsLoneTemplateInMemberChain(f) &&
      isTemplateOnItsOwnLineOnlyArgument(this.args, f)
    ) {
      new FormatArgumentsOnOneLine(this.args).fmt(f);
      return;
    }
    const holds =
      hasEmptyLine ||
      holdsFor(
        (has & (kind(ExprTag.Fn) | kind(ExprTag.Call) | kind(ExprTag.NonNull))) !== 0n &&
          isFunctionCompositionArgs(this.args, f) &&
          astNodesParent(this.parent).kind !== AstNodesKind.Decorator,
        it => it,
      );
    if (holds) {
      formatAllArgsBrokenOut(this, true, f);
      return;
    }
    if ((has & CAN_BE_GROUPED) !== 0n) {
      const groupLayout = argumentsGroupedLayout(this.args, f);
      if (groupLayout !== null) {
        writeGroupedArguments(this, groupLayout, f);
        return;
      }
    }
    const parent2 = this.parent;
    if (parent2.kind === AstNodesKind.CallExpression && isLongCurriedCall(parent2.value, f)) {
      const trailingSeparator = formatTrailingCommasTrailingSeparator(FormatTrailingCommas.Arguments, f.options());
      write(f, "(");
      inSoftBlockIndent(f, f2 => {
        const room = pinned(f2.joinWith(softLineBreakOrSpace()));
        room.entriesWithTrailingSeparator<Line, Expr, Pinned<Iter<Expr>>, typeof Expr>(this.iterList(), ",", trailingSeparator, Expr);
      });
      write(f, ")");
      return;
    }
    // Whether the group breaks is only known once its content is written.
    const start = f.reserveTag();
    write(f, "(");
    inSoftBlockIndent(f, f2 => {
      const room = pinned(f2.joinWith<[string, Line]>([",", softLineBreakOrSpace()]));
      room.entriesIter<[string, Line], Expr, Pinned<Iter<Expr>>, typeof Expr>(this.iterList(), Expr);
      write(f2, this.trailingCommas());
    });
    write(f, ")");
    const shouldExpand = f.elementsFrom(start + 1).getWillBreak();
    f.groupFrom(start, shouldExpand);
  }
}

function isFunctionLike(e: Expr): boolean {
  return e.asFn() !== null;
}

/** Returns a bit set that contains only `tag`. */
function kind(tag: ExprTag): u64 {
  return wrapU64(1n << u64(tag));
}

const CAN_BE_GROUPED: u64 = 0xe001f000n;

/**
 * oxfmt counts the line breaks between two arguments, wherever the comma is. Prettier checks the line after the
 * argument.
 */
function countsLineBreaksBetweenArguments(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** True if the arguments break because there's an empty line between the one at `index` and the next. */
function isFollowedByEmptyLine(args: List<Expr>, index: usize, f: Pinned<IrFormatterFormatter>): boolean {
  const argument = args.get(index, Expr);
  const next = args.get(index + 1, Expr);
  if (argument !== null && next !== null) return isEmptyLineBetween(argument.span().end, next, f);
  if (argument !== null && next === null) return isNextLineEmpty(f.sourceText(), argument.span().end);
  return false;
}

/** Same, for an argument that ends at `end` and is followed by `next`. */
function isEmptyLineBetween(end: u32, next: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (countsLineBreaksBetweenArguments(f))
    return immutableCountChar(sourceTextTextFor(f.sourceText(), Span.before(end, next.span())), 10) >= 2;
  return isNextLineEmpty(f.sourceText(), end);
}

/** True if there's an empty line after the argument at `index`, which has already been written. */
function isEmptyLineKeptAfter(args: List<Expr>, index: usize, f: Pinned<IrFormatterFormatter>): boolean {
  const lineBreaksBetweenArguments = countsLineBreaksBetweenArguments(f);
  const next = args.get(index + 1, Expr);
  if (lineBreaksBetweenArguments && next !== null) {
    const comment = !f.isQuiet() ? commentsOfExpression(next, f).leading.first() : undefined;
    const firstComment = comment !== undefined ? comment : null;
    const firstComment2 = firstComment !== null ? firstComment.span() : null;
    return sourceTextGetLinesBefore(f.sourceText(), next.span(), firstComment2, false) > 1;
  }
  return isFollowedByEmptyLine(args, index, f);
}

/**
 * Prettier's `isFunctionCompositionArguments`: `compose(sortBy(x => x), flatten, map(x => [x, x * 2]))`
 * has several functions among the arguments, or in the arguments of an argument.
 */
function isFunctionCompositionArgs(args: List<Expr>, f: Pinned<IrFormatterFormatter>): boolean {
  if (args.getLen(Expr) <= 1) return false;
  let hasSeenFunctionLike: boolean = false;
  for (const arg of args.each(Expr)) {
    if (!isCastTarget(arg, f)) {
      if (isFunctionLike(arg)) {
        // Neither a function nor a call.
        if (hasSeenFunctionLike) return true;
        hasSeenFunctionLike = true;
      } else {
        const tag = arg.tag();
        if (tag === ExprTag.Call || tag === ExprTag.NonNull) {
          const kind = stripChainElementWrappers(arg).kind();
          if (kind.kind === ExprKindTag.Call) {
            const call = kind.value;
            if (call.args().some(Expr, arg => isFunctionLike(arg))) return true;
          }
        }
      }
    }
  }
  return false;
}

/** Writes each argument on its own line. */
function formatAllElementsBrokenOut(
  node: FormatArguments,
  elements: Lasting<(FormatElement | null)[]>,
  expand: boolean,
  f: Pinned<IrFormatterFormatter>,
): void {
  const hasLines = hasLinesInParentheses(expand, f);
  inGroup(
    f,
    () => {
      write(f, "(");
      inSoftBlockIndentWithMaybeSpace(
        f,
        f2 => {
          for (let index = 0; index < elements.length; index++) {
            const element = elements[index];
            if (element !== null) {
              if (index > 0) softLineBreakOrSpace().fmt(f2);
              f2.writeElement(element);
            }
          }
          write(f2, node.trailingCommas());
        },
        hasLines,
      );
      write(f, ")");
    },
    null,
    expand,
  );
}

/**
 * Prettier's `allArgsBrokenOut` has `line`, not `softline`, after the `(` and before the `)`. Both break here, but
 * `removeLines` turns a `line` into a space, which `prettier-plugin-svelte` does in the head of a block.
 */
function hasLinesInParentheses(expand: boolean, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return expand && !flavorIsOxfmt(f.options().flavor);
}

function formatAllArgsBrokenOut(node: FormatArguments, expand: boolean, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const lastIndex = Math.max(node.len() - 1, 0);
  const hasLines = hasLinesInParentheses(expand, f);
  inGroup(
    f,
    () => {
      write(f, "(");
      inSoftBlockIndentWithMaybeSpace(
        f,
        f2 => {
          const iterator: Pinned<Iter<Expr>> = node.iterList();
          let count = 0;
          for (let argument: Expr | null = iterator.next(Expr); argument !== null; argument = iterator.next(Expr)) {
            const i = count++;
            exprFmt(argument, f2);
            if (i !== lastIndex) {
              if (isEmptyLineKeptAfter(node.args, i, f2)) write(f2, ",", emptyLine());
              else write(f2, ",", softLineBreakOrSpace());
            }
          }
          write(f2, node.trailingCommas());
        },
        hasLines,
      );
      write(f, ")");
    },
    null,
    expand,
  );
}

function asExpression(argument: Expr): Expr | null {
  "use inline";
  return argument.kind().kind !== ExprKindTag.Spread ? argument : null;
}

/** True if `e` is a template that's formatted as its embedded language. */
export function hasEmbedLabel(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return hasNonHtmlEmbedLabel(e, f) || label(e, f) !== null;
}

function hasNonHtmlEmbedLabel(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return cssEmbedHasEmbedLabel(e, f) || graphqlEmbedHasEmbedLabel(e, f) || markdownEmbedHasEmbedLabel(e, f);
}

/** `label?.embed && label?.hug !== false` */
function hasEmbedLabelWithHug(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return hasNonHtmlEmbedLabel(e, f) || label(e, f) === Label.Embed;
}

/** Prettier's `shouldGroupFirst` and `shouldGroupLast`. */
function argumentsGroupedLayout(args: List<Expr>, f: Pinned<IrFormatterFormatter>): GroupedCallArgumentLayout | null {
  // An ignored template is copied verbatim, so it has no label. oxfmt doesn't check that.
  if (args.getLen(Expr) === 1) {
    const first = args.first(Expr);
    if (
      first !== null &&
      hasEmbedLabelWithHug(first, f) &&
      (f.isQuiet() || flavorIsOxfmt(f.options().flavor) || !f.comments().isIgnored(exprAsAstNodes(first)))
    )
      return GroupedCallArgumentLayout.GroupedLastArgument;
  }
  if (args.getLen(Expr) === 2) {
    const first = args.first(Expr);
    if (first === null) return null;
    const argument = args.last(Expr);
    if (argument === null) return null;
    const second = asExpression(argument);
    if (second === null) return null;
    const firstExpression = asExpression(first);
    if (canGroupExpressionArgument(second, f))
      return shouldGroupLastArgumentImpl(args, firstExpression, second, f) ? GroupedCallArgumentLayout.GroupedLastArgument : null;
    if (firstExpression === null) return null;
    return shouldGroupFirstArgument(firstExpression, second, f) ? GroupedCallArgumentLayout.GroupedFirstArgument : null;
  }
  const iter = pinned(args.iter());
  const argument = iter.nextBack(Expr);
  if (argument === null) return null;
  const last = asExpression(argument);
  if (last === null) return null;
  const nextBack = iter.nextBack(Expr);
  const penultimate = nextBack !== null ? asExpression(nextBack) : null;
  return canGroupExpressionArgument(last, f) && shouldGroupLastArgumentImpl(args, penultimate, last, f)
    ? GroupedCallArgumentLayout.GroupedLastArgument
    : null;
}

/**
 * `setTimeout((() => { a(); }), 1)`, as minifiers write it: oxfmt looks for the `,` right after the function, finds a
 * `)`, and puts each argument on its own line. The parentheses are removed, so a second run doesn't do that.
 */
function functionInParenthesesIsNotHugged(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

function shouldGroupFirstArgument(first: Expr, second: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  // A function expression, or an arrow function with a block.
  const func = first.asFn();
  if (func === null || func.body().kind === FnBodyKind.Expr || isCastTarget(first, f)) return false;
  if (isFunctionLike(second) || second.kind().kind === ExprKindTag.Cond) return false;
  if (first.isParenthesized() && functionInParenthesesIsNotHugged(f)) return false;
  if (
    !f.isQuiet() &&
    (onlyCommentsAroundFirstArgumentCount(f) ? hasCommentAroundFirstArgumentForOxfmt(first, second, f) : hasComments(first, f))
  )
    return false;
  return isHopefullyShortCallArgument(second, f);
}

/**
 * `a(function (/* comment * /) { c; }, b)` is `a(function (/* comment * /) {⏎  c;⏎}, b)` for oxfmt. For Prettier the
 * function has a comment, so each argument is on its own line.
 */
function onlyCommentsAroundFirstArgumentCount(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * oxfmt checks where the comments are: before `first`, between it and the comma, or between it and `second` at the end
 * of a line. A comment in `first` doesn't count: `a(function (/* comment * /) {}, b)`.
 */
function hasCommentAroundFirstArgumentForOxfmt(first: Expr, second: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const between = first.span().between(second.span());
  if (!commentsOfExpression(first, f).leading.isEmpty()) return true;
  const iterator = pinned(f.comments().commentsInSpan(between).iter());
  let found: boolean = false;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (comment.hasNewlineAfter() || comment.prevTokenEnd() <= first.outerSpan().end) {
      found = true;
      break;
    }
  }
  return found;
}

function shouldGroupLastArgumentImpl(args: List<Expr>, penultimate: Expr | null, last: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const argsLen = args.getLen(Expr);
  // Don't group if the previous argument is of the same kind.
  if (penultimate !== null && !isCastTarget(penultimate, f)) {
    const astNodes = exprAsAstNodes(penultimate);
    const nodes = exprAsAstNodes(last);
    let holds: boolean;
    matched: {
      switch (astNodes.kind) {
        case AstNodesKind.ObjectExpression:
          if (nodes.kind === AstNodesKind.ObjectExpression) {
            holds = true;
            break matched;
          }
          break;
        case AstNodesKind.ArrayExpression:
          if (nodes.kind === AstNodesKind.ArrayExpression) {
            holds = true;
            break matched;
          }
          break;
        case AstNodesKind.TSAsExpression:
          if (nodes.kind === AstNodesKind.TSAsExpression) {
            holds = true;
            break matched;
          }
          break;
        case AstNodesKind.TSSatisfiesExpression:
          if (nodes.kind === AstNodesKind.TSSatisfiesExpression) {
            holds = true;
            break matched;
          }
          break;
        case AstNodesKind.TSTypeAssertion:
          if (nodes.kind === AstNodesKind.TSTypeAssertion) {
            holds = true;
            break matched;
          }
          break;
        case AstNodesKind.ArrowFunctionExpression:
          if (nodes.kind === AstNodesKind.ArrowFunctionExpression) {
            holds = true;
            break matched;
          }
          break;
        case AstNodesKind.Function:
          if (nodes.kind === AstNodesKind.Function) {
            holds = true;
            break matched;
          }
          break;
      }
      holds = false;
    }
    if (holds) return false;
  }
  if (!f.isQuiet()) {
    const owned = commentsOfOutermostNode(last, f);
    if (!owned.leading.isEmpty() || !owned.trailing.isEmpty()) return false;
  }
  const kind = last.kind();
  if (kind.kind === ExprKindTag.Array) {
    const elements = kind.value;
    if (argsLen > 1) {
      // Not for `useEffect(() => {}, [a, b])`.
      if (argsLen === 2 && penultimate !== null && exprArrowFunction(penultimate) !== null) return false;
      return !canConciselyPrintArrayList(elements, f);
    }
  }
  return true;
}

/**
 * A keyword, a literal or a name without type arguments. Up to two `[]` and one type argument are
 * looked through: `string[][]`, `Foo<string>[]`.
 */
function isSimpleTsType(ty: TypeNode): boolean {
  const kind = ty.kind();
  let extractedArrayType: TypeNode;
  if (kind.kind === TypeKindTag.Array) {
    const element = kind.value;
    const elementKind = element.kind();
    if (elementKind.kind === TypeKindTag.Array) extractedArrayType = elementKind.value;
    else extractedArrayType = element;
  } else {
    extractedArrayType = ty;
  }
  const extractedArrayTypeKind = extractedArrayType.kind();
  const extractedGenericType =
    extractedArrayTypeKind.kind === TypeKindTag.Ref && extractedArrayTypeKind.args.getLen(TypeNode) === 1
      ? (extractedArrayTypeKind.args.first(TypeNode) ?? extractedArrayType)
      : extractedArrayType;
  const extractedGenericTypeKind = extractedGenericType.kind();
  switch (extractedGenericTypeKind.kind) {
    case TypeKindTag.Keyword:
    case TypeKindTag.StringLit:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
    case TypeKindTag.BoolLit:
    case TypeKindTag.Template:
      return true;
    case TypeKindTag.Ref:
      return extractedGenericTypeKind.args.isEmpty(TypeNode);
    default:
      return false;
  }
}

/** Prettier's `isHopefullyShortCallArgument`. */
function isHopefullyShortCallArgument(argument: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = argument.kind();
  switch (kind.kind) {
    case ExprKindTag.As: {
      const expr = kind.expr;
      if (!argument.isAngleBracketAssertion() || f.file().isFlow) {
        const ty = exprTypeAnnotation(argument);
        return (ty === null || isSimpleTsType(ty)) && SimpleArgument.new(expr, f).isSimpleWithDepth(1);
      }
      break;
    }
    case ExprKindTag.AsConst: {
      const expr = kind.value;
      if (!argument.isAngleBracketAssertion() || f.file().isFlow) {
        const ty = exprTypeAnnotation(argument);
        return (ty === null || isSimpleTsType(ty)) && SimpleArgument.new(expr, f).isSimpleWithDepth(1);
      }
      break;
    }
    case ExprKindTag.Satisfies: {
      const expr = kind.expr;
      if (!argument.isAngleBracketAssertion() || f.file().isFlow) {
        const ty = exprTypeAnnotation(argument);
        return (ty === null || isSimpleTsType(ty)) && SimpleArgument.new(expr, f).isSimpleWithDepth(1);
      }
      break;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      if (call.args().getLen(Expr) > 1 && isCallExpression(argument, f)) return false;
      break;
    }
    case ExprKindTag.New: {
      const call = kind.value;
      if (call.args().getLen(Expr) > 1) return false;
      break;
    }
    case ExprKindTag.ImportCall:
      if (kind.args.getLen(Expr) > 1) return false;
      break;
    case ExprKindTag.Binary: {
      const { op, left, right } = kind;
      if (op !== BinOp.Comma) return SimpleArgument.new(left, f).isSimpleWithDepth(1) && SimpleArgument.new(right, f).isSimpleWithDepth(1);
      break;
    }
    case ExprKindTag.Regex:
      return true;
  }
  return SimpleArgument.new(argument, f).isSimple();
}

/** `hasComment(arg)` in Prettier's `couldExpandArg`, for `{}` and `[]`. oxfmt only looks at the comments inside. */
function emptyLiteralHasComment(argument: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  return (
    !f.isQuiet() &&
    (flavorIsOxfmt(f.options().flavor) ? !commentsOfOutermostNode(argument, f).dangling.isEmpty() : hasComments(argument, f))
  );
}

/** Prettier's `couldExpandArg`. */
function canGroupExpressionArgument(argument: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  for (;;) {
    if (isCastTarget(argument, f)) return false;
    const kind = argument.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Object: {
        const props = kind.value;
        return !props.isEmpty(Prop) || emptyLiteralHasComment(argument, f);
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        return !elements.isEmpty(Expr) || emptyLiteralHasComment(argument, f);
      }
      case ExprKindTag.As:
        if (argument.isFlowTypeCast()) return false;
        expr = kind.expr;
        break;
      case ExprKindTag.AsConst:
        expr = kind.value;
        break;
      case ExprKindTag.Satisfies:
        expr = kind.expr;
        break;
      case ExprKindTag.Fn: {
        const func = kind.value;
        if (func.isArrow()) return canGroupArrowFunctionExpressionArgument(func, f);
        return true;
      }
      default:
        return false;
    }
    argument = expr;
  }
}

function canGroupArrowFunctionExpressionArgument(arrowFunction: Func, f: Pinned<IrFormatterFormatter>): boolean {
  // True once `arrowFunction` is the body of another arrow function.
  let isArrowRecursion: boolean = false;
  for (;;) {
    const body = arrowFunction.body();
    if (body.kind !== FnBodyKind.Expr) return true;
    const expression = body.value;
    // Type cast parentheses are a node for Prettier, and it isn't one of the kinds below.
    if (isCastTarget(expression, f)) return false;
    const kind = expression.kind();
    switch (kind.kind) {
      case ExprKindTag.Object:
      case ExprKindTag.Array:
      case ExprKindTag.Jsx:
        return true;
      case ExprKindTag.Fn: {
        const inner = kind.value;
        if (inner.isArrow()) {
          arrowFunction = inner;
          isArrowRecursion = true;
          continue;
        }
        break;
      }
      case ExprKindTag.Cond:
        return !isArrowRecursion;
    }
    return !isArrowRecursion && stripChainElementWrappers(expression).kind().kind === ExprKindTag.Call;
  }
}

/**
 * `new A(b, function (c, d) {})`: for Prettier the parameters can break while the function is hugged. For oxfmt they
 * can't, as in a call.
 */
function treatsNewLikeCall(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

function writeGroupedArguments(node: FormatArguments, groupLayout: GroupedCallArgumentLayout, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const lastIndex = Math.max(node.len() - 1, 0);
  // Prettier's `shouldExpandParameters` in `printFunction`. Not for `new A(function () {})`.
  const isCall =
    node.parent.kind === AstNodesKind.CallExpression ||
    ((node.parent as AstNodes).kind === AstNodesKind.NewExpression && treatsNewLikeCall(f));
  let nonGroupedBreaks: boolean = false;
  let groupedBreaks: boolean = false;
  let hasCached: boolean = false;
  // All arguments are formatted first, to see which of them break.
  const elements = pinned(new Vec<FormatElement | null>(96));
  const iterator: Pinned<Iter<Expr>> = node.iterList();
  let count = 0;
  for (let argument: Expr | null = iterator.next(Expr); argument !== null; argument = iterator.next(Expr)) {
    const i = count++;
    const isGroupedArgument =
      (groupedCallArgumentLayoutIsGroupedFirst(groupLayout) && i === 0) ||
      (groupedCallArgumentLayoutIsGroupedLast(groupLayout) && i === lastIndex);
    const comma = lastIndex !== i ? "," : null;
    const function_ = argument.asFn();
    const options: ExprOptions | null =
      function_ !== null &&
      isGroupedArgument &&
      !function_.isArrow() &&
      !groupedCallArgumentLayoutIsGroupedFirst(groupLayout) &&
      isCall &&
      (lastIndex !== 0 || hasOnlySimpleParameters(function_, false))
        ? { kind: ExprOptionsKind.Function, value: FunctionCacheMode.Cache }
        : function_ !== null && isGroupedArgument && function_.isArrow() && !isPrintedTheSameWhenGrouped(function_, f)
          ? { kind: ExprOptionsKind.Arrow, value: new FormatJsArrowFunctionExpressionOptions(null, null, FunctionCacheMode.Cache) }
          : null;
    hasCached = hasCached || options !== null;
    const interned =
      options !== null
        ? f.intern<[FormatExpr, string | null]>([FormatExpr.withOptions(argument, options), comma])
        : f.intern<[Expr, string | null]>([argument, comma]);
    const breaks = interned !== null && formatElementWillBreak(interned, f);
    if (isGroupedArgument) groupedBreaks = groupedBreaks || breaks;
    else nonGroupedBreaks = nonGroupedBreaks || breaks;
    elements.push(interned);
  }
  // If a non-grouped argument breaks, every argument goes on its own line.
  if (nonGroupedBreaks) {
    formatAllElementsBrokenOut(node, elements.all(), true, f);
    return;
  }
  const mostExpanded = captureVariant(f, f2 => {
    formatAllElementsBrokenOut(node, elements.all(), true, f2);
  });
  // A grouped function is formatted again, without the soft line breaks in its signature. Its body is taken from the
  // cache, so this isn't quadratic for nested calls.
  if (hasCached) {
    const groupedIndex = groupedCallArgumentLayoutIsGroupedFirst(groupLayout) ? 0 : lastIndex;
    const argument = node.args.get(groupedIndex, Expr);
    if (argument === null) return;
    // If the last argument is an arrow function whose body is also an arrow function, the body is written like the
    // argument itself.
    let next = argument.asFn();
    for (;;) {
      const function_ = next;
      if (function_ === null) break;
      const body = function_.body();
      const func =
        body.kind === FnBodyKind.Expr && groupedCallArgumentLayoutIsGroupedLast(groupLayout) ? exprArrowFunction(body.value) : null;
      next = func;
      if (!hasSignatureWithoutSoftLines(function_)) {
        // Prettier's `printArrowFunctionSignature` gives up no matter where the function is.
        const returnType = function_.returnType();
        const returnType2 =
          returnType !== null && !flavorIsOxfmt(f.options().flavor) ? f.context.getCachedElement(returnType.span()) : null;
        if (returnType2 !== null && formatElementWillBreak(returnType2, f)) {
          formatAllElementsBrokenOut(node, elements.all(), true, f);
          return;
        }
        continue;
      }
      // If the signature breaks even without soft line breaks, grouping isn't a good fit.
      const params = new FormatFormalParameters(function_).span();
      const hasParameters = !function_.params().isEmpty(Param) || function_.thisParam() !== null;
      if (
        !removeSoftLinesOfCachedElement(params, f) ||
        (!hasParameters &&
          flattensTypeParametersWithoutParameters(f) &&
          !removeSoftLinesOfCachedElement(Span.new(params.start, (params.start + 1) >>> 0), f))
      ) {
        // The key under which an arrow function caches its `<T>()`.
        formatAllElementsBrokenOut(node, elements.all(), true, f);
        return;
      }
    }
    const groupedFirst = groupedCallArgumentLayoutIsGroupedFirst(groupLayout);
    let element: FormatElement | null;
    if (groupedFirst) {
      element = f.intern<[FormatGroupedFirstArgument, string | null]>([
        new FormatGroupedFirstArgument(argument),
        lastIndex !== 0 ? "," : null,
      ]);
    } else {
      const func = argument.asFn();
      element = f.intern(
        new FormatGroupedLastArgument(argument, func !== null && isCall && (lastIndex !== 0 || hasOnlySimpleParameters(func, false))),
      );
    }
    // An arrow chain, for one, is written differently when it's grouped.
    groupedBreaks = element !== null && formatElementWillBreak(element, f);
    if (groupedIndex < elements.length) elements.room[groupedIndex] = element;
  }
  // The grouped argument is expanded and the others stay on one line.
  const middleVariant = captureVariant(f, f2 => {
    write(f2, "(");
    const joiner = pinned(f2.joinWith(softLineBreakOrSpace()));
    const all = elements.all();
    for (let index = 0; index < all.length; index++) {
      const element = all[index];
      const content = (f3: Pinned<IrFormatterFormatter>): void => {
        if (element !== null) {
          f3.writeElement(element);
          return;
        }
      };
      if (
        (groupedCallArgumentLayoutIsGroupedFirst(groupLayout) && index === 0) ||
        (groupedCallArgumentLayoutIsGroupedLast(groupLayout) && index === lastIndex)
      ) {
        joiner.entryWith(f4 => {
          inGroup(f4, content, null, true);
        });
      } else {
        joiner.entryWith(content);
      }
    }

    write(f2, ")");
  });
  // If the grouped argument breaks, it's known not to fit on one line.
  let element: FormatElement;
  if (groupedBreaks) {
    expandParent().fmt(f);
    element = f.bestFittingOf([middleVariant, mostExpanded]);
  } else {
    const mostFlat = captureVariant(f, f2 => {
      write(f2, "(");
      const room = pinned(f2.joinWith(softLineBreakOrSpace()));
      for (const element of elements.all()) {
        const entry = (f3: Pinned<IrFormatterFormatter>): void => {
          if (element !== null) {
            f3.writeElement(element);
            return;
          }
        };
        room.entryWith(entry);
      }

      write(f2, ")");
    });
    element = f.bestFittingOf([mostFlat, middleVariant, mostExpanded]);
  }
  f.writeElement(element);
}

/**
 * `() => {}`, without comments: there's no signature to keep on one line, and only an expression body depends on the
 * arrow function's position.
 */
function isPrintedTheSameWhenGrouped(arrow: Func, f: Pinned<IrFormatterFormatter>): boolean {
  const holds = f.isQuiet() && arrow.body().kind === FnBodyKind.Block;
  return (
    holds &&
    arrow.params().isEmpty(Param) &&
    arrow.thisParam() === null &&
    arrow.typeParams().isEmpty(TypeParam) &&
    arrow.returnType() === null
  );
}

/** Removes the soft line breaks from the element cached under `key`. Returns false if it still breaks. */
function removeSoftLinesOfCachedElement(key: Span, f: Pinned<IrFormatterFormatter>): boolean {
  const cachedElement = f.context.getCachedElement(key);
  if (cachedElement === null) return true;
  const interned = f.internWith(f2 => {
    writeSignatureWithoutLines(f2.capture(written(cachedElement)), f2);
  });
  if (interned === null) return true;
  if (formatElementWillBreak(interned, f)) return false;
  f.context.cacheElement(key, interned);
  return true;
}

/**
 * ```js
 * a                 a
 *   .b(`              .b(
 * c                     `
 * `)                c
 *   .d();           `,
 *                     )
 *                     .d();
 * ```
 *
 * oxfmt is on the left. Prettier, on the right, only looks at the last call of a chain.
 */
function hugsLoneTemplateInMemberChain(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * oxfmt, like Prettier 3.8, keeps the type parameters of `a(<T>() => {})` on one line while it's
 * hugged, as it does if there are parameters.
 */
function flattensTypeParametersWithoutParameters(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * True if the signature of a function that's a grouped argument is kept on one line. Prettier's
 * `printFunctionParameters` with `shouldExpandParameters`.
 */
function hasSignatureWithoutSoftLines(function_: Func): boolean {
  // `decorator("name")((props: {..}) => {..})` stays hugged even if its signature breaks.
  const owner = function_.owner();
  if (owner.kind === NodeKind.Expr && isDecoratedFunction(owner.value)) return false;
  // Without parameters, the type parameters and the comments in `()` break as they do anywhere else. Only an arrow
  // function's return type doesn't, and that's what is cached for it.
  return function_.isArrow() || !function_.params().isEmpty(Param) || function_.thisParam() !== null;
}

class FormatGroupedFirstArgument implements Value {
  constructor(readonly argument: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (exprArrowFunction(this.argument) !== null) {
      FormatExpr.withOptions(this.argument, {
        kind: ExprOptionsKind.Arrow,
        value: new FormatJsArrowFunctionExpressionOptions(null, GroupedCallArgumentLayout.GroupedFirstArgument, FunctionCacheMode.Cache),
      }).fmt(f);
      return;
    }
    // It's already formatted and cached.
    exprFmt(this.argument, f);
  }
}

class FormatGroupedLastArgument implements Value {
  constructor(
    readonly argument: Expr,
    /** It's a function expression whose parameters stay on one line. */
    readonly expandsParameters: boolean,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const layout = GroupedCallArgumentLayout.GroupedLastArgument as GroupedCallArgumentLayout | null;
    const function_ = this.argument.asFn();
    if (function_ !== null && function_.isArrow()) {
      FormatExpr.withOptions(this.argument, {
        kind: ExprOptionsKind.Arrow,
        value: new FormatJsArrowFunctionExpressionOptions(null, layout, FunctionCacheMode.Cache),
      }).fmt(f);
      return;
    }
    if (function_ !== null && this.expandsParameters) {
      FormatExpr.withOptions(this.argument, { kind: ExprOptionsKind.Function, value: FunctionCacheMode.Cache }).fmt(f);
      return;
    }
    FormatExpr.withOptions(this.argument, { kind: ExprOptionsKind.None }).fmt(f);
  }
}

/** `useMemo(() => {}, [a, b])`, `useImperativeHandle(ref, () => {}, [a, b])` */
function isReactHookWithDepsArray(arguments_: FormatArguments, f: Pinned<IrFormatterFormatter>): boolean {
  if (arguments_.len() > 3 || arguments_.len() < 2) return false;
  const args = pinned(arguments_.iterList());
  if (arguments_.len() === 3) {
    const first = args.next(Expr);
    if (!(first !== null && first.kind().kind === ExprKindTag.Ident)) return false;
  }
  const callback = args.next(Expr);
  const deps = args.next(Expr);
  if (!(callback !== null && deps !== null)) return false;
  const function_ = exprArrowFunction(callback);
  if (function_ === null) return false;
  if (deps.kind().kind !== ExprKindTag.Array || !function_.params().isEmpty(Param) || function_.body().kind === FnBodyKind.Expr)
    return false;
  // `useEffect(() => {}, [/* comment */])`: for Prettier the array has a comment, so this is a call like any other.
  if (f.isQuiet()) return true;
  const iterator = pinned(arguments_.iterList());
  let found: boolean = false;
  for (let next = iterator.next(Expr); next !== null; next = iterator.next(Expr)) {
    if (hasCommentsThatCount(next, f)) {
      found = true;
      break;
    }
  }
  return !found;
}

/**
 * Prettier's `isDecoratedFunction`:
 *
 * ```js
 * const decoratedFn = decorator(param1, param2)((
 *   ...
 * ) => {
 *   ...
 * });
 * ```
 */
function isDecoratedFunction(argument: Expr): boolean {
  const arrow = exprArrowFunction(argument);
  if (arrow === null) return false;
  if (arrow.body().kind === FnBodyKind.Expr) return false;
  const parent = exprAstParent(argument);
  if (parent.kind !== AstNodesKind.CallExpression) return false;
  const parentCall = parent.value;
  const call = parentCall.asCallLike();
  if (!(call !== null && call.args().getLen(Expr) === 1)) return false;
  const callee = call.callee();
  if (exprAsAstNodes(callee).kind !== AstNodesKind.CallExpression) return false;
  // The decorator is `a` or `a.b`.
  const decorator = callee.callee();
  if (decorator !== null) {
    const astNodes = exprAsAstNodes(decorator);
    if (astNodes.kind === AstNodesKind.IdentifierReference) {
    } else if (astNodes.kind === AstNodesKind.StaticMemberExpression) {
      const member = astNodes.value;
      const memberObject = member.object();
      if (!(memberObject !== null && memberObject.kind().kind === ExprKindTag.Ident)) return false;
    } else {
      return false;
    }
  } else {
    return false;
  }
  const grandparent = astNodesParent(parent);
  switch (grandparent.kind) {
    case AstNodesKind.VariableDeclarator: {
      const declarator = grandparent.value;
      const astNodes = astNodesParent(grandparent);
      if (astNodes.kind === AstNodesKind.VariableDeclaration) {
        const declaration = astNodes.value;
        if (declarator.varKind() !== VarKind.Const) return false;
        const kind = declaration.kind();
        return kind.kind === StmtKindTag.Var && kind.value.getLen(VarDecl) === 1;
      }
      return true;
    }
    case AstNodesKind.ExportDefaultDeclaration:
    case AstNodesKind.TSExportAssignment:
      return true;
    case AstNodesKind.AssignmentExpression: {
      const assignment = grandparent.value;
      // `module.exports = ..`
      const left = assignment.left();
      if (left === null) return false;
      const kind = left.kind();
      return (
        kind.kind === ExprKindTag.Dot &&
        kind.obj.kind().kind === ExprKindTag.Ident &&
        isText(kind.obj.text(), "module") &&
        isText(kind.name.bytes(), "exports")
      );
    }
    default:
      return false;
  }
}
