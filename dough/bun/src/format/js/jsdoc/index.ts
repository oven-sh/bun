"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { letters } from "dough";
import { contains, split } from "../../../bun-core/string/immutable.ts";
import { hardLineBreak, lineSuffixBoundary } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { FormattedJsdocKind, formatJsdocComment } from "./serialize.ts";
import { sourceTextTextFor } from "../source-text.ts";
import type { JsdocOptions } from "../../options.ts";
import { Stack } from "../../stack.ts";
import type { CommentsComment } from "../../../lint/ast/comments.ts";
import { jsDocsAt } from "../../../lint/ast/jsdoc.ts";
import { Span } from "../../../lint/span.ts";

/**
 * Writes the formatted `comment` if the `jsdoc` option is set and it's a JSDoc comment that formatting changes.
 * Returns true if it wrote it.
 */
export function writeComment(comment: CommentsComment, f: Pinned<IrFormatterFormatter>): boolean {
  const options = f.options().jsdoc;
  if (options === null) return false;
  const stack: Gc<Ref<Pinned<Stack>>> = new Ref<Pinned<Stack>>(Stack.forTree());
  const isWritten = writeFormatted(comment, options, stack.value, f);
  f.context.ranOutOfStack ||= stack.value.getRanOut();
  return isWritten;
}

function writeFormatted(comment: CommentsComment, options: JsdocOptions, stack: Pinned<Stack>, f: Pinned<IrFormatterFormatter>): boolean {
  const content = sourceTextTextFor(f.sourceText(), comment.span());
  if (!startsWithText(content, "/**")) return false;
  const docs = f.file();
  // `/*****/` isn't a JSDoc comment.
  const first = jsDocsAt(docs, comment.span().start);
  if (!(first !== null && !first.isAllAsterisks())) return false;
  const before = sourceTextTextFor(f.sourceText(), Span.before(0, comment.span()));
  const tabWidth = f.options().indentWidth;
  let sum: usize = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const byte = before[i];
    if (!(byte === 32 || byte === 9)) break;
    sum += byte === 9 ? tabWidth : 1;
  }
  const availableWidth = Math.max(f.options().lineWidth - sum, 0);
  const formatted = formatJsdocComment(first, f.file(), options, f.options(), availableWidth, stack);
  if (formatted === null) return false;
  let holds: boolean;
  if (formatted.kind === FormattedJsdocKind.SingleLine || formatted.kind === FormattedJsdocKind.MultiLine) {
    const text = formatted.value;
    // Removing an escape or a space could produce a `*/`, which would end the comment early.
    holds = !contains(text.bytes(), letters("*/"));
  } else {
    holds = true;
  }
  const formattedJsdoc = holds ? formatted : null;
  if (formattedJsdoc === null) return false;
  if (!(formattedJsdoc !== null && formattedJsdoc.kind === FormattedJsdocKind.Empty)) {
    if (formattedJsdoc !== null && formattedJsdoc.kind === FormattedJsdocKind.SingleLine) {
      const line = formattedJsdoc.value;
      write(f, "/** ");
      f.writeText(line.bytes(), null);
      write(f, " */");
    } else {
      if (!(formattedJsdoc !== null && formattedJsdoc.kind === FormattedJsdocKind.MultiLine)) unreachable();
      const lines = formattedJsdoc.value;
      const lines2 = lines.bytes();
      write(f, lineSuffixBoundary(), "/**");
      // See `Comment.fmt`. Without the boundary, a pending line suffix comment would be printed after the `/**`.
      const iterator = split(lines2, letters("\n"));
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        write(f, hardLineBreak(), " *");
        if (line.length !== 0) {
          write(f, " ");
          f.writeText(line, null);
        }
      }
      write(f, hardLineBreak(), " */");
    }
  }
  return true;
}

// From src/format/js/jsdoc/mod.rs:
// oxfmt's `jsdoc` option: formats JSDoc comments the way
// [prettier-plugin-jsdoc](https://github.com/hosseinmd/prettier-plugin-jsdoc) does.
//
// This follows `oxc_formatter`'s `formatter/jsdoc`, which is under the MIT license. `File::jsdoc` parses the comments,
// and this crate's Markdown parser parses the descriptions.
