"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { inGroup, inSoftBlockIndentWithMaybeSpace, softBlockIndent } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  astNodesParent,
  exprAsAstNodes,
  funcAsAstNodes,
  typeNodeAsAstNodes,
  typeNodeAstParent,
} from "../ast-nodes.ts";
import { FormatSeparatedIter, FormatSeparatedOptions } from "../builders.ts";
import { FormatObjectMember } from "./expressions.ts";
import { shouldHugFunctionParameters } from "./parameters.ts";
import { writeTsSignatures } from "./ts-types.ts";
import { sourceTextContainsNewline, sourceTextHasNewlineInRange } from "../source-text.ts";
import { danglingComments, formatDanglingCommentsFmt, formatDanglingCommentsWithSoftBlockIndent } from "../trivia.ts";
import { Expand, FormatTrailingCommas, flavorIsOxfmt, formatTrailingCommasTrailingSeparator } from "../../options.ts";
import { Member, Prop } from "../../../lint/ast/decl.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import type { TypeNode } from "../../../lint/ast/ty.ts";
import { Span } from "../../../lint/span.ts";

/** `{ .. }`: an object literal or a type literal. */
export const enum ObjectLikeKind {
  ObjectExpression,
  TSTypeLiteral,
}
export type ObjectLike =
  | { readonly kind: ObjectLikeKind.ObjectExpression; readonly first: Expr; readonly second: List<Prop> }
  | { readonly kind: ObjectLikeKind.TSTypeLiteral; readonly first: TypeNode; readonly second: List<Member> };

function objectLikeSpan(self: ObjectLike): Span {
  if (self.kind === ObjectLikeKind.ObjectExpression) return self.first.spannedSpan();
  return self.first.spannedSpan();
}

function objectLikeNode(self: ObjectLike): AstNodes {
  "use inline";
  if (self.kind === ObjectLikeKind.ObjectExpression) return exprAsAstNodes(self.first);
  return typeNodeAsAstNodes(self.first);
}

/** True if it's the type of a function's only parameter: `const fn = ({ foo }: { foo: string }) => {}`. */
export function objectLikeShouldHug(self: ObjectLike, f: Pinned<IrFormatterFormatter>): boolean {
  if (self.kind !== ObjectLikeKind.TSTypeLiteral) return false;
  const annotation = typeNodeAstParent(self.first);
  if (annotation.kind !== AstNodesKind.TSTypeAnnotation) return false;
  const astNodes = astNodesParent(annotation);
  if (astNodes.kind === AstNodesKind.FormalParameter) {
    const param = astNodes.value;
    if (param.default() === null) {
      const func = param.func();
      return func !== null && shouldHugFunctionParameters(func, false, f);
    }
  }
  if (astNodes.kind === AstNodesKind.TSThisParameter) {
    const param = astNodes.value;
    const func = param.func();
    return func !== null && funcAsAstNodes(func).kind === AstNodesKind.Function && shouldHugFunctionParameters(func, false, f);
  }
  return false;
}

/**
 * `({⏎ a⏎}: {⏎ /* comment * /⏎}) => {}`: in Prettier a hugged type that contains only block comments doesn't get
 * its own group.
 */
function objectLikeBreaksWithPattern(self: ObjectLike, f: Pinned<IrFormatterFormatter>): boolean {
  if (flavorIsOxfmt(f.options().flavor) || f.isQuiet()) return false;
  const comments = f.comments().ofNode(objectLikeNode(self)).dangling;
  let isEmpty = !comments.isEmpty();
  if (isEmpty) {
    const iterator = pinned(comments.iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isLine()) {
        found = false;
        break;
      }
    }
    isEmpty = found;
  }
  return isEmpty && objectLikeShouldHug(self, f);
}

function objectLikeFirstMemberStart(self: ObjectLike): u32 | null {
  if (self.kind === ObjectLikeKind.ObjectExpression) {
    const props = self.second;
    const prop = props.first(Prop);
    return prop !== null ? prop.span().start : null;
  }
  const members = self.second;
  const member = members.first(Member);
  return member !== null ? member.span().start : null;
}

function objectLikeWriteMembers(self: ObjectLike, f: Pinned<IrFormatterFormatter>): void {
  if (self.kind === ObjectLikeKind.ObjectExpression) {
    const props = self.second;
    const trailingSeparator = formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f.options());
    const iterator: Pinned<Iter<Prop>> = props.iter();
    const room = pinned(f.joinNodesWithSoftLine());
    const all = pinned(new Vec<FormatObjectMember>());
    for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) all.push(new FormatObjectMember(next));
    const entries = pinned(
      new FormatSeparatedIter<Lasting<FormatObjectMember[]>, FormatObjectMember>(
        /* next */ null,
        /* inner */ all.all(),
        /* separator */ ",",
        FormatSeparatedOptions.default(),
      ).withTrailingSeparator(trailingSeparator),
    );
    for (let content = entries.iteratorNext(); content !== null; content = entries.iteratorNext()) room.entry(content.span(), content);
    return;
  }
  const members = self.second;
  writeTsSignatures(members, f);
}

export function objectLikeFmt(self: ObjectLike, f: Pinned<IrFormatterFormatter>): void {
  write(f, "{");
  const firstMemberStart = objectLikeFirstMemberStart(self);
  if (firstMemberStart !== null) {
    // An object with a line break after its `{` in the source stays broken.
    const beforeFirst = Span.new(objectLikeSpan(self).start, firstMemberStart);
    const shouldExpand2 =
      f.options().expand === Expand.Auto &&
      (flavorIsOxfmt(f.options().flavor)
        ? sourceTextContainsNewline(f.sourceText(), beforeFirst)
        : sourceTextHasNewlineInRange(f.sourceText(), beforeFirst));
    const members = (f2: Pinned<IrFormatterFormatter>): void => {
      objectLikeWriteMembers(self, f2);
    };
    if (objectLikeShouldHug(self, f)) {
      inSoftBlockIndentWithMaybeSpace(f, members, f.options().bracketSpacing);
    } else {
      inGroup(
        f,
        () => {
          inSoftBlockIndentWithMaybeSpace(f, members, f.options().bracketSpacing);
        },
        null,
        shouldExpand2,
        f.options().expand === Expand.Auto,
      );
    }
  } else if (objectLikeBreaksWithPattern(self, f)) {
    softBlockIndent(danglingComments(objectLikeNode(self))).fmt(f);
  } else {
    formatDanglingCommentsFmt(formatDanglingCommentsWithSoftBlockIndent(danglingComments(objectLikeNode(self))), f);
  }
  write(f, "}");
}
