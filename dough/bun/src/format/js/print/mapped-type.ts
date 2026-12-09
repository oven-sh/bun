"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import {
  type Line,
  group,
  hardLineBreak,
  ifGroupBreaks,
  inGroup,
  inSoftBlockIndent,
  inSoftBlockIndentWithMaybeSpace,
  softLineBreakOrSpace,
  space,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { AstNodesKind } from "../ast-nodes.ts";
import { type CommentList, commentIsIndentableBlock } from "../comments.ts";
import { identifier } from "../format.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { sourceTextHasLineTerminatorAfterSkippingComments } from "../source-text.ts";
import { commentFmt } from "../trivia.ts";
import { Expand, FormatTrailingCommas, flavorIsOxfmt, formatTrailingCommasFmt } from "../../options.ts";
import type { CommentsComment } from "../../../lint/ast/comments.ts";
import { type Mapped, TypeKindTag, type TypeNode } from "../../../lint/ast/ty.ts";
import { MappedModifier } from "../../../sema/hir.ts";

/** Before a union with each type on its own line, oxfmt prints `K in // comment` and Prettier `K in  // comment`. */
function oneSpaceBeforeLineCommentAfterIn(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `{ readonly [K in T as N]?: V }` */
export function writeTsMappedType(ty: TypeNode, mapped: Mapped, f: Pinned<IrFormatterFormatter>): void {
  const param = mapped.param();
  const key = param.getName();
  // A mapped type with a line break after its `{` in the source stays broken.
  const shouldExpand =
    f.options().expand === Expand.Auto && sourceTextHasLineTerminatorAfterSkippingComments(f.sourceText(), (ty.span().start + 1) >>> 0);
  const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
    if (!f2.isQuiet()) {
      const danglingComments = f2.comments().ofNode({ kind: AstNodesKind.TSMappedType, value: ty }).dangling;
      writeCommentsBeforeBracket(danglingComments, f2);
    }
    switch (mapped.readonly()) {
      case MappedModifier.None:
        break;
      case MappedModifier.Add:
        write(f2, mapped.isReadonlyWithPlus() ? "+" : null, "readonly", space());
        break;
      default:
        write(f2, "-", "readonly", space());
        break;
    }
    const formatKey = (f3: Pinned<IrFormatterFormatter>): void => {
      // A comment trailing the key ends up after `in` and brings its own space. Prettier keeps the space after
      // `in` too.
      let commentBringsItsSpace: boolean =
        oneSpaceBeforeLineCommentAfterIn(f3) &&
        !f3.isQuiet() &&
        isSomeAnd(param.constraint(), constraint => constraint.kind().kind === TypeKindTag.Union);
      if (commentBringsItsSpace) {
        const iterator = pinned(f3.comments().ofName(key.span().start).trailing.iter());
        let found: boolean = false;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (next.hasNewlineAfter()) {
            found = true;
            break;
          }
        }
        commentBringsItsSpace = found;
      }
      write(f3, identifier(key), commentBringsItsSpace ? " in" : " in ", param.constraint());
      const nameType = mapped.nameType();
      if (nameType !== null) {
        write(f3, " as ", nameType);
        return;
      }
    };
    inGroup(f2, () => {
      write(f2, "[");
      inSoftBlockIndent(f2, formatKey);
      write(f2, "]");
    });
    switch (mapped.optional()) {
      case MappedModifier.None:
        break;
      case MappedModifier.Add:
        write(f2, mapped.isOptionalWithPlus() ? "+" : null, "?");
        break;
      default:
        write(f2, "-?");
        break;
    }
    const typeAnnotation = mapped.ty();
    if (typeAnnotation !== null) write(f2, ":", space(), typeAnnotation);
    // Types in a JavaScript file are Flow's, where a mapped type is a property of an object type.
    if (f2.file().isJs) {
      formatTrailingCommasFmt(FormatTrailingCommas.ES5, f2);
      return;
    }
    ifGroupBreaks(new OptionalSemicolon()).fmt(f2);
  };
  write(f, "{");
  inGroup(
    f,
    () => {
      inSoftBlockIndentWithMaybeSpace(f, formatInner, f.options().bracketSpacing);
    },
    null,
    shouldExpand,
    f.options().expand === Expand.Auto,
  );
  write(f, "}");
}

/**
 * The comments between the `{` and the `[`, each on its own line. The last one stays on the `[`'s line if it's there
 * in the source and fits.
 */
function writeCommentsBeforeBracket(comments: CommentList, f: Pinned<IrFormatterFormatter>): void {
  const iterator = pinned(comments.iter());
  const all = pinned(new Vec<CommentsComment>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  let allComments = all.all();
  for (;;) {
    const left = allComments;
    if (left.length > 0) allComments = subarray(left, 1);
    if (left.length === 0) break;
    const comment = left[0];
    f.commentsMut().markPrinted(comment);
    if (allComments.length > 0) {
      const next = allComments[0];
      if (next.span().start === comment.span().end && commentIsIndentableBlock(comment) && commentIsIndentableBlock(next)) {
        // Prettier's `mergeNestledJsdocComments`: `/** .. *//** .. */` is one comment.
        commentFmt(comment, f);
        continue;
      }
    }
    if (allComments.length > 0) write(f, comment, hardLineBreak());
    else if (allComments.length === 0 && comment.hasNewlineAfter()) write(f, comment, hardLineBreak());
    else group<[CommentsComment, Line]>([comment, softLineBreakOrSpace()]).fmt(f);
  }
}
