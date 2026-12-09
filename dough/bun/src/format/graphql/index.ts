"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, startsWith } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { type Attached, attach } from "./comments.ts";
import { Tree, parse } from "./parser.ts";
import { Builder } from "./printer.ts";
import { calculateRange } from "./range.ts";
import { type FormatError, FormatErrorKind, ThrownFormatError, formatErrorBeforeNormalizingEndOfLine } from "../index.ts";
import { LineMode, TagKind } from "../ir/element.ts";
import { FormatElementKind } from "../ir/formatter.ts";
import { Scratch as IrRunScratch, print, writeWith } from "../ir/run.ts";
import { NO_COMMENTS } from "../js/comments.ts";
import { JsFormatContext } from "../js/context.ts";
import { FormatOptions, LineEnding, lineEndingAsBytes, lineEndingResolve } from "../options.ts";
import { Offsets, alignmentSize, normalizedLen, writeWithLineEnding } from "../range.ts";
import { Message, type SyntaxError, ThrownSyntaxErrorSyntaxError } from "../syntax-error.ts";
import { BOM, hasPragmaInHashComment } from "../text.ts";
import { Span } from "../../lint/span.ts";
import { endsWithIgnoreAsciiCase } from "../../lint/utils/text.ts";

const IS_GRAPHQL_PATH_TABLE: Lasting<Bytes[]> = [letters(".graphql"), letters(".gql"), letters(".graphqls")];

/** True if Prettier treats the file at `path` as GraphQL. */
export function isGraphqlPath(path: Bytes): boolean {
  "use inline";
  // Prettier's `getLanguageByFileName` compares the name in lower case.
  return IS_GRAPHQL_PATH_TABLE.some(x => endsWithIgnoreAsciiCase(path, x));
}

/** Allocations for formatting a text, reused for the next one. */
export class Scratch implements Value {
  constructor(
    readonly tree: Inline<Pinned<Tree>>,
    readonly attached: Inline<Pinned<Vec<Attached>>>,
    readonly document: Inline<Pinned<IrRunScratch>>,
  ) {}

  static default(): Scratch {
    "use inline";
    return new Scratch(Tree.default(), new Vec<Attached>(), IrRunScratch.default());
  }
}

/** Appends the formatted `text` to `out`: Prettier's `formatWithCursor`, without the cursor. */
export function format(text: Bytes, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): void {
  const first = startsWith(text, BOM) ? BOM.length : 0;
  const x = Offsets.new(text, first, options);
  const { start, end } = x;
  const text2 = cut(text, first);
  const base = pinned(options.clone());
  const options2 = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      lineEndingResolve(options.lineEnding, text2),
      base.lineWidth,
      base.quoteStyle,
      base.jsxQuoteStyle,
      base.quoteProperties,
      base.trailingCommas,
      base.semicolons,
      base.arrowParentheses,
      base.bracketSpacing,
      base.bracketSameLine,
      base.attributePosition,
      base.expand,
      base.experimentalOperatorPosition,
      base.experimentalTernaries,
      base.embeddedLanguageFormatting,
      base.proseWrap,
      base.htmlWhitespaceSensitivity,
      base.vueIndentScriptAndStyle,
      base.svelte,
      base.filepath,
      base.parser,
      /* rangeStart */ null,
      /* rangeEnd */ null,
      base.cursorOffset,
      base.insertPragma,
      base.requirePragma,
      base.checkIgnorePragma,
      base.isInMarkdown,
      base.isMdxJsx,
      base.isMdxEsSyntax,
      base.embeddedHtml,
      base.htmlTemplateDepth,
      base.isInHtmlFile,
      base.formatJavascript,
      base.parseJavascript,
      base.parseParts,
      base.inHtml,
      base.flavor,
      base.sortPackageJson,
      base.sortImports,
      base.jsdoc,
      base.tailwind,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  // The offsets after `\r\n` has become `\n`.
  const start2 = normalizedLen(first <= start && start <= text.length ? cut(text, first, start) : NOTHING);
  const end2 = normalizedLen(first <= end && end <= text.length ? cut(text, first, end) : NOTHING);
  const normalized = pinned(new Buf());
  let text3 = text2;
  if (containsChar(text3, 13)) {
    writeWithLineEnding(text3, letters("\n"), normalized);
    text3 = normalized.bytes();
  }
  if (
    (start2 >= end2 && text3.length !== 0) ||
    (options2.requirePragma && !hasPragmaInHashComment(text3, [letters("format"), letters("prettier")])) ||
    (options2.checkIgnorePragma && hasPragmaInHashComment(text3, [letters("noformat"), letters("noprettier")]))
  ) {
    out.add(text);
    return;
  }
  out.add(cut(text, 0, first));
  if (start2 > 0 || end2 < text3.length) {
    try {
      formatRange(text3, start2, end2, options2, scratch, out);
    } catch (e) {
      if (!(e instanceof ThrownFormatError)) throw e;
      throw new ThrownFormatError(formatErrorBeforeNormalizingEndOfLine(e.error, cut(text, first)));
    }
    return;
  }
  let withPragma: Pinned<Buf>;
  if (options2.insertPragma && !options2.requirePragma && !hasPragmaInHashComment(text3, [letters("format"), letters("prettier")])) {
    withPragma = concat(letters("# @format\n\n"), text3);
    text3 = withPragma.bytes();
  }
  try {
    formatNormalized(text3, 0, options2, scratch, out);
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    throw new ThrownFormatError(formatErrorBeforeNormalizingEndOfLine(e.error, cut(text, first)));
  }
}

/** Converts the parser's error. */
function toFormatError(error: SyntaxError): FormatError {
  "use inline";
  if (error.first === Message.NestedTooDeeply) return { kind: FormatErrorKind.NestedTooDeeply };
  return { kind: FormatErrorKind.SyntaxErrorAt, value: error };
}

/** Prettier's `formatRange` */
function formatRange(
  text: Bytes,
  start: usize,
  end: usize,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
): void {
  const result = parse(text, scratch.tree);
  let e: ThrownSyntaxErrorSyntaxError;
  if (result instanceof ThrownSyntaxErrorSyntaxError) {
    e = result;
    throw new ThrownFormatError(toFormatError(e.error));
  }
  const range = calculateRange(text, scratch.tree, start, end) ?? Span.default();
  const at = Math.min(range.start, text.length);
  const before = cut(text, 0, at);
  const rest = cut(text, at);
  const at2 = Math.min(range.len(), rest.length);
  const slice = cut(rest, 0, at2);
  const after = cut(rest, at2);
  const formatted = pinned(new Buf());
  const base = pinned(options.clone());
  const sliceOptions = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      LineEnding.Lf,
      base.lineWidth,
      base.quoteStyle,
      base.jsxQuoteStyle,
      base.quoteProperties,
      base.trailingCommas,
      base.semicolons,
      base.arrowParentheses,
      base.bracketSpacing,
      base.bracketSameLine,
      base.attributePosition,
      base.expand,
      base.experimentalOperatorPosition,
      base.experimentalTernaries,
      base.embeddedLanguageFormatting,
      base.proseWrap,
      base.htmlWhitespaceSensitivity,
      base.vueIndentScriptAndStyle,
      base.svelte,
      base.filepath,
      base.parser,
      base.rangeStart,
      base.rangeEnd,
      base.cursorOffset,
      base.insertPragma,
      base.requirePragma,
      base.checkIgnorePragma,
      base.isInMarkdown,
      base.isMdxJsx,
      base.isMdxEsSyntax,
      base.embeddedHtml,
      base.htmlTemplateDepth,
      base.isInHtmlFile,
      base.formatJavascript,
      base.parseJavascript,
      base.parseParts,
      base.inHtml,
      base.flavor,
      base.sortPackageJson,
      base.sortImports,
      base.jsdoc,
      base.tailwind,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  const alignment = alignmentSize(before, options.indentWidth);
  formatNormalized(slice, alignment, sliceOptions, scratch, formatted);
  const lineEnding = lineEndingAsBytes(options.lineEnding);
  writeWithLineEnding(before, lineEnding, out);
  writeWithLineEnding(trimJsWhitespace(formatted.bytes()), lineEnding, out);
  writeWithLineEnding(after, lineEnding, out);
}

/**
 * Prettier's `coreFormat`. `text` has no byte order mark and no `\r`. `alignment` is the number of columns that every
 * line is indented by.
 */
function formatNormalized(text: Bytes, alignment: usize, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): void {
  if (isAllJsWhitespace(text)) return;
  const { tree, attached, document } = scratch;
  const result = parse(text, tree);
  let e: ThrownSyntaxErrorSyntaxError;
  if (result instanceof ThrownSyntaxErrorSyntaxError) {
    e = result;
    throw new ThrownFormatError(toFormatError(e.error));
  }
  attach(text, tree, attached);
  // Prettier's `addAlignmentToDoc`. The line break makes the indentation take effect.
  const tabWidth = Math.max(options.indentWidth, 1);
  const levels = Math.trunc(alignment / tabWidth);
  const spaces = alignment % tabWidth;
  const mine = NO_COMMENTS();
  const context = pinned(JsFormatContext.withoutFile(options.clone(), mine));
  const root = writeWith(context, text, document, f => {
    if (spaces > 0) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartAlign, value: spaces } });
    for (let i = 0; i < levels; i++) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
    if (alignment > 0) f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
    const builder = pinned(new Builder(text, tree, attached.all(), f, /* isInTemplate */ false));
    builder.print(tree.root());
    for (let i = 0; i < levels; i++) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
    if (spaces > 0) {
      f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndAlign } });
      return;
    }
  });
  print(root, text, options, document, out);
}
