"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, endsWithText, isSame, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { contains, indexOfAny, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import {
  trimUnicodeWhitespace,
  trimUnicodeWhitespaceEnd,
  trimUnicodeWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { Parser as FormatCssParser, Scratch as FormatCssScratch, format as formatCssFormat } from "../../css/index.ts";
import { ThrownFormatError } from "../../index.ts";
import { trimEndMatches } from "./text.ts";
import { Parser as FormatJsonParser, Scratch as FormatJsonScratch, format as formatJsonFormat } from "../../json/index.ts";
import { EmbeddedLanguageFormatting, FormatOptions, LineEnding, TrailingCommas } from "../../options.ts";
import { Scratch as FormatYamlScratch, format as formatYamlFormat } from "../../yaml/index.ts";

const IS_JS_TS_LANG_TABLE: Lasting<Bytes[]> = [
  letters("js"),
  letters("javascript"),
  letters("jsx"),
  letters("ts"),
  letters("typescript"),
  letters("tsx"),
];

/** oxfmt's maximum line width. */
const MAX_LINE_WIDTH: usize = 0x140;

/** Returns the options for content embedded in a comment of a file that's formatted with `options`. */
export function embeddedOptions(options: Pinned<FormatOptions>, printWidth: usize): FormatOptions {
  // oxfmt stores it in 16 bits.
  const width = Math.min(Math.max(printWidth <= 0xffff ? printWidth : 80, 1), MAX_LINE_WIDTH);
  // The lines are written to the file's document one by one.
  const base = pinned(options.clone());
  return new FormatOptions(
    base.indentStyle,
    base.indentWidth,
    LineEnding.Lf,
    width >>> 0,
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
    /* filepath */ null,
    /* parser */ null,
    /* rangeStart */ null,
    /* rangeEnd */ null,
    /* cursorOffset */ null,
    /* insertPragma */ false,
    /* requirePragma */ false,
    /* checkIgnorePragma */ false,
    /* isInMarkdown */ false,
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
    base.tailwind,
    base.toml,
    base.debugComments,
    base.isReduced,
  );
}

/** Formats `code` as if it were the file at `path`, and trims trailing whitespace. Returns `null` on a syntax error. */
function parseAndBuild(path: Bytes, code: Bytes, options: Pinned<FormatOptions>): Pinned<Buf> | null {
  const formatJavascript: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null = options.formatJavascript;
  if (formatJavascript === null) return null;
  const out = pinned(new Buf());
  if (!formatJavascript(path, code, options, out)) return null;
  out.truncate(trimUnicodeWhitespaceEnd(out.bytes()).length);
  return out;
}

const TSX: Bytes = bytesOf("dummy.tsx");
const JSX: Bytes = bytesOf("dummy.jsx");

export function isJsTsLang(lang: Bytes): boolean {
  return IS_JS_TS_LANG_TABLE.some(x => eqIgnoreAsciiCase(lang, x));
}

/**
 * Formats code in a description, for the languages other than JavaScript and TypeScript that prettier-plugin-jsdoc
 * formats. `null` means the code stays as it is.
 */
export function formatEmbeddedLanguage(lang: Bytes, code: Bytes, printWidth: usize, options: Pinned<FormatOptions>): Pinned<Buf> | null {
  if (options.embeddedLanguageFormatting === EmbeddedLanguageFormatting.Off) return null;
  const base = pinned(embeddedOptions(options, printWidth));
  const options2 = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      base.lineEnding,
      /* lineWidth */ printWidth <= 0xffffffff ? printWidth : 0xffffffff,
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
  const out = pinned(new Buf());
  let result: true | null;
  try {
    const buffer = pinned(mappedBytes(lang, lower));
    if (isText(buffer.bytes(), "css")) {
      formatCssFormat(code, FormatCssParser.Css, options2, pinned(FormatCssScratch.default()), out);
    } else if (isText(buffer.bytes(), "less")) {
      formatCssFormat(code, FormatCssParser.Less, options2, pinned(FormatCssScratch.default()), out);
    } else if (isText(buffer.bytes(), "scss")) {
      formatCssFormat(code, FormatCssParser.Scss, options2, pinned(FormatCssScratch.default()), out);
    } else if (isText(buffer.bytes(), "json")) {
      formatJsonFormat(code, FormatJsonParser.Json, options2, pinned(FormatJsonScratch.default()), out);
    } else if (isText(buffer.bytes(), "yaml")) {
      formatYamlFormat(code, options2, pinned(FormatYamlScratch.default()), out);
    } else {
      return null;
    }
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    result = null;
  }
  if (result === null) return null;
  out.truncate(trimUnicodeWhitespaceEnd(out.bytes()).length);
  return out;
}

/** Returns the template literal nesting depth at the end of `line`, given `depth` at its start. */
export function updateTemplateDepth(line: Bytes, depth: u32): u32 {
  // For each open `${`, the number of open braces inside it.
  const expressionBraceDepth = pinned(new Vec<u32>(64));
  let i: usize = 0;
  while (i < line.length) {
    const c = line[i];
    matched: {
      switch (c) {
        case ch("\\"):
          i++;
          break matched;
        case ch("`"):
          if (expressionBraceDepth.length === 0) {
            depth = (bitOf(depth === 0) + Math.max(depth - 1, 0)) >>> 0;
            break matched;
          }
          expressionBraceDepth.push(0);
          break matched;
        case ch("$"):
          if (depth > 0) {
            const at = i + 1;
            if (at < line.length && line[at] === ch("{")) {
              expressionBraceDepth.push(0);
              i++;
              break matched;
            }
          }
          break;
        case ch("{"): {
          const last = expressionBraceDepth.length - 1;
          if (expressionBraceDepth.length > 0) expressionBraceDepth.room[last] = (expressionBraceDepth.room[last] + 1) >>> 0;
          break matched;
        }
        case ch("}"): {
          const last = expressionBraceDepth.length - 1;
          if (expressionBraceDepth.length > 0 && expressionBraceDepth.room[last] === 0) {
            if (expressionBraceDepth.length > 0) expressionBraceDepth.pop();
          } else if (expressionBraceDepth.length > 0) {
            expressionBraceDepth.room[last] = (expressionBraceDepth.room[last] - 1) >>> 0;
          }
          break matched;
        }
      }
    }
    i++;
  }
  return depth;
}

/**
 * Formats `code` as JavaScript or TypeScript with lines of at most `print_width` columns. Returns `None` if it parses
 * as neither.
 */
export function formatEmbeddedJs(code: Bytes, printWidth: usize, options: Pinned<FormatOptions>): Pinned<Buf> | null {
  const baseOptions = pinned(embeddedOptions(options, printWidth));
  const trimmed = trimUnicodeWhitespace(code);
  if (!startsWithText(trimmed, "{")) {
    // Try TSX first, because `getItem<number>(..)` means something else in JSX.
    return parseAndBuild(TSX, code, baseOptions) ?? parseAndBuild(JSX, code, baseOptions);
  }
  // An object literal, which would parse as a block with labels. prettier-plugin-jsdoc formats it as JSON, which
  // keeps quoted keys, so an object with quotes is left as is.
  const quote = indexOfCharUsize(trimmed, ch('"'));
  if (quote !== null) {
    const index = indexOfCharUsize(trimmed, ch("}"));
    if (index !== null && quote < index) return null;
  }
  const wrapped = pinned(concat(letters("("), trimmed, letters(")")));
  const objectOptions = pinned(
    new FormatOptions(
      baseOptions.indentStyle,
      baseOptions.indentWidth,
      baseOptions.lineEnding,
      baseOptions.lineWidth,
      baseOptions.quoteStyle,
      baseOptions.jsxQuoteStyle,
      baseOptions.quoteProperties,
      TrailingCommas.None,
      baseOptions.semicolons,
      baseOptions.arrowParentheses,
      baseOptions.bracketSpacing,
      baseOptions.bracketSameLine,
      baseOptions.attributePosition,
      baseOptions.expand,
      baseOptions.experimentalOperatorPosition,
      baseOptions.experimentalTernaries,
      baseOptions.embeddedLanguageFormatting,
      baseOptions.proseWrap,
      baseOptions.htmlWhitespaceSensitivity,
      baseOptions.vueIndentScriptAndStyle,
      baseOptions.svelte,
      baseOptions.filepath,
      baseOptions.parser,
      baseOptions.rangeStart,
      baseOptions.rangeEnd,
      baseOptions.cursorOffset,
      baseOptions.insertPragma,
      baseOptions.requirePragma,
      baseOptions.checkIgnorePragma,
      baseOptions.isInMarkdown,
      baseOptions.isMdxJsx,
      baseOptions.isMdxEsSyntax,
      baseOptions.embeddedHtml,
      baseOptions.htmlTemplateDepth,
      baseOptions.isInHtmlFile,
      baseOptions.formatJavascript,
      baseOptions.parseJavascript,
      baseOptions.parseParts,
      baseOptions.inHtml,
      baseOptions.flavor,
      baseOptions.sortPackageJson,
      baseOptions.sortImports,
      baseOptions.jsdoc,
      baseOptions.tailwind,
      baseOptions.toml,
      baseOptions.debugComments,
      baseOptions.isReduced,
    ),
  );
  const f = (path: Bytes): Pinned<Buf> | null => {
    const formatted = parseAndBuild(path, wrapped.bytes(), objectOptions);
    if (formatted === null) return null;
    const rest = stripPrefix(formatted.bytes(), "(");
    const inner = rest !== null ? stripSuffix(rest, ");") : null;
    if (inner === null) return formatted;
    return endsWithText(trimUnicodeWhitespace(inner), "}") ? Buf.of(inner) : null;
  };
  const buf = f(JSX);
  if (buf !== null) {
    return buf;
  }
  const f2 = (path: Bytes): Pinned<Buf> | null => {
    const formatted = parseAndBuild(path, wrapped.bytes(), objectOptions);
    if (formatted === null) return null;
    const rest = stripPrefix(formatted.bytes(), "(");
    const inner = rest !== null ? stripSuffix(rest, ");") : null;
    if (inner === null) return formatted;
    // Something follows the object, so this is a call, and the parentheses aren't the ones we added.
    return endsWithText(trimUnicodeWhitespace(inner), "}") ? Buf.of(inner) : null;
  };
  return f2(TSX);
}

/**
 * prettier-plugin-jsdoc's `formatType`: formats the type as the right side of `type __t = ..;`. Returns `None` if that
 * fails or changes nothing. `options` come from [`embedded_options`].
 */
export function formatTypeViaFormatter(typeStr: Bytes, options: Pinned<FormatOptions>): Pinned<Buf> | null {
  if (typeStr.length === 0) return null;
  // `...Type` is formatted as `(Type)[]`.
  const rest = stripPrefix(typeStr, "...");
  if (rest !== null) {
    const rest2 = trimUnicodeWhitespaceStart(rest);
    if (rest2.length === 0) return null;
    const formatted = formatTypeViaFormatter(concat(letters("("), rest2, letters(")[]")).bytes(), options);
    if (formatted === null) return null;
    const suffix = stripSuffix(formatted.bytes(), "[]");
    if (suffix === null) return null;
    return concat(letters("..."), suffix);
  }
  if (!needsFormatterPass(typeStr)) return null;
  const formatted = parseAndBuild(TSX, concat(START, typeStr, letters(";")).bytes(), options);
  if (formatted === null) return null;
  if (START.length > formatted.length) return null;
  const bytes = trimEndMatches(
    trimUnicodeWhitespaceStart(cut(formatted.room, START.length, formatted.length)),
    c => c === ch(";") || c === 10,
  );
  const unicodeWhitespace = trimUnicodeWhitespace(stripPrefix(bytes, "|") ?? bytes);
  return unicodeWhitespace.length !== 0 && !isSame(unicodeWhitespace, typeStr) ? Buf.of(unicodeWhitespace) : null;
}

const START: Bytes = bytesOf("type __t = ");

/** True if the type contains anything the formatter could change. */
function needsFormatterPass(typeStr: Bytes): boolean {
  "use inline";
  return indexOfAny(typeStr, letters("|&{}()\n")) !== null || contains(typeStr, letters("=>"));
}
