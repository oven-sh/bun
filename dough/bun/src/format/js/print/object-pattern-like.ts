"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { ownIteratorNext_2 } from "../../../common/traits.ts";
import { inGroup, inSoftBlockIndentWithMaybeSpace } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, exprAsAstNodes, exprAstParent, patAsAstNodes, patAstParent } from "../ast-nodes.ts";
import {
  type FormatSeparatedElement,
  type FormatSeparatedElementPatPatProp,
  formatSeparatedIterNext_AstListIterDeclPropDeclProp,
} from "../builders.ts";
import { shouldHugFunctionParameters } from "./parameters.ts";
import { danglingComments, formatDanglingCommentsFmt, formatDanglingCommentsWithSoftBlockIndent } from "../trivia.ts";
import { FormatTrailingCommas, TrailingSeparator, formatTrailingCommasTrailingSeparator } from "../../options.ts";
import { Prop } from "../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import { type Pat, PatKindTag, PatProp } from "../../../lint/ast/pat.ts";
import { PropKind } from "../../../sema/hir.ts";

/** A destructuring `{ a, b: c }`: a pattern or an assignment target. */
export const enum ObjectPatternLikeKind {
  ObjectPattern,
  ObjectAssignmentTarget,
}
export type ObjectPatternLike =
  | { readonly kind: ObjectPatternLikeKind.ObjectPattern; readonly first: Pat; readonly second: List<PatProp> }
  | { readonly kind: ObjectPatternLikeKind.ObjectAssignmentTarget; readonly first: Expr; readonly second: List<Prop> };

function objectPatternLikeNode(self: ObjectPatternLike): AstNodes {
  "use inline";
  if (self.kind === ObjectPatternLikeKind.ObjectPattern) {
    const pat = self.first;
    return patAsAstNodes(pat);
  }
  return exprAsAstNodes(self.first);
}

function objectPatternLikeIsEmpty(self: ObjectPatternLike): boolean {
  if (self.kind === ObjectPatternLikeKind.ObjectPattern) return self.second.isEmpty(PatProp);
  return self.second.isEmpty(Prop);
}

function objectPatternLikeParent(self: ObjectPatternLike): AstNodes {
  "use inline";
  if (self.kind === ObjectPatternLikeKind.ObjectPattern) {
    const pat = self.first;
    return patAstParent(pat);
  }
  return exprAstParent(self.first);
}

function objectPatternLikeIsInline(self: ObjectPatternLike): boolean {
  const parent = objectPatternLikeParent(self);
  let holds = self.kind === ObjectPatternLikeKind.ObjectPattern;
  if (holds) {
    if (parent.kind === AstNodesKind.FormalParameter) {
      holds = true;
    } else if (parent.kind === AstNodesKind.AssignmentPattern) {
      if (astNodesParent(parent).kind === AstNodesKind.FormalParameter) holds = true;
      else holds = false;
    } else {
      holds = false;
    }
  }
  return holds;
}

/** It's the function's only parameter, and breaks instead of the parentheses. */
function objectPatternLikeIsHuggedParameter(self: ObjectPatternLike, f: Pinned<IrFormatterFormatter>): boolean {
  const astNodes = objectPatternLikeParent(self);
  if (astNodes.kind === AstNodesKind.FormalParameter) {
    const param = astNodes.value;
    const func = param.func();
    if (func !== null && shouldHugFunctionParameters(func, false, f)) return true;
  }
  return false;
}

/**
 * Prettier's `shouldBreak` for patterns: some property's value is a pattern. Doesn't apply inside a function
 * parameter, unless the function is only a signature.
 */
function objectPatternLikeShouldBreakProperties(self: ObjectPatternLike): boolean {
  if (self.kind === ObjectPatternLikeKind.ObjectPattern) {
    const props = self.second;
    const astNodes = objectPatternLikeParent(self);
    if (astNodes.kind === AstNodesKind.CatchParameter || astNodes.kind === AstNodesKind.AssignmentPattern) {
      return false;
    } else if (astNodes.kind === AstNodesKind.FormalParameter) {
      const param = astNodes.value;
      if (param.default() !== null) return false;
      const func = param.func();
      if (func === null || func.hasBody()) return false;
    }
    let found: boolean = false;
    for (const property of props.each(PatProp)) {
      if (!property.isRest() && property.default() === null) {
        const kind = property.value().kind();
        if (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array) {
          found = true;
          break;
        }
      }
    }
    return found;
  }
  const props = self.second;
  const found = props.some(Prop, property => {
    if (property.kind() !== PropKind.Init) return false;
    const it = property.value();
    if (it !== null) {
      const kind = it.kind();
      return (kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) && it.isAssignmentTarget();
    }
    return false;
  });
  return found;
}

function objectPatternLikeIsInAssignmentLike(self: ObjectPatternLike): boolean {
  if (self.kind === ObjectPatternLikeKind.ObjectPattern) {
    if (objectPatternLikeParent(self).kind === AstNodesKind.VariableDeclarator) return true;
    return false;
  }
  const astNodes = objectPatternLikeParent(self);
  if (astNodes.kind === AstNodesKind.AssignmentExpression || astNodes.kind === AstNodesKind.VariableDeclarator) return true;
  return false;
}

function objectPatternLikeLayout(self: ObjectPatternLike, f: Pinned<IrFormatterFormatter>): ObjectPatternLayout {
  if (objectPatternLikeIsEmpty(self)) return { kind: ObjectPatternLayoutKind.Empty };
  if (objectPatternLikeShouldBreakProperties(self)) {
    if (objectPatternLikeIsHuggedParameter(self, f)) return { kind: ObjectPatternLayoutKind.Inline };
    return { kind: ObjectPatternLayoutKind.Group, expand: true };
  }
  if (objectPatternLikeIsInline(self) || objectPatternLikeIsInAssignmentLike(self)) return { kind: ObjectPatternLayoutKind.Inline };
  return { kind: ObjectPatternLayoutKind.Group, expand: false };
}

function objectPatternLikeWriteProperties(self: ObjectPatternLike, f: Pinned<IrFormatterFormatter>): void {
  // Nothing can follow a rest element, not even a comma.
  let hasTrailingRest: boolean;
  if (self.kind === ObjectPatternLikeKind.ObjectPattern) {
    const props = self.second;
    hasTrailingRest = props.last(PatProp)?.isRest() === true;
  } else {
    const props = self.second;
    const prop = props.last(Prop);
    hasTrailingRest = prop !== null && prop.kind() === PropKind.Spread;
  }
  const trailingSeparator = hasTrailingRest
    ? TrailingSeparator.Disallowed
    : formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f.options());
  const join = pinned(f.joinNodesWithSoftLine());
  if (self.kind === ObjectPatternLikeKind.ObjectPattern) {
    const props = self.second;
    join.entriesWithTrailingSeparator<PatProp, Pinned<Iter<PatProp>>, FormatSeparatedElementPatPatProp>(
      props.iter(),
      ",",
      trailingSeparator,
      ownIteratorNext_2,
    );
    return;
  }
  const props = self.second;
  join.entriesWithTrailingSeparator<Prop, Pinned<Iter<Prop>>, FormatSeparatedElement<Prop>>(
    props.iter(),
    ",",
    trailingSeparator,
    formatSeparatedIterNext_AstListIterDeclPropDeclProp,
  );
}

export function objectPatternLikeFmt(self: ObjectPatternLike, f: Pinned<IrFormatterFormatter>): void {
  const shouldInsertSpaceAroundBrackets = f.options().bracketSpacing;
  const formatProperties = (f2: Pinned<IrFormatterFormatter>): void => {
    inSoftBlockIndentWithMaybeSpace(
      f2,
      f3 => {
        objectPatternLikeWriteProperties(self, f3);
      },
      shouldInsertSpaceAroundBrackets,
    );
  };
  write(f, "{");
  const objectPatternLayout = objectPatternLikeLayout(self, f);
  switch (objectPatternLayout.kind) {
    case ObjectPatternLayoutKind.Empty:
      formatDanglingCommentsFmt(formatDanglingCommentsWithSoftBlockIndent(danglingComments(objectPatternLikeNode(self))), f);
      break;
    case ObjectPatternLayoutKind.Inline:
      formatProperties(f);
      break;
    case ObjectPatternLayoutKind.Group: {
      const expand = objectPatternLayout.expand;
      inGroup(f, formatProperties, null, expand);
      break;
    }
  }
  write(f, "}");
}

const enum ObjectPatternLayoutKind {
  /** The properties are a group. */
  Group,
  /** No properties. */
  Empty,
  /** The properties break with the enclosing group: the pattern is a parameter or the left side of an assignment. */
  Inline,
}
type ObjectPatternLayout =
  | { readonly kind: ObjectPatternLayoutKind.Group; readonly expand: boolean }
  | { readonly kind: ObjectPatternLayoutKind.Empty }
  | { readonly kind: ObjectPatternLayoutKind.Inline };
