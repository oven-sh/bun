"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { group, inGroup, inSoftBlockIndent, sourceText, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, patAsAstNodes } from "../ast-nodes.ts";
import { CommentList } from "../comments.ts";
import { formatNode, patFmt } from "../format.ts";
import { ObjectPatternLikeKind, objectPatternLikeFmt } from "./object-pattern-like.ts";
import {
  DanglingIndentMode,
  FormatDanglingCommentsKind,
  danglingComments,
  formatDanglingCommentsFmt,
  formatDanglingCommentsWithSoftBlockIndent,
} from "../trivia.ts";
import { writeArrayNode } from "../utils/array.ts";
import { AssignmentLikeKind, assignmentLikeFmt } from "../utils/assignment-like.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import { type Pat, PatElem, PatKindTag, type PatProp } from "../../../lint/ast/pat.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";

export function writeBindingPattern(pat: Pat, f: Pinned<IrFormatterFormatter>): void {
  const kind = pat.kind();
  switch (kind.kind) {
    case PatKindTag.Missing:
      return;
    case PatKindTag.Ident:
      sourceText(pat.span()).fmt(f);
      return;
    case PatKindTag.Object: {
      if (!f.context.hasStackLeft()) return;
      const props = kind.value;
      objectPatternLikeFmt({ kind: ObjectPatternLikeKind.ObjectPattern, first: pat, second: props }, f);
      return;
    }
    case PatKindTag.Array: {
      if (!f.context.hasStackLeft()) return;
      const elements = kind.value;
      writeArrayPattern(pat, elements, f);
      return;
    }
  }
}

function writeArrayPattern(pat: Pat, elements: List<PatElem>, f: Pinned<IrFormatterFormatter>): void {
  write(f, "[");
  if (elements.isEmpty(PatElem)) {
    formatDanglingCommentsFmt(formatDanglingCommentsWithSoftBlockIndent(danglingComments(patAsAstNodes(pat))), f);
  } else {
    // `[, /* comment */]`: a hole isn't a node, so the comment dangles. Prettier's `printArray` prints it after the
    // elements.
    const danglingComments2 = f.isQuiet() ? CommentList.empty() : f.comments().ofNode(patAsAstNodes(pat)).dangling;
    const iterator = pinned(danglingComments2.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isLine()) {
        found = true;
        break;
      }
    }
    const element = elements.last(PatElem);
    const rest = element !== null && isRestElement(element) ? element : null;
    const count = elements.getLen(PatElem) - bitOf(rest !== null);
    inGroup(
      f,
      () => {
        inSoftBlockIndent(f, f2 => {
          if (count > 0) {
            const len = elements.getLen(PatElem);
            const iterator: Pinned<Iter<PatElem>> = elements.iter();
            const all = pinned(new Vec<PatElem | null>());
            let count2 = 0;
            while (count2 < count) {
              const element: PatElem | null = iterator.next(PatElem);
              if (element === null) break;
              count2++;
              all.push(element.pat() !== null ? element : null);
            }
            writeArrayNode<Lasting<(PatElem | null)[]>, PatElem>(len, all.all(), f2);
          }
          // Prettier's `printArrayItems`: each element is a group.
          if (rest !== null) group(rest).fmt(f2);
          formatDanglingCommentsFmt(
            {
              isFormatDanglingComments: true,
              kind: FormatDanglingCommentsKind.Comments,
              comments: danglingComments2,
              indent: DanglingIndentMode.None,
            },
            f2,
          );
        });
      },
      null,
      found,
    );
  }
  write(f, "]");
}

/** `left = right`, ESTree's `AssignmentPattern`. */
function writeAssignmentPattern(left: Pat, right: Expr, f: Pinned<IrFormatterFormatter>): void {
  write(f, group(left), space(), "=", space(), right);
}

/** `[...a = 1]` is an error, and typescript-estree's tree has `a = 1` for it. */
function isRestElement(element: PatElem): boolean {
  return element.isRest() && element.default() === null;
}

/** `a`, `a = 1`, `...a` in an array pattern. */
export function writeArrayPatternElement(element: PatElem, f: Pinned<IrFormatterFormatter>): void {
  const pat = element.pat();
  if (pat === null) return;
  if (isRestElement(element)) {
    const node: AstNodes = { kind: AstNodesKind.BindingRestElement, value: { kind: NodeKind.PatElem, value: element } };
    formatNode(node, f, f2 => {
      write(f2, "...", pat);
    });
    return;
  }
  const default_ = element.default();
  if (default_ !== null) {
    const node: AstNodes = { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatElem, value: element } };
    formatNode(node, f, f2 => {
      writeAssignmentPattern(pat, default_, f2);
    });
    return;
  }
  patFmt(pat, f);
}

/** `a`, `a: b`, `a = 1`, `a: b = 1`, `...a` in an object pattern. */
export function writeBindingProperty(property: PatProp, f: Pinned<IrFormatterFormatter>): void {
  if (property.isRest()) {
    write(f, "...", property.value());
    return;
  }
  assignmentLikeFmt({ kind: AssignmentLikeKind.BindingProperty, value: property }, f);
}

export function formatBindingPropertyValueFmt(self: PatProp, f: Pinned<IrFormatterFormatter>): void {
  const value = self.value();
  const default_ = self.default();
  if (default_ !== null) {
    // Includes the default's parentheses, as in ESTree.
    formatNode({ kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatProp, value: self } }, f, f2 => {
      writeAssignmentPattern(value, default_, f2);
    });
    return;
  }
  patFmt(value, f);
}
