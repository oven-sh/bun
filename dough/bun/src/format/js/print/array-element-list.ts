"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { emptyLine, hardLineBreak, softLineBreakOrSpace } from "../../ir/builders.ts";
import type { GroupId } from "../../ir/element.ts";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import { exprAsAstNodes } from "../ast-nodes.ts";
import { type FormatSeparatedElement, FormatSeparatedIter2 } from "../builders.ts";
import { CommentList } from "../comments.ts";
import { writeTrailingCommentsOf } from "../format.ts";
import { isLineAfterElementEmpty, writeArrayNode } from "../utils/array.ts";
import { FormatNodeWithoutTrailingComments2 } from "../utils/index.ts";
import { hasComments } from "../utils/typecast.ts";
import { FormatTrailingCommas, flavorIsOxfmt, formatTrailingCommasTrailingSeparator } from "../../options.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import { UnOp } from "../../../sema/hir.ts";

/** The elements of an array literal. */
export class ArrayElementList implements Value {
  constructor(
    readonly elements: List<Expr>,
    readonly groupId: GroupId,
  ) {}

  static new(elements: List<Expr>, groupId: GroupId): ArrayElementList {
    return new ArrayElementList(elements, groupId);
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (!canConciselyPrintArrayList(this.elements, f)) {
      // One per line if they don't all fit on one line.
      const len = this.elements.getLen(Expr);
      const all = pinned(new Vec<Expr | null>());
      for (const element of this.elements.each(Expr)) all.push(element.kind().kind !== ExprKindTag.Missing ? element : null);
      writeArrayNode<Lasting<(Expr | null)[]>, Expr>(len, all.all(), f);
      return;
    }
    // As many on each line as fit.
    const trailingSeparator = formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f.options());
    // A comment on its own line after the last element is written after the fill, because a forced line break
    // inside a fill item would put that item on its own line.
    const last = this.elements.last(Expr);
    const exprExpr =
      last !== null
        ? !f.isQuiet() && isSomeAnd(f.comments().ofNode(exprAsAstNodes(last)).trailing.first(), ofNode => ofNode.hasNewlineBefore())
          ? last
          : null
        : null;
    const filler = pinned(f.fill());
    let previousEnd: u32 = 0;
    const iterator: Pinned<FormatSeparatedIter2<Pinned<Iter<Expr>>, Expr>> = FormatSeparatedIter2.new<Pinned<Iter<Expr>>, Expr>(
      this.elements.iter(),
      ",",
    )
      .withTrailingSeparator(trailingSeparator)
      .withGroupId(this.groupId);
    for (;;) {
      const element: FormatSeparatedElement<Expr> | null = iterator.iteratorNext(Expr);
      if (element === null) break;
      filler.entry(
        f2 => {
          if (isLineAfterElementEmpty(f2.sourceText(), previousEnd)) {
            emptyLine().fmt(f2);
            return;
          }
          if (!f2.isQuiet()) {
            const iterator = pinned(f2.comments().ofNode(exprAsAstNodes(element.element)).leading.iter());
            let found: boolean = false;
            for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
              if (blockCommentThatEndsLineStartsLine(f2) ? comment.hasNewlineAfter() : comment.isLine()) {
                found = true;
                break;
              }
            }
            if (found) {
              hardLineBreak().fmt(f2);
              return;
            }
          }
          softLineBreakOrSpace().fmt(f2);
        },
        f2 => {
          if (exprExpr !== null && exprExpr.eq2(element.element)) {
            new FormatNodeWithoutTrailingComments2<FormatSeparatedElement<Expr>>(element).fmt(f2);
            return;
          }
          element.fmt(f2);
        },
      );
      previousEnd = element.span().end;
    }
    filler.finish();
    if (exprExpr !== null) writeTrailingCommentsOf(exprAsAstNodes(exprExpr), f);
  }
}

/** `[1,⏎/* comment * /⏎2]`: for oxfmt the comment stays on its own line, and for Prettier it goes after the `1,`. */
function blockCommentThatEndsLineStartsLine(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `isConciselyPrintedArray`: all elements are numbers, with or without a sign, and none is followed by a
 * line comment on its line.
 */
export function canConciselyPrintArrayList(list: List<Expr>, f: Pinned<IrFormatterFormatter>): boolean {
  if (!!list.isEmpty(Expr)) return false;
  const found = list.every(Expr, element => {
    const kind = element.kind();
    const isNumber =
      kind.kind === ExprKindTag.Number
        ? true
        : kind.kind === ExprKindTag.Unary && (kind.op === UnOp.Plus || kind.op === UnOp.Minus)
          ? kind.operand.kind().kind === ExprKindTag.Number && (f.isQuiet() || !hasComments(kind.operand, f))
          : false;
    return isNumber && !hasLineCommentAfterCode(element, f);
  });
  return found;
}

/** True if a line comment trails `element` on its line. For oxfmt, also if one leads it: `[ // comment⏎1, 2]`. */
function hasLineCommentAfterCode(element: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.isQuiet()) return false;
  const owned = f.comments().ofNode(exprAsAstNodes(element));
  const leading = flavorIsOxfmt(f.options().flavor) ? owned.leading : CommentList.empty();
  const iterator = pinned(leading.iter());
  const ownedIterator = pinned(owned.trailing.intoIter());
  let found: boolean = false;
  outer: {
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.isLine() && !comment.hasNewlineBefore()) {
        found = true;
        break outer;
      }
    }
    for (let comment = ownedIterator.next(); comment !== null; comment = ownedIterator.next()) {
      if (comment.isLine() && !comment.hasNewlineBefore()) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}
