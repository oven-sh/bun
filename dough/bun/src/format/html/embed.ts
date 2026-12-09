"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix, trimAscii, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiBlank, isAsciiDigit, isText, startsWithText } from "../../../rust/bytes.ts";
import { caught, failureOf, orderOf } from "../../../rust/core.ts";
import { shownFloat64 } from "../../../rust/formatting.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import { contains, immutableLastIndexOfChar, indexOfCharUsize, split, splitAny } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { docIsEmptyText } from "../css/doc.ts";
import { writeDocument as cssEmbedWriteDocument } from "../css/embed.ts";
import {
  Parser as FormatCssParser,
  Scratch as FormatCssScratch,
  document as formatCssDocument,
  format as formatCssFormat,
  parserFromName as formatCssParserFromName,
} from "../css/index.ts";
import { hasIndentedDelimiter, trimEndToLastLine } from "../front-matter.ts";
import { Scratch as FormatGraphqlScratch, format as formatGraphqlFormat } from "../graphql/index.ts";
import { Scratch as FormatHandlebarsScratch, format as formatHandlebarsFormat } from "../handlebars/index.ts";
import { printerEmbedAngularAttribute, printerWriteAngularExpression } from "./angular.ts";
import { type Attribute, FLAGS_IS_IN_V_PRE, FLAGS_IS_SELF_CLOSING, Kind } from "./ast.ts";
import { isEventAttribute } from "./data.ts";
import {
  type Parser as FormatHtmlParser,
  ParserKind,
  parserFromName as formatHtmlParserFromName,
  writeDocument as formatHtmlWriteDocument,
} from "./index.ts";
import {
  Hug,
  SourceType,
  Syntax,
  optionsInHtml,
  writeExpression,
  writeProgram,
  writeProgramInAttribute,
  writeWithQuoteEntities,
} from "./js.ts";
import { endsWithLineSuffix } from "./map-strings.ts";
import type { Printer } from "./printer.ts";
import {
  dedentString,
  htmlTrimPreserveIndentation,
  isScriptLikeTag,
  shouldUnquoteAttributeValue,
  unescapeQuoteEntities,
} from "./utilities.ts";
import { printerEmbedVueAttribute, printerHasTsxScript, printerIsVueSfcWithTypescriptScript } from "./vue.ts";
import type { Attempt } from "./writer.ts";
import { FormatErrorKind, ThrownFormatError } from "../index.ts";
import { Scratch as FormatJsonScratch, format as formatJsonFormat, parserFromName as jsonParserFromName } from "../json/index.ts";
import { Scratch as FormatMarkdownScratch, format as formatMarkdownFormat, inferParser } from "../markdown/index.ts";
import { FormatOptions, HtmlRoot, InHtml, LineEnding, QuoteStyle, flavorIsOxfmt } from "../options.ts";
import { Scratch as FormatYamlScratch, format as formatYamlFormat } from "../yaml/index.ts";
import { type Cow, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { repeat } from "../../model/alloc/slice.ts";

/** `inferParserByTypeAttribute` */
export function inferParserByTypeAttribute(kind: Bytes): Bytes | null {
  if (
    isText(kind, "module") ||
    isText(kind, "text/javascript") ||
    isText(kind, "text/babel") ||
    isText(kind, "text/jsx") ||
    isText(kind, "application/javascript")
  ) {
    return letters("babel");
  }
  if (isText(kind, "application/x-typescript")) return letters("typescript");
  if (isText(kind, "text/markdown")) return letters("markdown");
  if (isText(kind, "text/html")) return letters("html");
  if (isText(kind, "text/x-handlebars-template")) return letters("glimmer");
  if (endsWithText(kind, "json") || endsWithText(kind, "importmap") || isText(kind, "speculationrules")) return letters("json");
  return null;
}

/**
 * Returns the classes in `value`, separated by single spaces. HTML splits them at ASCII whitespace. Prettier splits at
 * JavaScript whitespace, so a class name that contains a no-break space becomes two classes.
 */
function classNames(value: Bytes): Buf {
  const iterator = splitAny(value, letters(" \t\n\f\r"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.length === 0) continue;
    all.push(next);
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of all.all()) {
    if (!isFirst) buf.push(ch(" "));
    isFirst = false;
    buf.add(item);
  }
  return buf.moved();
}

/** `String(value)` for a non-negative number. Returns `null` if JavaScript would use an exponent. */
function numberToString(value: number): Pinned<Buf> | null {
  "use inline";
  return value === 0 || (value >= 0.000001 && value < 1e21) ? Buf.ofText(shownFloat64(value, null)) : null;
}

/** `/^\d+$/.test(text)` */
function isNonNegativeInteger(text: Bytes): boolean {
  "use inline";
  return text.length !== 0 && text.every(x => isAsciiDigit(x));
}

/** `/^-?(?:[0-9]+|[0-9]*\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(text)` */
function isFloatingPoint(text: Bytes): boolean {
  const rest = stripPrefix(text, "-") ?? text;
  let count = 0;
  for (const item of rest) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  const fraction = stripPrefix(cut(rest, count), ".");
  let bytes: Bytes;
  done: {
    if (fraction !== null) {
      let count = 0;
      for (const item of fraction) {
        if (!isAsciiDigit(item)) break;
        count++;
      }
      if (count > 0) {
        let count2 = 0;
        for (const item of fraction) {
          if (!isAsciiDigit(item)) break;
          count2++;
        }
        bytes = cut(fraction, count2);
        break done;
      }
    }
    if (fraction !== null) return false;
    if (fraction === null && count === 0) return false;
    bytes = cut(rest, count);
  }
  let rest2 = bytes;
  if (rest2.length >= 1 && (rest2[0] === ch("e") || rest2[0] === ch("E"))) {
    const exponent = cut(rest2, 1);
    const exponent2 = stripPrefix(exponent, "+") ?? stripPrefix(exponent, "-") ?? exponent;
    let count = 0;
    for (const item of exponent2) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count === 0) return false;
    let count2 = 0;
    for (const item of exponent2) {
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    rest2 = cut(exponent2, count2);
  }
  return rest2.length === 0;
}

/** A `srcset` candidate: the URL and its descriptors. */
class Candidate implements Value {
  constructor(
    readonly url: Bytes,
    readonly width: number | null,
    readonly density: number | null,
    readonly height: number | null,
  ) {}

  withWidth(value: number | null): Candidate {
    "use inline";
    return new Candidate(this.url, /* width */ value, this.density, this.height);
  }

  withDensity(value: number | null): Candidate {
    "use inline";
    return new Candidate(this.url, this.width, /* density */ value, this.height);
  }

  withHeight(value: number | null): Candidate {
    "use inline";
    return new Candidate(this.url, this.width, this.density, /* height */ value);
  }
}

/** `@prettier/parse-srcset`. Returns `null` where it throws. */
function parseSrcset(input: Bytes): Pinned<Vec<Candidate>> | null {
  const candidates = pinned(new Vec<Candidate>());
  let position: usize = 0;
  for (;;) {
    let count = 0;
    for (let i = position; i < input.length; i++) {
      const byte = input[i];
      let ch2 = byte === ch(",");
      if (!ch2) {
        switch (byte) {
          case 9:
          case 10:
          case 12:
          case 13:
          case 32:
            ch2 = true;
            break;
          default:
            ch2 = false;
        }
      }
      if (!ch2) break;
      count++;
    }
    position += count;
    if (position >= input.length) return candidates.length !== 0 ? candidates : null;
    const from2 = position;
    let count2 = 0;
    for (let i = from2; i < input.length; i++) {
      const byte = input[i];
      let holds: boolean;
      switch (byte) {
        case 9:
        case 10:
        case 12:
        case 13:
        case 32:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (holds) break;
      count2++;
    }
    let url = cut(input, position, position + count2);
    position += count2;
    const descriptors = pinned(new Vec<Bytes>());
    if (endsWithText(url, ",")) {
      for (;;) {
        const shorter = stripSuffix(url, ",");
        if (shorter === null) break;
        url = shorter;
      }
    } else {
      // The descriptor tokenizer. Each descriptor is a slice of the input.
      let count = 0;
      for (let i = position; i < input.length; i++) {
        const byte = input[i];
        let holds: boolean;
        switch (byte) {
          case 9:
          case 10:
          case 12:
          case 13:
          case 32:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) break;
        count++;
      }
      position += count;
      let start: usize = position;
      let isInParens: boolean = false;
      for (;;) {
        const c = position < input.length ? input[position] : null;
        if (c !== null && c === ch(")") && isInParens) {
          isInParens = false;
        } else if (!(c !== null && isInParens)) {
          if (c !== null && c === ch("(")) {
            isInParens = true;
          } else {
            done5: {
              if (c !== null) {
                if (c !== ch(",")) {
                  switch (c) {
                    case 9:
                    case 10:
                    case 12:
                    case 13:
                    case 32:
                      break;
                    default:
                      break done5;
                  }
                }
              }
              // The end of a descriptor.
              if (position > start) descriptors.push(cut(input, start, position));
              let holds: boolean;
              if (c !== null) {
                switch (c) {
                  case 9:
                  case 10:
                  case 12:
                  case 13:
                  case 32:
                    holds = true;
                    break;
                  default:
                    holds = false;
                }
              } else {
                holds = false;
              }
              if (!holds) {
                position += bitOf(c !== null);
                break;
              }
              let count = 0;
              for (let i = position; i < input.length; i++) {
                const byte = input[i];
                let holds: boolean;
                switch (byte) {
                  case 9:
                  case 10:
                  case 12:
                  case 13:
                  case 32:
                    holds = true;
                    break;
                  default:
                    holds = false;
                }
                if (!holds) break;
                count++;
              }
              position += count;
              start = position;
              continue;
            }
          }
        }
        position++;
      }
    }
    let candidate: Candidate = new Candidate(url, /* width */ null, /* density */ null, /* height */ null);
    for (const descriptor of descriptors.all()) {
      if (descriptor.length === 0) return null;
      const text = cut(descriptor, 0, descriptor.length - 1);
      const unit = descriptor[descriptor.length - 1];
      const number = isUtf8(text) ? floatIn(latin1(text)) : null;
      switch (unit) {
        case ch("w"):
          if (isNonNegativeInteger(text)) {
            const value = candidate.width;
            if (value !== null && value !== 0) return null;
            const density = candidate.density;
            if (density !== null && density !== 0) return null;
            if (!(number !== null && number !== 0)) return null;
            candidate = candidate.withWidth(number);
            continue;
          }
          break;
        case ch("x"):
          if (isFloatingPoint(text)) {
            const value = candidate.width;
            if (value !== null && value !== 0) return null;
            const density = candidate.density;
            if (density !== null && density !== 0) return null;
            const height = candidate.height;
            if (height !== null && height !== 0) return null;
            if (!(number !== null && number >= 0)) return null;
            candidate = candidate.withDensity(number);
            continue;
          }
          break;
        case ch("h"):
          if (isNonNegativeInteger(text)) {
            const value = candidate.height;
            if (value !== null && value !== 0) return null;
            const density = candidate.density;
            if (density !== null && density !== 0) return null;
            if (!(number !== null && number !== 0)) return null;
            candidate = candidate.withHeight(number);
            continue;
          }
          break;
      }
      return null;
    }
    // A density of 0 counts as no density.
    const density = candidate.density;
    candidate = candidate.withDensity(density !== null && density !== 0 ? density : null);
    candidates.push(candidate);
  }
}

/**
 * Returns the options for a formatter whose output is written with `Writer.printedText`, or `null` if the
 * current indentation isn't known.
 */
function printerOptionsForPrintedText(self: Pinned<Printer>): Pinned<FormatOptions> | null {
  const indentationWidth = self.out.indentationWidth();
  if (indentationWidth === null) return null;
  const width = Math.max(self.options.format.lineWidth - indentationWidth, 0);
  // For code blocks in Markdown.
  const base = pinned(optionsInHtml(self.options.format, InHtml.default()));
  return new FormatOptions(
    base.indentStyle,
    base.indentWidth,
    LineEnding.Lf,
    Math.min(Math.max(width, 1), 0xffffffff) >>> 0,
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
    /* isInMarkdown */ true,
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
    self.options.format.sortImports,
    self.options.format.jsdoc,
    base.tailwind,
    base.toml,
    base.debugComments,
    base.isReduced,
  );
}

/** Writes the output that `format` appends to its vector, without trailing line breaks. */
function printerWritePrintedText(
  self: Pinned<Printer>,
  isMarkdown: boolean,
  format: (a: Pinned<FormatOptions>, b: Pinned<Buf>) => void,
): boolean {
  const options = printerOptionsForPrintedText(self);
  if (options === null) return false;
  const printed = pinned(new Buf());
  if (failureOf(() => format(options, printed), ThrownFormatError) instanceof ThrownFormatError) return false;
  // A line break inside a text, printed as `\r\n` here, doesn't always lead to the same column in Markdown's
  // output. It's column 0 in code but the current indentation in HTML, and the printed text doesn't tell which.
  if (isMarkdown && self.out.indentLevel !== 0 && contains(printed.bytes(), letters("\r\n"))) return false;
  const x = lastPositionFrom(0, printed.length, i => {
    const byte = printed.room[i];
    return !(byte === 10 || byte === 13);
  });
  const end = x !== null ? x + 1 : 0;
  self.out.printedText(cut(printed.room, 0, end));
  return true;
}

/**
 * `textToDoc(code, { parser, __embeddedInHtml: true })`. Returns true if it wrote something. Otherwise Prettier
 * would throw, or the document is empty.
 */
function printerTextToDoc(self: Pinned<Printer>, code: Bytes, parser: Bytes, sourceType: SourceType): boolean {
  const inHtml = new InHtml(
    HtmlRoot.Program,
    /* isInAttribute */ false,
    /* isInInterpolation */ false,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ false,
    QuoteStyle.Double,
    /* hasSingleQuotes */ false,
    /* hasBabelTree */ false,
  );
  const parser2 = formatCssParserFromName(parser);
  if (parser2 !== null && self.out.indentLevel !== null && !self.options.hasParentParser) {
    // A style sheet's output only depends on its surroundings through the remaining width, which is known in an
    // HTML file.
    const scratch = pinned(self.cssScratch.moved());
    self.cssScratch.become(FormatCssScratch.default());
    const isWritten = printerWritePrintedText(self, false, (options, out) => {
      const base = pinned(options.clone());
      const options2 = pinned(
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
          inHtml,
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
      formatCssFormat(code, parser2, options2, scratch, out);
      if (out.length === 0) throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
    });
    self.cssScratch.become(scratch);
    return isWritten;
  }
  const parser3 = formatCssParserFromName(parser);
  if (parser3 !== null) {
    const options = pinned(optionsInHtml(self.options.format, inHtml));
    const document = caught(() => formatCssDocument(code, parser3, options), ThrownFormatError);
    if (!(document instanceof ThrownFormatError)) {
      if (!docIsEmptyText(document)) {
        self.out.foreignAIrFormatterFormatterVoid(f => {
          cssEmbedWriteDocument(document, f);
        });
        return true;
      }
    }
    return false;
  }
  const parser4 = jsonParserFromName(parser);
  if (parser4 !== null) {
    // These parsers treat an empty text as a syntax error.
    return (
      trimJsWhitespace(code).length !== 0 &&
      printerWritePrintedText(self, false, (options, out) => {
        formatJsonFormat(code, parser4, options, pinned(FormatJsonScratch.default()), out);
      })
    );
  }
  const parser5 = formatHtmlParserFromName(parser);
  if (parser5 !== null) return printerPrintEmbeddedHtml(self, code, parser5);
  if (isText(parser, "babel")) {
    const flavor = self.options.scriptFlavor;
    return self.out.foreign(f => writeProgram(f, code, Syntax.Babel, sourceType, inHtml, flavor));
  }
  if (isText(parser, "typescript") && flavorIsOxfmt(self.options.scriptFlavor)) {
    // oxfmt parses every script of a file with the same syntax.
    if (printerHasTsxScript(self)) {
      const flavor = self.options.scriptFlavor;
      return self.out.foreign(f => writeProgram(f, code, Syntax.Tsx, sourceType, inHtml, flavor));
    }
    const flavor = self.options.scriptFlavor;
    return self.out.foreign(f => writeProgram(f, code, Syntax.Ts, sourceType, inHtml, flavor));
  }
  if (isText(parser, "typescript")) {
    const flavor = self.options.scriptFlavor;
    return self.out.foreign(f => writeProgram(f, code, Syntax.TypeScript, sourceType, inHtml, flavor));
  }
  if (isText(parser, "yaml")) {
    return printerWritePrintedText(self, false, (options, out) => {
      formatYamlFormat(code, options, pinned(FormatYamlScratch.default()), out);
    });
  }
  if (isText(parser, "markdown")) {
    return printerWritePrintedText(self, true, (options, out) => {
      formatMarkdownFormat(code, options, pinned(FormatMarkdownScratch.default()), out);
    });
  }
  if (isText(parser, "graphql")) {
    return printerWritePrintedText(self, false, (options, out) => {
      formatGraphqlFormat(code, options, pinned(FormatGraphqlScratch.default()), out);
    });
  }
  if (isText(parser, "glimmer")) {
    return printerWritePrintedText(self, false, (options, out) => {
      formatHandlebarsFormat(code, options, pinned(FormatHandlebarsScratch.default()), out);
    });
  }
  return false;
}

/** HTML in HTML. */
function printerPrintEmbeddedHtml(self: Pinned<Printer>, code: Bytes, parser: FormatHtmlParser): boolean {
  if (trimJsWhitespace(code).length === 0) return false;
  const { format, filepath } = self.options;
  const attempt = self.out.startAttempt();
  const indentLevel = self.out.indentLevel;
  const isWritten = self.out.foreign(f => {
    return !(
      caught(() => formatHtmlWriteDocument(code, parser, filepath, format, true, indentLevel, f), ThrownFormatError) instanceof
      ThrownFormatError
    );
  });
  return self.out.endAttempt(attempt, isWritten);
}

/** `inferElementParser` */
function printerInferElementParser(self: Pinned<Printer>, id: u32): Bytes | null {
  const tree = self.tree;
  const node = self.tree.nodes.room[id];
  // `inferScriptParser`
  if (isText(cowDeref_U8s(node.name), "script") && tree.attribute(id, letters("src")) === undefined) {
    if (tree.attributeValue(id, letters("lang")) === null && tree.attributeValue(id, letters("type")) === null) return letters("babel");
    const bytes = tree.attributeValue(id, letters("lang"));
    const language = bytes !== null ? inferParser(bytes) : null;
    let parser: Bytes | null;
    if (language !== null) {
      parser = language;
    } else {
      const kind = tree.attributeValue(id, letters("type"));
      parser = kind !== null ? inferParserByTypeAttribute(kind) : null;
    }
    if (parser !== null) return parser;
  }
  // `inferStyleParser`
  if (isText(cowDeref_U8s(node.name), "style")) {
    const language = tree.attributeValue(id, letters("lang"));
    if (language === null) return letters("css");
    const parser = inferParser(language);
    if (parser !== null) return parser;
  }
  if (isText(cowDeref_U8s(node.name), "mj-style") && self.options.parser.kind === ParserKind.Mjml) return letters("css");
  // `inferVueSfcBlockParser`
  if (!tree.isVueNonHtmlBlock(id, self.options) || tree.attribute(id, letters("src")) !== undefined) return null;
  const bytes = tree.attributeValue(id, letters("lang"));
  const language = bytes !== null ? inferParser(bytes) : null;
  if (language !== null) return language;
  const kind = tree.attributeValue(id, letters("type"));
  return kind !== null ? inferParserByTypeAttribute(kind) : null;
}

/** Prettier's `embed`. Returns true if it wrote the node. */
export function printerEmbed(self: Pinned<Printer>, id: u32): boolean {
  switch (self.tree.nodes.room[id].kind) {
    case Kind.FrontMatter:
      return printerEmbedFrontMatter(self, id);
    case Kind.Element:
      return printerEmbedElement(self, id);
    case Kind.Text:
      return printerEmbedText(self, id);
    default:
      return false;
  }
}

/** `printEmbedFrontMatter` */
function printerEmbedFrontMatter(self: Pinned<Printer>, id: u32): boolean {
  const raw = self.tree.nodes.room[id].span.of(self.options.originalText);
  const firstLineEnd = indexOfCharUsize(raw, 10);
  const lastIndex = immutableLastIndexOfChar(raw, 10);
  if (!(firstLineEnd !== null && lastIndex !== null)) return false;
  const lastLineStart = lastIndex + 1;
  const language = trimJsWhitespace(cut(raw, 3, firstLineEnd));
  const isToml = isText(language, "toml") || (language.length === 0 && startsWithText(raw, "+++"));
  const isYaml = isText(language, "yaml") || (language.length === 0 && !isToml);
  const code = trimEndToLastLine(
    trimJsWhitespaceStart(firstLineEnd <= lastLineStart && lastLineStart <= raw.length ? cut(raw, firstLineEnd, lastLineStart) : NOTHING),
  );
  // There's no TOML formatter.
  if (!(isYaml || (isToml && code.length === 0)) || hasIndentedDelimiter(raw)) return false;
  const attempt = self.out.startAttempt();
  self.out.text(cut(raw, 0, 3));
  self.out.text(language);
  self.out.hardline();
  let isWritten2 = code.length === 0;
  if (!isWritten2) {
    const isWritten = printerTextToDoc(self, code, letters("yaml"), SourceType.Unknown);
    self.out.hardlineAfter(code);
    isWritten2 = isWritten;
  }
  self.out.text(cut(raw, lastLineStart));
  return self.out.endAttempt(attempt, isWritten2);
}

/** A non-HTML block of a Vue file. */
function printerEmbedElement(self: Pinned<Printer>, id: u32): boolean {
  const tags = self.tags();
  const node = self.tree.nodes.room[id];
  if (isScriptLikeTag(node, self.options) || node.has(FLAGS_IS_SELF_CLOSING) || !self.tree.isVueNonHtmlBlock(id, self.options))
    return false;
  const parser = printerInferElementParser(self, id);
  if (parser === null) return false;
  const content = tags.nodeContent(id);
  const attempt = self.out.startAttempt();
  self.out.startGroup();
  self.printOpeningTag(id);
  self.out.endGroup();
  let isWritten: boolean = true;
  if (trimJsWhitespace(content).length !== 0) {
    self.out.hardline();
    isWritten = printerTextToDoc(self, htmlTrimPreserveIndentation(content), parser, SourceType.Unknown);
    self.out.hardline();
  }
  self.out.builtText(out => {
    tags.closingTag(id, out);
  });
  return self.out.endAttempt(attempt, isWritten);
}

function printerEmbedText(self: Pinned<Printer>, id: u32): boolean {
  const tags = self.tags();
  const tree = self.tree;
  const parent = tree.parent(id);
  if (parent === null) return false;
  const text = cowDeref_U8s(tree.nodes.room[id].value);
  if (isScriptLikeTag(tree.nodes.room[parent], self.options)) {
    const parser = printerInferElementParser(self, parent);
    if (parser === null) return false;
    let dedented: Cow<Bytes, Pinned<Buf>>;
    let value: Bytes;
    if (isText(parser, "markdown")) {
      // `.replace(/^[^\S\n]*\n/, "")`
      const whitespaceLen = text.length - trimJsWhitespaceStart(text).length;
      const index = indexOfCharUsize(cut(text, 0, whitespaceLen), 10);
      const firstLineEnd = index !== null ? index + 1 : 0;
      dedented = dedentString(cut(text, firstLineEnd));
      value = cowDeref_U8s(dedented);
    } else {
      value = text;
    }
    const parser2 = self.options.parser;
    let sourceType: SourceType;
    if (parser2.kind === ParserKind.Html && isText(parser, "babel")) {
      const attribute = tree.attribute(parent, letters("type"));
      const kind = attribute !== undefined ? attribute : null;
      let isModule2: boolean = kind !== null && isText(kind, "module");
      if (!isModule2) {
        isModule2 = kind !== null && (isText(kind, "text/babel") || isText(kind, "text/jsx"));
        if (isModule2) {
          const attribute = tree.attribute(parent, letters("data-type"));
          const bytes = attribute !== undefined ? attribute : null;
          isModule2 = bytes !== null && isText(bytes, "module");
        }
      }
      if (isModule2) sourceType = SourceType.Module;
      else sourceType = SourceType.Script;
    } else {
      sourceType = SourceType.Unknown;
    }
    const attempt = self.out.startAttempt();
    self.out.breakParent();
    self.out.builtText(out => {
      tags.openingTagPrefix(id, out);
    });
    const isWritten = printerTextToDoc(self, value, parser, sourceType);
    self.out.builtText(out => {
      tags.closingTagSuffix(id, out);
    });
    return self.out.endAttempt(attempt, isWritten);
  }
  if (tree.nodes.room[parent].kind !== Kind.Interpolation) return false;
  const parser = self.options.parser;
  const inHtml = new InHtml(
    parser.kind === ParserKind.Angular
      ? HtmlRoot.NgInterpolation
      : parser.kind === ParserKind.Vue
        ? HtmlRoot.VueExpression
        : HtmlRoot.JsExpression,
    /* isInAttribute */ false,
    /* isInInterpolation */ true,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ false,
    QuoteStyle.Double,
    /* hasSingleQuotes */ false,
    /* hasBabelTree */ false,
  );
  const attempt = self.out.startAttempt();
  self.out.startIndent();
  self.out.line();
  const parser2 = self.options.parser;
  let isWritten: boolean;
  if (parser2.kind === ParserKind.Angular) {
    isWritten = printerWriteAngularExpression(self, text, inHtml, Hug.Bare);
  } else {
    const isTypescript = self.options.parser.kind === ParserKind.Vue && printerIsVueSfcWithTypescriptScript(self);
    isWritten = self.out.foreign(f => writeExpression(f, text, isTypescript, inHtml, Hug.Bare));
  }
  self.out.endIndent();
  const x = tree.next(parent);
  if (x !== null && tags.needsToBorrowPrevClosingTagEndMarker(x)) self.out.token(" ");
  else self.out.line();
  return self.out.endAttempt(attempt, isWritten);
}

/**
 * `createAttributePrinter`: writes the attribute with the value that `writeValue` writes, unless `writeValue`
 * returns `false` or writes nothing.
 */
export function printerPrintAttributeWith(
  self: Pinned<Printer>,
  attr: Pinned<Attribute>,
  writeValue: (a: Pinned<Printer>) => boolean,
): boolean {
  "use inline";
  const attempt = self.out.startAttemptAfterText();
  const isWritten = writeValue(self);
  return printerPrintAttributeWithAttempt(self, attr, attempt, isWritten);
}

/** `attempt` is the attempt that the value was written in, and `isWritten` tells whether that succeeded. */
function printerPrintAttributeWithAttempt(self: Pinned<Printer>, attr: Pinned<Attribute>, attempt: Attempt, isWritten: boolean): boolean {
  const value = self.out.endAttemptAsContent(attempt, isWritten);
  if (value === null) return false;
  // The comment would be printed after the closing quote, as Prettier does with `v-for="a in b // c"`. Leave the
  // value as is.
  if (endsWithLineSuffix(value, self.out.f)) return false;
  self.writeRawName(attr.rawName());
  self.out.token('="');
  self.out.startGroup();
  self.out.foreignAIrFormatterFormatterVoid(f => {
    writeWithQuoteEntities(value, f);
  });
  self.out.endGroup();
  self.out.token('"');
  return true;
}

/** `printExpand(doc, canHaveTrailingWhitespace)`, where `write` writes `doc`. */
export function printerPrintExpand(
  self: Pinned<Printer>,
  canHaveTrailingWhitespace: boolean,
  write: (a: Pinned<Printer>) => boolean,
): boolean {
  self.out.startIndent();
  self.out.softline();
  const isWritten = write(self);
  self.out.endIndent();
  if (canHaveTrailingWhitespace) self.out.softline();
  return isWritten;
}

/** `printAttribute`. Returns true if it wrote the attribute. */
export function printerEmbedAttribute(self: Pinned<Printer>, element: u32, attr: Pinned<Attribute>): boolean {
  const rawValue = attr.value;
  if (!(rawValue !== null && rawValue.length !== 0)) return false;
  if (shouldUnquoteAttributeValue(attr, self.options)) {
    self.writeRawName(attr.rawName());
    self.out.token("=");
    self.out.text(rawValue);
    return true;
  }
  const node = self.tree.nodes.room[element];
  const isPlain2 = !self.options.hasParentParser && !contains(rawValue, letters("{{"));
  const code = cowDeref_U8s(unescapeQuoteEntities(rawValue));
  if (attr.namespace.length === 0) {
    const all = cowDeref_U8s(attr.name);
    if (isText(all, "srcset") && (node.isFullName(letters("img")) || node.isFullName(letters("source"))))
      return printerPrintAttributeWith(self, attr, printer => printerPrintSrcset(printer, code));
    if (isText(all, "style") && isPlain2) return printerPrintAttributeWith(self, attr, printer => printerPrintStyle(printer, code));
    if (isPlain2 && isEventAttribute(all) && flavorIsOxfmt(self.options.scriptFlavor))
      return printerPrintAttributeWith(self, attr, printer => printerTextToDoc(printer, code, letters("babel"), SourceType.Unknown));
    if (isPlain2 && isEventAttribute(all)) {
      const inHtml = new InHtml(
        HtmlRoot.Program,
        /* isInAttribute */ true,
        /* isInInterpolation */ false,
        /* isInlineEventHandler */ true,
        /* isStyleAttribute */ false,
        QuoteStyle.Double,
        /* hasSingleQuotes */ false,
        /* hasBabelTree */ false,
      );
      // In a Vue file oxfmt replaces the `babel` parser no matter what it's called for, so the handler is
      // formatted like any script. Prettier, which can't see what's inside, hugs the result.
      return printerPrintAttributeWith(self, attr, printer =>
        printer.out.foreign(f => writeProgramInAttribute(f, code, Syntax.Babel, inHtml, Hug.Never)),
      );
    }
    if (isText(all, "class") && isPlain2) {
      return printerPrintAttributeWith(self, attr, printer => {
        printer.out.text(classNames(code).bytes());
        return true;
      });
    }
    if (isText(all, "allow") && isPlain2 && node.isFullName(letters("iframe")))
      return printerPrintAttributeWith(self, attr, printer => printerPrintPermissionsPolicy(printer, code));
  }
  switch (self.options.parser.kind) {
    case ParserKind.Vue:
      if (self.tree.nodes.room[element].has(FLAGS_IS_IN_V_PRE)) return false;
      return printerEmbedVueAttribute(self, element, attr, code);
    case ParserKind.Angular:
      return printerEmbedAngularAttribute(self, element, attr, rawValue, code);
    default:
      // Under `v-pre`, Vue treats it as a plain attribute, not code. Prettier formats it anyway.
      return false;
  }
}

/** `printSrcset` */
function printerPrintSrcset(self: Pinned<Printer>, value: Bytes): boolean {
  const candidates = parseSrcset(value);
  if (candidates === null) return false;
  const kinds: [
    [(a: Candidate) => number | null, string],
    [(a: Candidate) => number | null, string],
    [(a: Candidate) => number | null, string],
  ] = [
    [(it: Candidate): number | null => it.width, "w"],
    [(it: Candidate): number | null => it.height, "h"],
    [(it: Candidate): number | null => it.density, "x"],
  ];
  const all: Lasting<[(a: Candidate) => number | null, string][]> = [kinds[0], kinds[1], kinds[2]];
  let left: Lasting<[(a: Candidate) => number | null, string][]> = all;
  let found: [(a: Candidate) => number | null, string] | null = null;
  for (;;) {
    const left2: Lasting<[(a: Candidate) => number | null, string][]> = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const get = item[0];
    if (!candidates.all().some(x => get(x) !== null)) continue;
    found = item;
    break;
  }
  const kind: [(a: Candidate) => number | null, string] | null = found;
  let candidate: [(a: Candidate) => number | null, string] | null = null;
  for (;;) {
    const left2: Lasting<[(a: Candidate) => number | null, string][]> = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const get = item[0];
    if (!candidates.all().some(x => get(x) !== null)) continue;
    candidate = item;
    break;
  }
  if (candidate !== null) return false;
  const descriptors = pinned(roomy<Pinned<Buf>>(candidates.length));
  for (const candidate of candidates.all()) {
    const x = kind !== null ? kind[0](candidate) : null;
    let buf: Pinned<Buf>;
    if (x !== null) {
      const descriptor = numberToString(x);
      if (descriptor !== null) buf = descriptor;
      else return false;
    } else {
      buf = new Buf();
    }
    descriptors.push(buf);
  }
  const candidates2 = candidates.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of candidates2) {
    const wtf8LenUtf162 = wtf8LenUtf16(item.url);
    if (top === null || orderOf(wtf8LenUtf162, top) >= 0) {
      best = wtf8LenUtf162;
      top = wtf8LenUtf162;
    }
  }
  const maxUrlLen = best ?? 0;
  const bufs = descriptors.all();
  let best2: usize | null = null;
  let top2: usize | null = null;
  for (const buf of bufs) {
    const descriptor = buf.bytes();
    const index = indexOfCharUsize(descriptor, ch(".")) ?? descriptor.length;
    if (top2 === null || orderOf(index, top2) >= 0) {
      best2 = index;
      top2 = index;
    }
  }
  const maxDescriptorLeftLen = best2 ?? 0;
  return printerPrintExpand(self, true, printer => {
    const candidates2 = candidates.all();
    const bufs = descriptors.all();
    const count = Math.min(candidates2.length, bufs.length);
    for (let index = 0; index < count; index++) {
      const candidate = candidates2[index];
      const descriptor = bufs[index];
      if (index > 0) {
        printer.out.token(",");
        printer.out.line();
      }
      printer.out.text(candidate.url);
      if (descriptor.length === 0) continue;
      const x = maxUrlLen - wtf8LenUtf16(candidate.url) + 1 + maxDescriptorLeftLen;
      const descriptor2 = descriptor.bytes();
      const alignment = x - (indexOfCharUsize(descriptor2, ch(".")) ?? descriptor2.length);
      printer.out.startIf(true, null);
      printer.out.text(repeat(letters(" "), alignment).bytes());
      printer.out.endIf();
      printer.out.startIf(false, null);
      printer.out.token(" ");
      printer.out.endIf();
      printer.out.text(descriptor.bytes());
      const x2 = kind !== null ? kind[1] : "";
      printer.out.token(x2);
    }
    return true;
  });
}

/** `printStyle` */
function printerPrintStyle(self: Pinned<Printer>, value: Bytes): boolean {
  const inHtml = new InHtml(
    HtmlRoot.Program,
    /* isInAttribute */ false,
    /* isInInterpolation */ false,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ true,
    QuoteStyle.Double,
    /* hasSingleQuotes */ false,
    /* hasBabelTree */ false,
  );
  const options = pinned(optionsInHtml(self.options.format, inHtml));
  const document = caught(() => formatCssDocument(value, FormatCssParser.Css, options), ThrownFormatError);
  if (!!(document instanceof ThrownFormatError)) return false;
  return printerPrintExpand(self, true, printer => {
    printer.out.foreignAIrFormatterFormatterVoid(f => {
      cssEmbedWriteDocument(document, f);
    });
    return true;
  });
}

/** `printPermissionsPolicy` */
function printerPrintPermissionsPolicy(self: Pinned<Printer>, value: Bytes): boolean {
  const iterator = split(value, letters(";"));
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const directive = trimAscii(next);
    if (directive.length === 0) continue;
    count++;
  }
  if (count === 0) {
    // Prints the attribute with empty quotes.
    self.out.startGroup();
    self.out.endGroup();
    return true;
  }
  return printerPrintExpand(self, true, printer => {
    const iterator = split(value, letters(";"));
    let count2 = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const directive = trimAscii(next);
      if (directive.length === 0) continue;
      const i = count2++;
      let rest: Bytes | null = directive;
      const next2 = (): Bytes | null => {
        const text = rest;
        if (text === null) return null;
        let count = 0;
        for (const item of text) {
          if (isAsciiBlank(item)) break;
          count++;
        }
        const after = cut(text, count);
        rest = after.length !== 0 ? trimAsciiStart(after) : null;
        return cut(text, 0, count);
      };
      let count3 = 0;
      for (let index = next2(); index !== null; index = next2()) {
        const i2 = count3++;
        if (i2 > 0) printer.out.token(" ");
        printer.out.text(index);
      }
      if (i + 1 === count) {
        printer.out.tokenIfBreak(";");
      } else {
        printer.out.token(";");
        printer.out.line();
      }
    }
    return true;
  });
}
