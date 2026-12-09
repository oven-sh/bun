"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { CursorRegion } from "../cursor.ts";
import { FormatErrorKind, ThrownFormatError } from "../index.ts";
import type { Interned } from "./element.ts";
import { FormatterBuffers, IrFormatterFormatter } from "./formatter.ts";
import { PrinterBuffers, PrinterOptions, ThrownPrintError, formatErrorFrom, print as printerPrint } from "./printer/index.ts";
import { AST_KIND_NAMES } from "../js/ast-nodes.ts";
import { list } from "../js/attach/debug.ts";
import { Options, markerFmt, placementFmt } from "../js/attach/index.ts";
import { castParens, forFile } from "../js/comments.ts";
import { JsFormatContext, hasBabelTree } from "../js/context.ts";
import { DebugComments, type FormatOptions } from "../options.ts";
import type { File } from "../../lint/runner.ts";

/** All the allocations needed to format a file, reused for the next file. */
export class Scratch implements Value {
  constructor(
    readonly formatter: Inline<Pinned<FormatterBuffers>>,
    readonly printer: Inline<Pinned<PrinterBuffers>>,
    /** One line for each comment of the last file that wasn't printed. */
    readonly unprintedComments: Inline<Pinned<Buf>>,
    /** Their ids, for the second pass. */
    readonly unprintedCommentIds: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): Scratch {
    "use inline";
    return new Scratch(
      FormatterBuffers.default(),
      PrinterBuffers.default(),
      /* unprintedComments */ new Buf(),
      /* unprintedCommentIds */ new Vec<u32>(),
    );
  }
}

/**
 * Formats `file` by printing the document that `write` writes, and appends the text to `out`. Returns the offsets of
 * both ends of `cursor` in the appended text.
 *
 * Every comment is owned by a node or a name, and the code that writes the owner has to write the comment. Prettier
 * throws if a comment is left over. Here the file is formatted a second time, and the statement or class member that
 * contains such a comment writes it after itself. The comment moves, but the file gets formatted.
 * `--debug-unprinted-comments` lists these comments.
 */
export function formatWithMarks(
  file: File,
  options: Pinned<FormatOptions>,
  cursor: Pinned<CursorRegion>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
  write: (a: File, b: Pinned<IrFormatterFormatter>) => void,
): [u32 | null, u32 | null] {
  if (options.debugComments === DebugComments.Owners) {
    const babelTree = hasBabelTree(file, options);
    const attachOptions = new Options(babelTree, options.experimentalTernaries, options.flavor);
    const parens = pinned(castParens(file, options.flavor, babelTree));
    list(file, parens.all(), attachOptions, out);
    return [null, null];
  }
  let root = caught(() => writeDocument(file, options, cursor, scratch, new Vec<u32>(), write), ThrownFormatError);
  if ((options.debugComments as DebugComments) === DebugComments.Unprinted) {
    out.add(scratch.unprintedComments.bytes());
    scratch.unprintedComments.length = 0;
    return [null, null];
  }
  if (root instanceof ThrownFormatError && root.error.kind === FormatErrorKind.InvalidDocument) {
    const commentsWithoutPrinter = pinned(scratch.unprintedCommentIds.taken());
    const result = caught(() => writeDocument(file, options, cursor, scratch, commentsWithoutPrinter, write), ThrownFormatError);
    root = result;
  }
  if (root instanceof ThrownFormatError) throw root;
  print(root, file.hir.text, options, scratch, out);
  return [scratch.printer.marks[0], scratch.printer.marks[1]];
}

/** Prints the document `root`, as returned by `writeWith`, and appends the text to `out`. */
export function print(root: Interned, source: Bytes, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): void {
  const printerOptions = PrinterOptions.new(options, source);
  const result = printerPrint(root, scratch.formatter.storage, source, printerOptions, scratch.printer, out);
  let e: ThrownPrintError;
  if (result instanceof ThrownPrintError) {
    e = result;
    throw new ThrownFormatError(formatErrorFrom(e.error));
  }
}

function writeDocument(
  file: File,
  options: Pinned<FormatOptions>,
  cursor: Pinned<CursorRegion>,
  scratch: Pinned<Scratch>,
  commentsWithoutPrinter: Pinned<Vec<u32>>,
  write: (a: File, b: Pinned<IrFormatterFormatter>) => void,
): Interned {
  if (file.hasParseErrors) throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
  const comments = forFile(file, options);
  const context = pinned(JsFormatContext.new(file, options.clone(), comments));
  context.cursor = cursor;
  context.commentsWithoutPrinter.become(commentsWithoutPrinter);
  return writeWith(context, file.hir.text, scratch, f => {
    write(file, f);
  });
}

/**
 * Calls `write` to write a document whose source text is `source`. For text that isn't JavaScript, `context` is one
 * [without a file](JsFormatContext::without_file).
 */
export function writeWith(
  context: Pinned<JsFormatContext>,
  source: Bytes,
  scratch: Pinned<Scratch>,
  write: (a: Pinned<IrFormatterFormatter>) => void,
): Interned {
  const buffers = pinned(scratch.formatter.moved());
  scratch.formatter.become(FormatterBuffers.default());
  buffers.makeRoomForDocumentOf(source);
  const formatter = pinned(IrFormatterFormatter.new(context, source, buffers));
  write(formatter);
  return finish(formatter, scratch);
}

/** Hands `formatter`'s buffers back to `scratch` and returns the document's range. */
function finish(formatter: Pinned<IrFormatterFormatter>, scratch: Pinned<Scratch>): Interned {
  const ranOutOfStack = formatter.context.ranOutOfStack;
  scratch.unprintedComments.length = 0;
  scratch.unprintedCommentIds.length = 0;
  const end = formatter.context.comments.count();
  for (let comment = 0; comment < end; comment++) {
    const formatterComment = formatter.context.comments.comment(comment);
    if (formatterComment === null) continue;
    if (formatter.context.comments.isPrinted(formatterComment)) continue;
    scratch.unprintedCommentIds.push(formatterComment.id);
    const attachment = formatter.context.comments.attachment(formatterComment);
    if (attachment === null) continue;
    const at = attachment.ownerKind;
    const owner = at < AST_KIND_NAMES.length ? AST_KIND_NAMES[at] : "Name";
    const span = formatterComment.span();
    const start = span.start;
    const formatterCommentSpan = formatterComment.span();
    const formatter2 = new Formatter();
    placementFmt(attachment.placement, formatter2);
    const formatter3 = new Formatter();
    markerFmt(attachment.marker, formatter3);
    const out = scratch.unprintedComments;
    out.addDigits(start);
    out.push(32);
    out.addDigits(formatterCommentSpan.end);
    out.push(32);
    out.addText(formatter2.text);
    out.push(32);
    out.addText(owner);
    out.push(32);
    out.addText(formatter3.text);
    out.push(10);
  }
  const [root, buffers]: [Interned, Pinned<FormatterBuffers>] = formatter.finish();
  scratch.formatter.become(buffers);
  if (ranOutOfStack) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  // Prettier's `ensureAllCommentsPrinted`. Better to leave a file unformatted than to drop one of its comments.
  if (scratch.unprintedCommentIds.length !== 0) throw new ThrownFormatError({ kind: FormatErrorKind.InvalidDocument });
  return root;
}
