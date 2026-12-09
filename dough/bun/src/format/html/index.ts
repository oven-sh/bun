"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, endsWithText, isText, kept, lower, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { failsWith, failureOf } from "../../../rust/core.ts";
import { at2, with2 } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { count } from "../../bun-core/string/immutable.ts";
import { crlfAsLf, trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { Scratch as FormatCssScratch } from "../css/index.ts";
import { type Region, RegionKind, cursorInFormattedText, cursorInRegion, cursorOffsetInBytes } from "../cursor.ts";
import { parse as formatFrontMatterParse } from "../front-matter.ts";
import { printerWriteAngularExpression } from "./angular.ts";
import { Kind } from "./ast.ts";
import { type Cursor, CursorKind, cursorRegion as cursorCursorRegion, locate } from "./cursor.ts";
import { wouldRepeatSubstitution } from "./in-js.ts";
import { Hug, type Parse, newParse, sortedScript } from "./js.ts";
import { ParseErrorKind, ThrownHtmlParseParseError, parse as htmlParseParse } from "./parse.ts";
import { preprocess } from "./preprocess.ts";
import { Printer } from "./printer.ts";
import { withSortedClasses } from "./tailwind.ts";
import { Tree } from "./utilities.ts";
import { hasSameContent as verifyHasSameContent } from "./verify.ts";
import { Writer } from "./writer.ts";
import { FormatErrorKind, ThrownFormatError } from "../index.ts";
import type { Interned } from "../ir/element.ts";
import type { IrFormatterFormatter } from "../ir/formatter.ts";
import { Scratch as IrRunScratch, print, writeWith } from "../ir/run.ts";
import { NO_COMMENTS } from "../js/comments.ts";
import { JsFormatContext } from "../js/context.ts";
import type { SortImports } from "../js/sort-imports/index.ts";
import { type Code, Flavor, FormatOptions, HtmlRoot, InHtml, QuoteStyle, lineEndingAsBytes, lineEndingResolve } from "../options.ts";
import { Offsets, normalizedLen, writeWithLineEnding } from "../range.ts";
import { BOM } from "../text.ts";
import type { File } from "../../lint/runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { init } from "../../model/core/util.ts";

/** Prettier's `parser` option. */
export const enum ParserKind {
  Html,
  Angular,
  Vue,
  Lwc,
  Mjml,
  /**
   * `__ng_action`, `__ng_binding`, `__ng_directive`, `__ng_interpolation`: the text is an Angular expression with no
   * HTML around it.
   */
  AngularExpression,
}
export type Parser =
  | { readonly kind: ParserKind.Html }
  | { readonly kind: ParserKind.Angular }
  | { readonly kind: ParserKind.Vue }
  | { readonly kind: ParserKind.Lwc }
  | { readonly kind: ParserKind.Mjml }
  | { readonly kind: ParserKind.AngularExpression; readonly value: HtmlRoot };

export function parserFromName(name: Bytes): Parser | null {
  if (isText(name, "html")) return { kind: ParserKind.Html };
  if (isText(name, "angular")) return { kind: ParserKind.Angular };
  if (isText(name, "vue")) return { kind: ParserKind.Vue };
  if (isText(name, "lwc")) return { kind: ParserKind.Lwc };
  if (isText(name, "mjml")) return { kind: ParserKind.Mjml };
  if (isText(name, "__ng_action")) return { kind: ParserKind.AngularExpression, value: HtmlRoot.NgAction };
  if (isText(name, "__ng_binding")) return { kind: ParserKind.AngularExpression, value: HtmlRoot.NgBinding };
  if (isText(name, "__ng_directive")) return { kind: ParserKind.AngularExpression, value: HtmlRoot.NgDirective };
  if (isText(name, "__ng_interpolation")) return { kind: ParserKind.AngularExpression, value: HtmlRoot.NgInterpolation };
  return null;
}

/** Returns the parser Prettier infers from a file name, or `null` if it's none of these languages. */
export function parserForPath(path: Bytes): Parser | null {
  const lower2 = pinned(mappedBytes(path, lower));
  let found: [Bytes, Parser] | null = null;
  for (const item of EXTENSIONS) {
    const extension = item[0];
    if (endsWith(lower2.bytes(), extension)) {
      found = item;
      break;
    }
  }
  const parser = found !== null ? found[1] : null;
  return parser;
}

const EXTENSIONS: Lasting<[Bytes, Parser][]> = [
  [letters(".component.html"), { kind: ParserKind.Angular }],
  [letters(".html"), { kind: ParserKind.Html }],
  [letters(".hta"), { kind: ParserKind.Html }],
  [letters(".htm"), { kind: ParserKind.Html }],
  [letters(".html.hl"), { kind: ParserKind.Html }],
  [letters(".inc"), { kind: ParserKind.Html }],
  [letters(".xht"), { kind: ParserKind.Html }],
  [letters(".xhtml"), { kind: ParserKind.Html }],
  [letters(".mjml"), { kind: ParserKind.Mjml }],
  [letters(".vue"), { kind: ParserKind.Vue }],
];

/** Allocations for formatting a text, reused for the next one. */
export class Scratch implements Value {
  constructor(readonly document: Inline<Pinned<IrRunScratch>>) {}

  static default(): Scratch {
    "use inline";
    return new Scratch(IrRunScratch.default());
  }
}

/** The `options` that Prettier's functions receive. */
export class Options implements Value {
  constructor(
    readonly parser: Parser,
    /** `originalText`, where every line break is `\n`. */
    public originalText: Bytes,
    readonly format: Pinned<FormatOptions>,
    readonly filepath: Bytes | null,
    /** True if there's a `parentParser`, that is, the text is embedded in another language. */
    readonly hasParentParser: boolean,
    /** The flavor that scripts are formatted in. */
    readonly scriptFlavor: Flavor,
  ) {}
}

/** `/^\s*<!--\s*@(?:a|b)\s*-->/.test(text)` */
function hasPragma(text: Bytes, pragmas: [Bytes, Bytes]): boolean {
  const f = (): true | null => {
    const rest = stripPrefix(trimJsWhitespaceStart(text), "<!--");
    if (rest === null) return null;
    const rest2 = stripPrefix(trimJsWhitespaceStart(rest), "@");
    if (rest2 === null) return null;
    let rest3: Bytes | null = null;
    for (const item of [pragmas[0], pragmas[1]] as const) {
      const text = stripPrefixBytes(rest2, item);
      if (text !== null && startsWithText(trimJsWhitespaceStart(text), "-->")) {
        rest3 = text;
        break;
      }
    }
    return rest3 !== null || null;
  };
  return f() !== null;
}

/**
 * Returns the text to parse, which is `text` with its front matter replaced with spaces so that all offsets stay
 * valid, and the front matter's length.
 */
export function withoutFrontMatter(text: Bytes): [Cow<Bytes, Pinned<Buf>>, usize | null] {
  const frontMatter = formatFrontMatterParse(text);
  if (frontMatter === null) return [{ kind: CowKind.Borrowed, value: text }, null];
  const len = frontMatter.end;
  const blanked = pinned(Buf.of(text));
  for (let i = 0; i < len; i++) if (blanked.room[i] !== 10) blanked.room[i] = ch(" ");
  return [{ kind: CowKind.Owned, value: blanked }, len];
}

/**
 * Returns the text to format: `text` without its byte order mark, with every line break as `\n`, and with the pragma
 * inserted if requested. Also returns whether only a range of it is formatted. Returns `null` if the text stays as it
 * is, because of a pragma or because the range is empty.
 */
function preparedText(text: Bytes, options: Pinned<FormatOptions>): [Cow<Bytes, Pinned<Buf>>, boolean] | null {
  const first = startsWith(text, BOM) ? BOM.length : 0;
  const x = Offsets.new(text, first, options);
  const { start, end } = x;
  const start2 = normalizedLen(first <= start && start <= text.length ? cut(text, first, start) : NOTHING);
  const end2 = normalizedLen(first <= end && end <= text.length ? cut(text, first, end) : NOTHING);
  const text2 = crlfAsLf(cut(text, first));
  const hasFormatPragma =
    (options.requirePragma || options.insertPragma) && hasPragma(cowDeref_U8s(text2), [letters("format"), letters("prettier")]);
  if (
    (start2 >= end2 && cowDeref_U8s(text2).length !== 0) ||
    (options.requirePragma && !hasFormatPragma) ||
    (options.checkIgnorePragma && hasPragma(cowDeref_U8s(text2), [letters("noformat"), letters("noprettier")]))
  )
    return null;
  const isRange = start2 > 0 || end2 < cowDeref_U8s(text2).length;
  const x2 = !isRange && options.insertPragma && !options.requirePragma && !hasFormatPragma;
  return x2
    ? [{ kind: CowKind.Owned, value: pinned(concat(letters("<!-- @format -->\n\n"), cowDeref_U8s(text2))) }, false]
    : [text2, isRange];
}

/** True if `after`, the result of formatting `before` with `options`, has the same content as `before`. */
function keepsContent(before: Bytes, after: Bytes, parser: Parser, options: Pinned<FormatOptions>): boolean {
  const after2 = crlfAsLf(stripPrefixBytes(after, BOM) ?? after);
  const text = preparedText(before, options);
  return (
    text === null ||
    trimJsWhitespace(cowDeref_U8s(text[0])).length === 0 ||
    verifyHasSameContent(cowDeref_U8s(text[0]), cowDeref_U8s(after2), parser)
  );
}

/**
 * Like `keepsContent`, but tolerates changes to imports, JSDoc comments and classes if `options` asks for them. See
 * `verify.rs`.
 */
export function hasSameContent(before: Bytes, after: Bytes, parser: Parser, options: Pinned<FormatOptions>): boolean {
  if (parser.kind === ParserKind.AngularExpression || keepsContent(before, after, parser, options)) return true;
  if (options.sortImports === null && options.jsdoc === null && options.tailwind === null) return false;
  // Two imports of a module can be merged, words in a JSDoc comment can change, and a duplicate class is removed. So
  // compare against the output without those options.
  const base = pinned(options.clone());
  const plain = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      base.lineEnding,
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
      /* sortImports */ null,
      /* jsdoc */ null,
      /* tailwind */ null,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  const scratch = pinned(Scratch.default());
  const formatted = pinned(new Buf());
  const result = failureOf(() => format(NOTHING, before, parser, plain, scratch, formatted), ThrownFormatError);
  return !(result instanceof ThrownFormatError) && keepsContent(before, formatted.bytes(), parser, plain);
}

/**
 * True if oxfmt formats the scripts itself in a text parsed with `parser`. It leaves the HTML and all other embedded
 * code to Prettier.
 */
function isVueFile(options: Pinned<FormatOptions>, parser: Parser): boolean {
  return parser.kind === ParserKind.Vue && !options.isInMarkdown;
}

/** Returns `options` adjusted for a text parsed with `parser`. */
export function optionsOfHost(options: Pinned<FormatOptions>, parser: Parser): FormatOptions {
  const vueFile = isVueFile(options, parser);
  // Prettier's plugins sort a Vue file's imports before it's parsed. See `withSortedScripts`.
  const sortImports = options.sortImports;
  const sortImports2 =
    sortImports !== null
      ? (sortImports.isAppliedByFormat() ? vueFile : parser.kind !== ParserKind.Vue && sortImports.appliesToEmbeddedCode())
        ? sortImports
        : null
      : null;
  const jsdoc = options.jsdoc;
  const base = pinned(options.clone());
  return new FormatOptions(
    base.indentStyle,
    base.indentWidth,
    base.lineEnding,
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
    Flavor.Prettier,
    base.sortPackageJson,
    sortImports2,
    jsdoc !== null && vueFile ? jsdoc : null,
    base.tailwind,
    base.toml,
    base.debugComments,
    base.isReduced,
  );
}

/**
 * Does what `@trivago/prettier-plugin-sort-imports` and `@ianvs/prettier-plugin-sort-imports` do to a Vue file's text
 * before it's parsed: sorts the imports of the first top-level `<script>` and the first top-level `<script setup>`.
 * Returns `null` if nothing changes.
 */
function withSortedScripts(text: Bytes, how: Pinned<SortImports>, parse: Parse): Pinned<Buf> | null {
  const [content, frontMatterLen] = withoutFrontMatter(text);
  const tree = pinned(Tree.default());
  if (failsWith(() => htmlParseParse(cowDeref_U8s(content), frontMatterLen, { kind: ParserKind.Vue }, tree), ThrownHtmlParseParseError))
    return null;
  const sortedText = pinned(new Buf());
  let from: usize = 0;
  // `descriptor.script`, `descriptor.scriptSetup`
  let isFound: [boolean, boolean] = [false, false];
  const iterator = pinned(tree.children(tree.root));
  for (let id: u32 | null = iterator.iteratorNext(); id !== null; id = iterator.iteratorNext()) {
    const node = tree.nodes.room[id];
    if (node.kind !== Kind.Element || !node.isFullName(letters("script"))) continue;
    const start = node.startSpan.end;
    const end = node.endSpan.start;
    const code: Bytes | null = start <= end && end <= text.length ? (node.getEndSpan() !== null ? cut(text, start, end) : null) : null;
    if (code === null) continue;
    if (trimJsWhitespace(code).length === 0 && tree.attribute(id, letters("src")) === undefined) continue;
    const isSetup = tree.attribute(id, letters("setup")) !== undefined;
    const at = bitOf(isSetup);
    const old = at2(isFound, at);
    isFound = with2(isFound, at, true);
    if (old) continue;
    const sorted = sortedScript(parse, code, how);
    if (sorted !== null) {
      if (!(from <= start && start <= text.length)) return null;
      sortedText.add(cut(text, from, start));
      sortedText.push(10);
      sortedText.add(sorted.bytes());
      sortedText.push(10);
      from = end;
    }
  }
  if (from > 0) {
    sortedText.add(from <= text.length ? cut(text, from) : NOTHING);
    return sortedText;
  }
  return null;
}

/**
 * Returns why `text` can't be parsed: Prettier's message and the error's byte offset in `text`, not counting a byte
 * order mark. Returns `null` if it parses.
 */
export function syntaxError(text: Bytes, parser: Parser): [Pinned<Buf>, u32] | null {
  const original: Bytes = stripPrefixBytes(text, BOM) ?? text;
  const text2 = crlfAsLf(original);
  const [content, frontMatterLen] = withoutFrontMatter(cowDeref_U8s(text2));
  const tree = pinned(Tree.default());
  const result = failureOf(() => htmlParseParse(cowDeref_U8s(content), frontMatterLen, parser, tree), ThrownHtmlParseParseError);
  if (!(result instanceof ThrownHtmlParseParseError && result.error.kind === ParseErrorKind.Syntax)) return null;
  const error = result.error.value;
  // A two-byte line break is a single byte in the parsed text.
  const left = error.at;
  let at: usize = 0;
  let left2: usize = left;
  while (left2 > 0 && at < original.length) {
    at += startsWithText(cut(original, at), "\r\n") ? 2 : 1;
    left2--;
  }
  return [error.message(), at >>> 0];
}

/** True if `text`, where every line break is `\n`, has no syntax error. */
export function canBeParsed(text: Bytes, parser: Parser): boolean {
  const [content, frontMatterLen] = withoutFrontMatter(text);
  let result: true | ThrownHtmlParseParseError;
  try {
    const room = pinned(Tree.default());
    htmlParseParse(cowDeref_U8s(content), frontMatterLen, parser, room);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownHtmlParseParseError)) throw e;
    result = e;
  }
  return !(result instanceof ThrownHtmlParseParseError);
}

/** The result of writing a document. */
class DocumentSummary implements Value {
  constructor(
    /** The part of the text around the cursor, which is marked in the document. */
    readonly region: Region | null,
    /** The number of top-level nodes. */
    public topLevelCount: usize,
  ) {}
}

/**
 * Writes the document for `text`, where every line break is `\n`. Returns the number of top-level nodes.
 *
 * `isEmbedded` means the text is embedded in another language, so no line break is written at the end. `indentLevel`
 * is the number of `indent`s around what's written, if known.
 */
export function writeDocument(
  text: Bytes,
  parser: Parser,
  path: Bytes | null,
  options: Pinned<FormatOptions>,
  isEmbedded: boolean,
  indentLevel: u32 | null,
  f: Pinned<IrFormatterFormatter>,
): usize {
  "use inline";
  return pinned(writeDocumentWithCursor(text, parser, path, options, isEmbedded, indentLevel, null, Flavor.Prettier, f)).topLevelCount;
}

/**
 * Like `writeDocument`. `cursorOffset` is the cursor's offset in `text`, and `scriptFlavor` is the flavor that
 * scripts are formatted in.
 */
function writeDocumentWithCursor(
  text: Bytes,
  parser: Parser,
  path: Bytes | null,
  options: Pinned<FormatOptions>,
  isEmbedded: boolean,
  indentLevel: u32 | null,
  cursorOffset: u32 | null,
  scriptFlavor: Flavor,
  f: Pinned<IrFormatterFormatter>,
): DocumentSummary {
  const [content, frontMatterLen] = withoutFrontMatter(text);
  const tree = pinned(Tree.default());
  try {
    htmlParseParse(cowDeref_U8s(content), frontMatterLen, parser, tree);
  } catch (e) {
    if (!(e instanceof ThrownHtmlParseParseError)) throw e;
    const error = e.error;
    throw new ThrownFormatError(
      error.kind === ParseErrorKind.Syntax ? { kind: FormatErrorKind.SyntaxError } : { kind: FormatErrorKind.NestedTooDeeply },
    );
  }
  const cursor: Cursor = cursorOffset !== null ? locate(tree, cursorOffset) : { kind: CursorKind.Nowhere };
  const options2 = pinned(
    new Options(parser, text, /* format */ options, path, /* hasParentParser */ isEmbedded || options.isInMarkdown, scriptFlavor),
  );
  if (!preprocess(tree, options2)) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  if (options2.format.htmlTemplateDepth > 0 && wouldRepeatSubstitution(tree)) {
    throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
  }
  const printer = pinned(
    new Printer(
      tree,
      options2,
      /* out */ Writer.new(f, indentLevel, !isEmbedded),
      /* ancestors */ 0,
      init(),
      /* isNestedTooDeeply */ false,
      /* hasTypescriptScript */ null,
      /* hasTsxScript */ null,
      cursor,
      FormatCssScratch.default(),
    ),
  );
  printer.printRoot(!isEmbedded);
  const isNestedTooDeeply = printer.isNestedTooDeeply;
  printer.out.moved().finish();
  if (isNestedTooDeeply) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  const cursorRegion = cursorCursorRegion(cursor, tree);
  const iterator = pinned(tree.children(tree.root));
  let topLevelCount = 0;
  while (iterator.iteratorNext() !== null) topLevelCount++;
  return new DocumentSummary(cursorRegion, topLevelCount);
}

/**
 * Formats `text`, an Angular expression, and appends it to `out` without a final line break.
 *
 * Prettier's parsers for these have no pragma support, so it behaves as if any required pragma were present.
 */
function formatAngularExpression(
  text: Bytes,
  root: HtmlRoot,
  options: Pinned<FormatOptions>,
  parseJavascript: ((a: Code, b: (a: File) => void) => void) | null,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
): void {
  const start = out.length;
  const base = pinned(options.clone());
  const options2 = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      lineEndingResolve(options.lineEnding, text),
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
  const rest = stripPrefixBytes(text, BOM);
  let text2: Bytes;
  if (rest !== null) {
    out.add(BOM);
    text2 = rest;
  } else {
    text2 = text;
  }
  const text3 = crlfAsLf(text2);
  if (trimJsWhitespace(cowDeref_U8s(text3)).length === 0) return;
  const mine = NO_COMMENTS();
  const context = pinned(JsFormatContext.withoutFile(options2.clone(), mine));
  context.parseJavascript = parseJavascript;
  let isWritten: boolean = false;
  let document: Interned | ThrownFormatError;
  try {
    document = writeWith(context, cowDeref_U8s(text3), scratch.document, f => {
      const printer = pinned(
        new Printer(
          Tree.default(),
          new Options(
            { kind: ParserKind.Angular },
            cowDeref_U8s(text3),
            /* format */ options2,
            /* filepath */ null,
            /* hasParentParser */ false,
            options2.flavor,
          ),
          /* out */ Writer.new(f, 0, true),
          /* ancestors */ 0,
          init(),
          /* isNestedTooDeeply */ false,
          /* hasTypescriptScript */ null,
          /* hasTsxScript */ null,
          { kind: CursorKind.Nowhere },
          FormatCssScratch.default(),
        ),
      );
      const inHtml = new InHtml(
        root,
        /* isInAttribute */ false,
        /* isInInterpolation */ false,
        /* isInlineEventHandler */ false,
        /* isStyleAttribute */ false,
        QuoteStyle.Double,
        /* hasSingleQuotes */ false,
        /* hasBabelTree */ false,
      );
      isWritten = printerWriteAngularExpression(printer, cowDeref_U8s(text3), inHtml, Hug.Bare);
      printer.out.moved().finish();
    });
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    document = e;
  }
  try {
    if (document instanceof ThrownFormatError) throw document;
    if (isWritten) print(document, cowDeref_U8s(text3), options2, scratch.document, out);
    else throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    out.truncate(start);
    throw new ThrownFormatError(e.error);
  }
}

/** Appends the formatted `text` to `out`. `path` is the file's name. */
export function format(
  path: Bytes,
  text: Bytes,
  parser: Parser,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
): void {
  formatWithCursor(path, text, parser, options, scratch, out);
}

/**
 * Like `format`. Returns the new position of the cursor, which is at `options.cursorOffset` in `text`, relative to
 * the appended text and in UTF-16 code units like the option.
 */
function formatWithCursor(
  path: Bytes,
  text: Bytes,
  parser: Parser,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
): u32 | null {
  return formatWith(path, text, parser, options, null, scratch, out);
}

/** Like `formatWithCursor`. `parseJavascript` replaces `options.parseJavascript`. */
export function formatWith(
  path: Bytes,
  text: Bytes,
  parser: Parser,
  options: Pinned<FormatOptions>,
  parseJavascript: ((a: Code, b: (a: File) => void) => void) | null,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
): u32 | null {
  if (parser.kind === ParserKind.AngularExpression) {
    const root = parser.value;
    formatAngularExpression(text, root, options, parseJavascript, scratch, out);
    return null;
  }
  const hasBom = startsWith(text, BOM);
  const cow = preparedText(text, options);
  if (cow === null) {
    out.add(text);
    return options.cursorOffset;
  }
  const [cowText, isRange] = cow;
  if (hasBom) out.add(BOM);
  // Prettier uses JavaScript's definition of whitespace, so it prints nothing for a lone no-break space.
  if (trimAscii(cowDeref_U8s(cowText)).length === 0) return null;
  // Prettier's `isSourceElement`: no node can be formatted on its own, except in Vue, where every node can. But it
  // never finds the root's children, so in Vue the range becomes the whole text.
  if (isRange && (parser as Parser).kind !== ParserKind.Vue) {
    if (!canBeParsed(cowDeref_U8s(cowText), parser)) {
      out.truncate(out.length - (hasBom ? BOM.length : 0));
      throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
    }
    const from = out.length - (hasBom ? BOM.length : 0);
    writeWithLineEnding(cowDeref_U8s(cowText), lineEndingAsBytes(lineEndingResolve(options.lineEnding, text)), out);
    // `options.cursorOffset` is relative to `original`.
    return cursorInFormattedText(text, options, cut(out.room, from, out.length));
  }
  const sortImports = options.sortImports;
  const sortsText =
    sortImports !== null &&
    (parser as Parser).kind === ParserKind.Vue &&
    !sortImports.isAppliedByFormat() &&
    sortImports.appliesToEmbeddedCode()
      ? sortImports
      : null;
  const parse = newParse(parseJavascript, options);
  let text2: Cow<Bytes, Pinned<Buf>>;
  if (sortsText !== null && parse !== null) {
    const sortedScripts = withSortedScripts(cowDeref_U8s(cowText), sortsText, parse);
    text2 = sortedScripts !== null ? { kind: CowKind.Owned, value: sortedScripts } : cowText;
  } else {
    text2 = cowText;
  }
  const how = options.tailwind;
  let text3: Cow<Bytes, Pinned<Buf>>;
  if (how !== null) {
    const parse = newParse(parseJavascript, options);
    const sortedClasses = withSortedClasses(cowDeref_U8s(text2), parser, how, parse);
    text3 = sortedClasses !== null ? { kind: CowKind.Owned, value: sortedClasses } : text2;
  } else {
    text3 = text2;
  }
  const text42 = text3;
  // Convert it to an offset in `text`, which has one byte per line break and no byte order mark.
  const offset2 = cursorOffsetInBytes(text, options);
  let x: u32 | null;
  if (offset2 !== null) {
    const before = offset2 <= text.length ? cut(text, 0, offset2) : text;
    x = Math.max(offset2 - (((count(before, letters("\r\n")) >>> 0) + (hasBom ? BOM.length : 0)) >>> 0), 0);
  } else {
    x = null;
  }
  const cursorOffset = x;
  const start = out.length - (hasBom ? BOM.length : 0);
  const scriptFlavor = isVueFile(options, parser) ? options.flavor : Flavor.Prettier;
  const lineEnding = lineEndingResolve(options.lineEnding, text);
  const filepath = options.filepath;
  const bytes = filepath !== null ? kept(filepath) : null;
  const base = pinned(optionsOfHost(options, parser));
  const options2 = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      lineEnding,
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
      bytes ?? kept(path),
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
      /* isInHtmlFile */ endsWithText(path, ".html") || endsWithText(path, ".htm"),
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
  const path2 = path.length !== 0 ? path : null;
  let result: Region | null | ThrownFormatError = null as Region | null | ThrownFormatError;
  const mine = NO_COMMENTS();
  const context = pinned(JsFormatContext.withoutFile(options2.clone(), mine));
  context.parseJavascript = parseJavascript;
  let root: Interned | ThrownFormatError;
  try {
    root = writeWith(context, cowDeref_U8s(text42), scratch.document, f => {
      let region: Region | null | ThrownFormatError;
      try {
        region = pinned(
          writeDocumentWithCursor(cowDeref_U8s(text42), parser, path2, options2, false, 0, cursorOffset, scriptFlavor, f),
        ).region;
      } catch (e) {
        if (!(e instanceof ThrownFormatError)) throw e;
        region = e;
      }
      result = region;
    });
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    root = e;
  }
  const printedFrom = out.length;
  let region2: Region | null;
  try {
    const region = result;
    if (region instanceof ThrownFormatError) throw region;
    if (root instanceof ThrownFormatError) throw root;
    print(root, cowDeref_U8s(text42), options2, scratch.document, out);
    region2 = region;
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    out.truncate(start);
    throw new ThrownFormatError(e.error);
  }
  // `formatRange` drops the final line break.
  if (isRange) out.truncate(printedFrom + trimJsWhitespaceEnd(cut(out.room, printedFrom, out.length)).length);
  if (!(cursorOffset !== null && region2 !== null)) return null;
  const region = region2;
  // Without a node on one side, the region extends to that end of the document.
  const printed = printedFrom <= out.length ? cut(out.room, printedFrom, out.length) : NOTHING;
  const first = scratch.document.printer.marks[0];
  const second = scratch.document.printer.marks[1];
  const marks: [u32, u32] | null =
    region.kind === RegionKind.Between && region.before === null && region.after !== null
      ? second !== null
        ? [0, second]
        : null
      : region.kind === RegionKind.Between && region.before !== null && region.after === null
        ? first !== null
          ? [first, printed.length >>> 0]
          : null
        : first !== null && second !== null
          ? [first, second]
          : null;
  return (cursorInRegion(cowDeref_U8s(text42), cursorOffset, region, printed, marks) + bitOf(hasBom)) >>> 0;
}
