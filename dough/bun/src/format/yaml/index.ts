"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes, trimAscii, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, endsWith, isText, lower } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { filled, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { crlfAsLf } from "../../bun-core/string/immutable/whitespace.ts";
import { ThrownParsersYamlParseErrorAndUsize } from "../../common/records.ts";
import { type Doc, Elements, Printer as CssDocPrinter, print, replaceEndOfLineWithLiteralLines } from "../css/doc.ts";
import { type FormatError, FormatErrorKind, ThrownFormatError, formatErrorBeforeNormalizingEndOfLine } from "../index.ts";
import { Parser, Scratch as FormatJsonScratch, format as formatJsonFormat } from "../json/index.ts";
import { type FormatOptions, QuoteStyle, TrailingCommas, flavorIsOxfmt } from "../options.ts";
import { Offsets } from "../range.ts";
import { Stack } from "../stack.ts";
import { Message, SyntaxError, ThrownSyntaxErrorSyntaxError } from "../syntax-error.ts";
import { BOM, hasPragmaInHashComment } from "../text.ts";
import { type Tree, build } from "./ast.ts";
import { Printer as PrinterPrinter } from "./printer.ts";
import { fileName } from "../../lint/paths.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ParseError, yamlParseAsWritten } from "../../parsers/yaml.ts";

/** Allocations that can be reused for the next file. */
export class Scratch implements Value {
  constructor(readonly elements: Inline<Pinned<Elements>>) {}

  static default(): Scratch {
    return new Scratch(Elements.default());
  }
}

/** True if Prettier treats the file at `path` as YAML. */
export function isYamlPath(path: Bytes): boolean {
  "use inline";
  const name = fileName(path);
  // Prettier's `getLanguageByFileName` compares lowercased names.
  const name2 = pinned(mappedBytes(name, lower));
  return NAMES.some(x => eqIgnoreAsciiCase(x, name2.bytes())) || EXTENSIONS.some(x => endsWith(name2.bytes(), x));
}

const EXTENSIONS: Lasting<Bytes[]> = [
  letters(".yml"),
  letters(".mir"),
  letters(".reek"),
  letters(".rviz"),
  letters(".sublime-syntax"),
  letters(".syntax"),
  letters(".yaml"),
  letters(".yaml-tmlanguage"),
  letters(".yaml.sed"),
  letters(".yml.mysql"),
];

const NAMES: Lasting<Bytes[]> = [
  letters(".clang-format"),
  letters(".clang-tidy"),
  letters(".clangd"),
  letters(".gemrc"),
  letters("CITATION.cff"),
  letters("glide.lock"),
  letters("pixi.lock"),
  letters(".prettierrc"),
  letters(".stylelintrc"),
  letters(".lintstagedrc"),
];

/** Returns the doc for `text`, whose line breaks are `\n`, as a tree. */
export function document(text: Bytes, options: Pinned<FormatOptions>): Doc {
  const elements = pinned(Elements.default());
  writeDocument(text, options, elements);
  return elements.toTree();
}

/** Converts an error that Bun's parser reports at byte `at`. */
function toFormatError(error: ParseError, at: usize): FormatError {
  "use cold";
  let message: Message;
  switch (error) {
    case ParseError.StackOverflow:
      return { kind: FormatErrorKind.NestedTooDeeply };
    case ParseError.OutOfMemory:
      message = Message.TooLarge;
      break;
    case ParseError.UnexpectedEof:
      message = Message.UnexpectedEnd;
      break;
    case ParseError.UnexpectedCharacter:
      message = Message.UnexpectedCharacter;
      break;
    case ParseError.TabIndentation:
      message = Message.TabAsIndentation;
      break;
    case ParseError.InvalidDirective:
    case ParseError.MultipleYamlDirectives:
      message = Message.InvalidDirective;
      break;
    case ParseError.UnresolvedTagHandle:
      message = Message.InvalidTag;
      break;
    case ParseError.MultilineImplicitKey:
      message = Message.KeyOverSeveralLines;
      break;
    case ParseError.MultipleAnchors:
    case ParseError.MultipleTags:
      message = Message.RepeatedProperty;
      break;
    case ParseError.UnexpectedDocumentStart:
    case ParseError.UnexpectedDocumentEnd:
      message = Message.UnclosedString;
      break;
    default:
      message = Message.UnexpectedToken;
  }
  return { kind: FormatErrorKind.SyntaxErrorAt, value: new SyntaxError(message, at >>> 0) };
}

/** Writes the doc for `text`, whose line breaks are `\n`, to `out`, which must be empty. */
function writeDocument(text: Bytes, options: Pinned<FormatOptions>, out: Pinned<Elements>): void {
  // Running out of stack overrides whatever other error was reported.
  const stack: Gc<Ref<Pinned<Stack>>> = new Ref<Pinned<Stack>>(Stack.new());
  // `yaml` treats U+0000 like any other character.
  const char = containsChar(text, 0);
  let withoutNul: Cow<Bytes, Pinned<Buf>>;
  if (char) {
    const all = pinned(new Buf());
    all.reserve(text.length);
    for (const item of text) all.push(Math.max(item, 1));
    withoutNul = { kind: CowKind.Owned, value: all };
  } else {
    withoutNul = { kind: CowKind.Borrowed, value: text };
  }
  const result = yamlParseAsWritten(cowDeref_U8s(withoutNul), (documents, tokens) => {
    const textBuild = build(text, documents, tokens, stack.value);
    if (textBuild instanceof ThrownSyntaxErrorSyntaxError) return textBuild;
    return textBuild;
  });
  let e: ThrownSyntaxErrorSyntaxError;
  let tree: Tree;
  let e2: ThrownParsersYamlParseErrorAndUsize;
  if (result instanceof ThrownParsersYamlParseErrorAndUsize) {
    e2 = result;
    const error = e2.error;
    throw new ThrownFormatError(toFormatError(error[0], Math.min(error[1], text.length)));
  }
  if (result instanceof ThrownSyntaxErrorSyntaxError) {
    e = result;
    const stack2 = stack.value;
    const error = e.error;
    throw new ThrownFormatError(
      stack2.getRanOut() ? { kind: FormatErrorKind.NestedTooDeeply } : { kind: FormatErrorKind.SyntaxErrorAt, value: error },
    );
  } else {
    tree = result;
  }
  // Without indentation there's no structure, so oxfmt uses at least 1.
  const { quoteStyle: x, trailingCommas: x2 } = options;
  const printer = pinned(
    new PrinterPrinter(
      tree,
      text,
      options.proseWrap,
      x === QuoteStyle.Single,
      options.bracketSpacing,
      x2 !== TrailingCommas.None,
      /* tabWidth */ Math.max(options.indentWidth, bitOf(flavorIsOxfmt(options.flavor))),
      flavorIsOxfmt(options.flavor),
      /* isLastDocument */ true,
      /* isFirstItemIgnored */ false,
      /* commentInBrackets */ null,
      /* printedEmptyLines */ vecOf<boolean>(filled<boolean>(text.length + 1, false)),
      /* lastGroupId */ 0,
      /* keyDepth */ 0,
      /* startOfContent */ (text.length - trimAsciiStart(text).length) >>> 0,
      out,
      stack.value,
    ),
  );
  printer.print(tree.root, true);
  if (stack.value.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
}

/** `/(?:[/\\]|^)\.(?:prettier|stylelint|lintstaged)rc$/`: a file that Prettier first tries to format as JSON. */
function canBeJson(path: Bytes): boolean {
  "use inline";
  const name = fileName(path);
  if (isText(name, ".prettierrc") || isText(name, ".stylelintrc") || isText(name, ".lintstagedrc")) return true;
  return false;
}

/** Appends the formatted `text` to `out`. `options.filepath` decides whether it can be JSON. */
export function format(text: Bytes, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): void {
  const rest = stripPrefixBytes(text, BOM);
  let hasBom: boolean;
  let text2: Bytes;
  if (rest !== null) {
    hasBom = true;
    text2 = rest;
  } else {
    hasBom = false;
    text2 = text;
  }
  // Prettier's `normalizeInputAndOptions`: the offsets count UTF-16 code units of `original`.
  const first = text.length - text2.length;
  const range = Offsets.new(text, first, options);
  let text3 = crlfAsLf(text2);
  if (
    (range.start >= range.end && cowDeref_U8s(text3).length !== 0) ||
    (options.requirePragma && !hasPragmaInHashComment(cowDeref_U8s(text3), [letters("format"), letters("prettier")])) ||
    (options.checkIgnorePragma && hasPragmaInHashComment(cowDeref_U8s(text3), [letters("noformat"), letters("noprettier")]))
  ) {
    out.add(text);
    return;
  }
  // Prettier has no YAML node that it can format on its own, so a range changes nothing.
  const isRange = range.start > first || range.end < text.length;
  if (
    options.insertPragma &&
    !options.requirePragma &&
    !isRange &&
    !hasPragmaInHashComment(cowDeref_U8s(text3), [letters("format"), letters("prettier")])
  ) {
    text3 = { kind: CowKind.Owned, value: pinned(concat(letters("# @format\n\n"), cowDeref_U8s(text3))) } as Cow<Bytes, Pinned<Buf>>;
  }
  const start = out.length;
  if (hasBom) out.add(BOM);
  // Prettier trims what JavaScript counts as whitespace, so it turns a lone no-break space into an empty file.
  if (trimAscii(cowDeref_U8s(text3)).length === 0) return;
  // It has to parse as YAML in any case.
  const document = scratch.elements;
  document.clear();
  try {
    try {
      writeDocument(cowDeref_U8s(text3), options, document);
    } catch (e) {
      if (!(e instanceof ThrownFormatError)) throw e;
      out.truncate(start);
      throw new ThrownFormatError(e.error);
    }
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    throw new ThrownFormatError(formatErrorBeforeNormalizingEndOfLine(e.error, text2));
  }
  if (isRange) {
    print(replaceEndOfLineWithLiteralLines({ kind: CowKind.Borrowed, value: cowDeref_U8s(text3) }), options, text, out);
    return;
  }
  const path = options.filepath;
  if (path !== null && canBeJson(path)) {
    const end = out.length;
    let result: true | ThrownFormatError;
    try {
      const room = pinned(FormatJsonScratch.default());
      formatJsonFormat(cowDeref_U8s(text3), Parser.Json, options, room, out);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownFormatError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownFormatError)) return;
    out.truncate(end);
  }
  const printer = pinned(CssDocPrinter.new(options, text, out));
  printer.print(document, 0, 0);
  printer.result();
}

// From src/format/yaml/mod.rs:
// YAML: a port of Prettier's `language-yaml`, on `yaml-unist-parser`'s tree, which is built from the output of Bun's
// parser.
