"use on demand";
"use among threads";
import { type Line, group, inGroup, indent, softLineBreakOrSpace } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { typeNodeAsAstNodes } from "../ast-nodes.ts";
import { typeNodeFmt } from "../format.ts";
import { isInterfaceType, writeInterfaceType } from "./flow.ts";
import { type FormatLeadingComments, leadingComments } from "../trivia.ts";
import {
  hasLeadingOwnLineComment as utilsTypescriptHasLeadingOwnLineComment,
  isObjectLikeType,
  withoutLoneOperator,
} from "../utils/typescript.ts";
import { OperatorPosition, flavorIsOxfmt } from "../../options.ts";
import type { List } from "../../../lint/ast/index.ts";
import { TypeNode } from "../../../lint/ast/ty.ts";

/** `A & B` */
export function writeTsIntersectionType(ty: TypeNode, types: List<TypeNode>, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  if (f.file().isFlow && isInterfaceType(ty)) {
    writeInterfaceType(types, f);
    return;
  }
  const len = types.getLen(TypeNode);
  if (len === 1 && groupsSingleTypeIntersection(f)) {
    group<TypeNode | null>(types.first(TypeNode)).fmt(f);
    return;
  }
  if (len === 1) {
    write(f, types.first(TypeNode));
    return;
  }
  inGroup(f, f2 => {
    formatIntersectionTypes(types, f2);
  });
}

/**
 * oxfmt treats `& A` as an intersection, so it's a group: a block comment after the `&` that ends its line moves onto
 * `A`'s line if that fits. Prettier treats it as plain `A`.
 */
export function groupsSingleTypeIntersection(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * With the `&` at the start of the line, oxfmt keeps an own-line comment where it is, above the `&`. Prettier prints
 * it after the `&`.
 */
function ownLineCommentsStayAboveOperator(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * ```ts
 * } & // comment      } &
 * {                     // comment
 *                       {
 * ```
 *
 * Prettier is on the left: two object types stay on the `&`'s line no matter what's between them. oxfmt is on the
 * right.
 */
function commentAboveAnObjectTypeMovesItOffTheLine(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `printIntersectionType`: object types stay on the `&`'s line, and other types go on their own line if it
 * doesn't all fit.
 */
function formatIntersectionTypes(types: List<TypeNode>, f: Pinned<IrFormatterFormatter>): void {
  const isOperatorAtStart = f.options().experimentalOperatorPosition === OperatorPosition.Start;
  let isPrevObjectLike: boolean = false;
  let isChainIndented: boolean = false;
  let count = 0;
  for (const item of types.each(TypeNode)) {
    const i = count++;
    const isObjectLike = isObjectLikeType(item);
    const hasLeadingOwnLineComment = utilsTypescriptHasLeadingOwnLineComment(typeNodeAsAstNodes(withoutLoneOperator(item)), f);
    if (i === 0) {
      typeNodeFmt(item, f);
    } else if (isPrevObjectLike && isObjectLike && !(commentAboveAnObjectTypeMovesItOffTheLine(f) && hasLeadingOwnLineComment)) {
      if (isChainIndented) write(f, " & ", indent(item));
      else write(f, " & ", item);
    } else if (!(isPrevObjectLike || isObjectLike) || hasLeadingOwnLineComment) {
      if (isOperatorAtStart) {
        const commentsAbove =
          ownLineCommentsStayAboveOperator(f) && hasLeadingOwnLineComment
            ? leadingComments(typeNodeAsAstNodes(withoutLoneOperator(item)))
            : null;
        indent<[Line, FormatLeadingComments | null, string, TypeNode]>([softLineBreakOrSpace(), commentsAbove, "& ", item]).fmt(f);
      } else {
        indent<[string, Line, TypeNode]>([" &", softLineBreakOrSpace(), item]).fmt(f);
      }
    } else if (i > 1) {
      isChainIndented = true;
      write(f, " & ", indent(item));
    } else {
      write(f, " & ", item);
    }
    isPrevObjectLike = isObjectLike;
  }
}
