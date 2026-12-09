"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type BlockIndent, group, softBlockIndent } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { exprAsAstNodes, exprAsChainElement } from "../ast-nodes.ts";
import { OwnedComments } from "../comments.ts";
import { ignoredJsxGetsNoParentheses } from "../print/jsx/element.ts";
import { asLeadingComments, asTrailingComments, formatLeadingCommentsFmt, formatTrailingCommentsFmt } from "../trivia.ts";
import { FormatSuppressedNode } from "./suppressed.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Span } from "../../../lint/span.ts";
import { ExprTag } from "../../../sema/hir.ts";

/** True if `e` is in parentheses that stay. */
export function isCastTarget(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return f.comments().hasTypeCastComments() && e.isParenthesized() && pinned(castParentheses(e, f)).length !== 0;
}

/**
 * The same, for the places where only Prettier sees the parentheses as the node. oxfmt looks inside them: in the
 * argument of `return` and `throw`, in a branch of a conditional expression, in the object of a member access.
 */
export function isCastTargetThatHidesItsKind(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return isCastTarget(e, f) && !flavorIsOxfmt(f.options().flavor);
}

/** The parentheses around `e` that stay, outermost first. */
export function castParentheses(e: Expr, f: Pinned<IrFormatterFormatter>): Vec<Span> {
  const left = e.parens();
  const all = pinned(new Vec<Span>(64));
  for (let i = left.length - 1; i >= 0; i--) {
    const item = left[i];
    if (!f.comments().isCastParenthesis(item.start)) continue;
    all.push(item);
  }
  return all.moved();
}

/**
 * The comments printed before and after `e`. If `e` is in type cast parentheses, they're the outermost
 * `ParenthesizedExpression`'s. If `e` is an optional chain, they're the member access's or the call's, even where
 * Prettier has a `ChainExpression` around that. For Prettier's `hasComment(node)`, use `commentsOfOutermostNode`.
 */
export function commentsOfExpression(e: Expr, f: Pinned<IrFormatterFormatter>): OwnedComments {
  if (f.comments().hasTypeCastComments() && e.isParenthesized()) {
    const list = pinned(castParentheses(e, f));
    if (list.length > 0) {
      const outermost = list.room[0];
      return f.comments().ofCastParens(outermost.start);
    }
  }
  return f.comments().ofNode(exprAsChainElement(e));
}

/**
 * typescript-estree wraps an optional chain in a `ChainExpression`. Prettier attaches comments to the member access or
 * the call in it, so `hasComment(node)` is false for the node that corresponds to `e`. In oxfmt the comments count as
 * `e`'s.
 */
export function isChainExpressionWithoutComments(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  return e.isChainRoot() && !f.context.hasBabelTree && !flavorIsOxfmt(f.options().flavor) && !isCastTarget(e, f);
}

/**
 * Prettier's `hasComment(node)`.
 *
 * This and the functions below can be called for the expression that's being printed. Its leading and trailing
 * comments are outside it, so `Formatter.isQuiet` doesn't cover them.
 */
export function hasComments(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !commentsOfOutermostNode(e, f).isEmpty();
}

/**
 * `node.comments` of the node that Prettier has in place of `e`. The same as `commentsOfExpression`, except for an
 * optional chain with typescript-estree: the node is then a `ChainExpression`, which has no comments.
 */
export function commentsOfOutermostNode(e: Expr, f: Pinned<IrFormatterFormatter>): OwnedComments {
  "use inline";
  if (isChainExpressionWithoutComments(e, f)) return OwnedComments.NONE();
  return commentsOfExpression(e, f);
}

/**
 * `!a(/* comment * /)`: the comment is inside `a()`. To Prettier `a()` has a comment. oxfmt only looks at the comments
 * before and after it.
 */
function commentsInsideCount(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/** Prettier's `hasComment(node)`, where oxfmt checks less: see `commentsInsideCount`. */
export function hasCommentsThatCount(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const comments = commentsOfOutermostNode(e, f);
  return !comments.leading.isEmpty() || !comments.trailing.isEmpty() || (!comments.dangling.isEmpty() && commentsInsideCount(f));
}

/**
 * Prettier's `hasLeadingOwnLineComment`: true if a leading comment of `e` is the last thing on its line. A JSX element
 * wraps its own comments in parentheses, unless it's ignored.
 */
export function hasLeadingOwnLineComment(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (e.tag() === ExprTag.Jsx && !isCastTarget(e, f)) return ignoredJsxGetsNoParentheses(f) && f.comments().isIgnored(exprAsAstNodes(e));
  const comments = commentsOfOutermostNode(e, f).leading;
  const iterator = pinned(comments.iter());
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
 * If `e` is in parentheses that stay, prints them with the comments they own, and `e` inside them with `writeTarget`.
 * Returns true if it did.
 */
export function writeTypeCasts(e: Expr, f: Pinned<IrFormatterFormatter>, writeTarget: (a: Pinned<IrFormatterFormatter>) => void): boolean {
  if (!f.comments().hasTypeCastComments() || !e.isParenthesized()) return false;
  const parentheses = pinned(castParentheses(e, f));
  if (parentheses.length === 0) return false;
  new FormatParenthesizedExpression(e, parentheses.all(), writeTarget).fmt(f);
  return true;
}

/** Prettier's `ParenthesizedExpression`s around `target`, outermost first, each with the comments it owns. */
class FormatParenthesizedExpression implements Value {
  constructor(
    readonly target: Expr,
    readonly parentheses: Lasting<Span[]>,
    readonly writeTarget: (a: Pinned<IrFormatterFormatter>) => void,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (this.parentheses.length === 0) {
      this.writeTarget(f);
      return;
    }
    const span = this.parentheses[0];
    const inner = subarray(this.parentheses, 1);
    // The parentheses inside aren't printed through `Expr`, so the stack check has to happen here.
    if (!f.context.hasStackLeft()) return;
    const skipTrailing = f.context.takeSkipTrailingComments();
    const owned = f.comments().ofCastParens(span.start);
    formatLeadingCommentsFmt(asLeadingComments(owned.leading), f);
    if (owned.isIgnored) new FormatSuppressedNode(span).fmt(f);
    else this.writeParentheses(inner, f);
    if (!skipTrailing) {
      formatTrailingCommentsFmt(asTrailingComments(owned.trailing), f);
    }
  }

  writeParentheses(inner: Lasting<Span[]>, f: Pinned<IrFormatterFormatter>): void {
    const comments = f.comments().ofNode(exprAsChainElement(this.target));
    let holds = inner.length === 0;
    if (holds) {
      const kind = this.target.kind();
      holds = kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array;
    }
    const hugs = holds && comments.isEmpty();
    const content = new FormatParenthesizedExpression(this.target, inner, this.writeTarget);
    if (hugs) {
      write(f, "(", content, ")");
      return;
    }
    group<[string, BlockIndent<FormatParenthesizedExpression>, string]>(["(", softBlockIndent(content), ")"]).fmt(f);
  }
}
