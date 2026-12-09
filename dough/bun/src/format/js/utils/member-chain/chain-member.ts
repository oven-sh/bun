"use on demand";
"use among threads";
import { unreachable } from "../../../../../rust/core.ts";
import { type BlockIndent, group, lineSuffixBoundary, softBlockIndent, softLineBreak } from "../../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../../ir/formatter.ts";
import { exprAsChainElement } from "../../ast-nodes.ts";
import { CommentList, type OwnedComments } from "../../comments.ts";
import { FormatNonNullMarks, exprFmt } from "../../format.ts";
import { FormatArguments } from "../../print/call-like-expression/arguments.ts";
import { commentsInMemberAccessStay, writeLookup, writeLookupAfterItsComments } from "../../print/member-expression.ts";
import { typeArguments } from "../../print/type-parameters.ts";
import { asLeadingComments, asTrailingComments, formatLeadingCommentsFmt, formatTrailingCommentsFmt } from "../../trivia.ts";
import { FormatCallee, keepsCommentsAfterCallee, writeCommentsAfterCallee } from "../call-expression.ts";
import { commentsOfOutermostNode, hasComments } from "../typecast.ts";
import { flavorIsOxfmt } from "../../../options.ts";
import { type Expr, ExprKindTag } from "../../../../lint/ast/expr.ts";
import { NodeKind } from "../../../../lint/ast/walk.ts";
import { ExprTag } from "../../../../sema/hir.ts";

export const enum CallExpressionPosition {
  /** The `b()` in `a.b().c()` */
  Middle,
  /** The `c()` in `a.b.c()`: the root */
  End,
}

/** A link in a chain of member accesses and calls. Only what the link adds to its object or callee is printed for it. */
export const enum ChainMemberKind {
  /** `.b`, `.#b` */
  StaticMember,
  /** `(..)` */
  CallExpression,
  /** `[b]` */
  ComputedMember,
  /** `!`, `!!` */
  TSNonNullExpression,
  /** The head of the chain. */
  Node,
}
export type ChainMember =
  | { readonly isChainMember: true; readonly kind: ChainMemberKind.StaticMember; readonly value: Expr }
  | {
      readonly isChainMember: true;
      readonly kind: ChainMemberKind.CallExpression;
      readonly expression: Expr;
      readonly position: CallExpressionPosition;
    }
  | { readonly isChainMember: true; readonly kind: ChainMemberKind.ComputedMember; readonly value: Expr }
  | { readonly isChainMember: true; readonly kind: ChainMemberKind.TSNonNullExpression; readonly value: Expr }
  | { readonly isChainMember: true; readonly kind: ChainMemberKind.Node; readonly value: Expr };

export function chainMemberIsComputedExpression(self: ChainMember): boolean {
  "use inline";
  if (self.kind === ChainMemberKind.ComputedMember) return true;
  return false;
}

export function chainMemberExpr(self: ChainMember): Expr {
  const e =
    self.kind === ChainMemberKind.StaticMember
      ? self.value
      : self.kind === ChainMemberKind.TSNonNullExpression
        ? self.value
        : self.kind === ChainMemberKind.CallExpression
          ? self.expression
          : self.kind === ChainMemberKind.ComputedMember
            ? self.value
            : self.kind === ChainMemberKind.Node
              ? self.value
              : unreachable();
  return e;
}

/** The comments attached to the node that Prettier's `printedNodes` has for the link. */
export function chainMemberComments(self: ChainMember, f: Pinned<IrFormatterFormatter>): OwnedComments {
  if (self.kind === ChainMemberKind.Node) {
    const node = self.value;
    return commentsOfOutermostNode(node, f);
  }
  return f.comments().ofNode(exprAsChainElement(chainMemberExpr(self)));
}

/**
 * The comments that are printed before the link. For `[b]` oxfmt puts them between a line break and the `[`, and
 * `FormatComputedMemberExpressionWithoutObject` prints them.
 */
export function chainMemberLeadingComments(self: ChainMember, f: Pinned<IrFormatterFormatter>): CommentList {
  if (self.kind === ChainMemberKind.StaticMember) {
    const member = self.value;
    if (commentsInMemberAccessStay(f)) {
      const memberNameStart = member.memberNameStart();
      return memberNameStart !== null ? f.comments().ofName(memberNameStart).leading : CommentList.empty();
    }
  }
  if (self.kind === ChainMemberKind.ComputedMember && commentsInMemberAccessStay(f)) return CommentList.empty();
  return chainMemberComments(self, f).leading;
}

/** A call's `?.`, type arguments and arguments. */
function writeCallWithoutCallee(expression: Expr, f: Pinned<IrFormatterFormatter>): void {
  const call = expression.asCallLike();
  if (!(call !== null && expression.tag() === ExprTag.Call)) return;
  write(
    f,
    call.isOptional() ? "?." : null,
    typeArguments(call.typeArgs(), { kind: NodeKind.Expr, value: expression }),
    FormatArguments.fromCall(expression, call),
  );
}

/**
 * `(a?.b()) /* comment * /?.c()`: oxfmt drops the parentheses and prints the comment before the `?.c`, not after
 * `a?.b()`. `link` is the `a?.b()`.
 */
function commentsAfterInnerChainLeadNextLink(link: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (!(flavorIsOxfmt(f.options().flavor) && link.isChainRoot())) return false;
  const parent = link.parent();
  return parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Dot;
}

export function chainMemberFmt(self: ChainMember, f: Pinned<IrFormatterFormatter>): void {
  if (f.isQuiet()) {
    chainMemberWriteLink(self, f);
    return;
  }
  if (self.kind === ChainMemberKind.CallExpression && self.position === CallExpressionPosition.End) {
    // The last call's comments are printed around the whole chain.
    chainMemberWriteLink(self, f);
    return;
  }
  if (self.kind === ChainMemberKind.Node) {
    const callee = self.value;
    new FormatCallee(callee, true).fmt(f);
    return;
  }
  // A `prettier-ignore` comment has no effect on a link.
  const object2 = chainMemberExpr(self).object();
  if (object2 !== null && commentsAfterInnerChainLeadNextLink(object2, f)) {
    const comments = f.comments().ofNode(exprAsChainElement(object2)).trailing;
    formatLeadingCommentsFmt(asLeadingComments(comments), f);
  }
  formatLeadingCommentsFmt(asLeadingComments(chainMemberLeadingComments(self, f)), f);
  chainMemberWriteLink(self, f);
  const trailingComments = chainMemberComments(self, f).trailing;
  if (keepsCommentsAfterCallee(chainMemberExpr(self), true, f)) {
    writeCommentsAfterCallee(trailingComments, f);
    return;
  }
  if (!commentsAfterInnerChainLeadNextLink(chainMemberExpr(self), f)) {
    formatTrailingCommentsFmt(asTrailingComments(trailingComments), f);
  }
}

/** Prints what the link adds to its object or callee. */
function chainMemberWriteLink(self: ChainMember, f: Pinned<IrFormatterFormatter>): void {
  switch (self.kind) {
    case ChainMemberKind.StaticMember: {
      const member = self.value;
      if (commentsInMemberAccessStay(f)) {
        writeLookupAfterItsComments(member, f);
        return;
      }
      writeLookup(member, f);
      return;
    }
    case ChainMemberKind.TSNonNullExpression:
      new FormatNonNullMarks(self.value).fmt(f);
      return;
    case ChainMemberKind.CallExpression:
      writeCallWithoutCallee(self.expression, f);
      return;
    case ChainMemberKind.ComputedMember: {
      const member = self.value;
      const boundary = commentsInMemberAccessStay(f) ? lineSuffixBoundary() : null;
      write(f, boundary, new FormatComputedMemberExpressionWithoutObject(member));
      return;
    }
    case ChainMemberKind.Node: {
      const node = self.value;
      exprFmt(node, f);
      return;
    }
  }
}

/** oxfmt prints `a[0 /* comment * /]` like `a[b /* comment * /]`, so it can break after the `[`. */
function breaksAroundANumberWithComments(index: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor) && !f.isQuiet() && hasComments(index, f);
}

/** The `[b]` or `?.[b]` in `a[b]`. Prettier's `printMemberLookup`. */
export class FormatComputedMemberExpressionWithoutObject implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const member = this.value;
    const kind = member.kind();
    if (kind.kind !== ExprKindTag.Index) return;
    const index = kind.index;
    if (!f.isQuiet() && commentsInMemberAccessStay(f)) {
      const comments = f.comments().ofNode(exprAsChainElement(member)).dangling;
      if (!comments.isEmpty()) {
        write(f, softLineBreak(), asLeadingComments(comments));
      }
    }
    const optional = member.isOptional() ? "?." : null;
    if (index.kind().kind === ExprKindTag.Number && !breaksAroundANumberWithComments(index, f)) {
      write(f, optional, "[", index, "]");
      return;
    }
    group<[string | null, string, BlockIndent<Expr>, string]>([optional, "[", softBlockIndent(index), "]"]).fmt(f);
  }
}
