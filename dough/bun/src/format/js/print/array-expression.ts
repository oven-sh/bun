"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { group, softBlockIndent } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind } from "../ast-nodes.ts";
import { ArrayElementList } from "./array-element-list.ts";
import {
  type FormatDanglingComments,
  danglingComments,
  formatDanglingCommentsFmt,
  formatDanglingCommentsWithSoftBlockIndent,
} from "../trivia.ts";
import { Prop } from "../../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { List } from "../../../lint/ast/index.ts";

/** `[a, b]` */
export function writeArrayExpression(e: Expr, elements: List<Expr>, f: Pinned<IrFormatterFormatter>): void {
  const node: AstNodes = { kind: AstNodesKind.ArrayExpression, value: e };
  write(f, "[");
  if (elements.isEmpty(Expr)) {
    formatDanglingCommentsFmt(formatDanglingCommentsWithSoftBlockIndent(danglingComments(node)), f);
  } else {
    const groupId = f.groupId("array");
    let hasDanglingLineComment = !f.isQuiet();
    if (hasDanglingLineComment) {
      const iterator = pinned(f.comments().ofNode(node).dangling.iter());
      let found: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (next.isLine()) {
          found = true;
          break;
        }
      }
      hasDanglingLineComment = found;
    }
    const content = ArrayElementList.new(elements, groupId);
    const content2 = danglingComments(node);
    group(softBlockIndent<[ArrayElementList, FormatDanglingComments]>([content, content2]))
      .withGroupId(groupId)
      .withShouldExpand(hasDanglingLineComment || shouldBreak(elements))
      .fmt(f);
  }
  write(f, "]");
}

/**
 * Prettier's `shouldBreak` for an array: there are at least two elements, all are arrays or all are objects, and each
 * has at least two elements.
 */
function shouldBreak(elements: List<Expr>): boolean {
  if (elements.getLen(Expr) < 2) return false;
  let elements2 = elements.collect(Expr).all();
  for (;;) {
    const left = elements2;
    if (left.length > 0) elements2 = subarray(left, 1);
    if (left.length === 0) break;
    const element = left[0];
    const next = elements2.length > 0 ? elements2[0].kind() : null;
    const kind = element.kind();
    if (kind.kind === ExprKindTag.Array) {
      const inner = kind.value;
      if (!(inner.getLen(Expr) >= 2 && (next === null || (next !== null && next.kind === ExprKindTag.Array)))) return false;
    } else if (kind.kind === ExprKindTag.Object) {
      const props = kind.value;
      if (!(props.getLen(Prop) >= 2 && (next === null || (next !== null && next.kind === ExprKindTag.Object)))) return false;
    } else {
      return false;
    }
  }
  return true;
}
