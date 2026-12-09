"use on demand";
"use among threads";
import { Buf, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, endsWith, isSame, isText, lower } from "../../../rust/bytes.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { contains, containsChar } from "../../bun-core/string/immutable.ts";
import { pushCrlfAsLf } from "../../bun-core/string/immutable/whitespace.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { FormatErrorKind, ThrownFormatError, formatErrorBeforeNormalizingEndOfLine } from "../index.ts";
import { Tracker, propagateExpand } from "../ir/document.ts";
import { Storage } from "../ir/formatter.ts";
import { PrinterBuffers, PrinterOptions, ThrownPrintError, formatErrorFrom, print } from "../ir/printer/index.ts";
import { type Attached, attach } from "./comments.ts";
import { type Frame, build } from "./document.ts";
import { Tree, parse } from "./parser.ts";
import { format as jsonRangeFormat } from "./range.ts";
import { sort } from "./sort-package-json.ts";
import { Frames, write } from "./writer.ts";
import {
  Expand,
  type Flavor,
  type FormatOptions,
  type IndentStyle,
  LineEnding,
  QuoteProperties,
  QuoteStyle,
  lineEndingAsBytes,
  lineEndingResolve,
  quoteStyleIsDouble,
  trailingCommasIsNone,
} from "../options.ts";
import { hasIgnorePragma, hasPragma, insertPragma } from "../pragma.ts";
import { Message, SyntaxError } from "../syntax-error.ts";
import { BOM } from "../text.ts";
import { fileName } from "../../lint/paths.ts";

export const enum Parser {
  /** Names are quoted, and there are no trailing commas. */
  Json,
  /** Names are quoted. A document with only comments is valid too. */
  Jsonc,
  /** Names and strings are quoted according to `quoteProps` and `singleQuote`. */
  Json5,
  /** `package.json`, `package-lock.json`, `composer.json` */
  JsonStringify,
}

/** Prettier's `parser` option. */
export function parserFromName(name: Bytes): Parser | null {
  if (isText(name, "json")) return Parser.Json;
  if (isText(name, "jsonc")) return Parser.Jsonc;
  if (isText(name, "json5")) return Parser.Json5;
  if (isText(name, "json-stringify")) return Parser.JsonStringify;
  return null;
}

/** The parser that Prettier infers from a file name. `null` if it isn't JSON. */
export function parserForPath(path: Bytes): Parser | null {
  const basename = pinned(mappedBytes(fileName(path), lower));
  const basename2 = basename.bytes();
  if (isText(basename2, "package.json") || isText(basename2, "package-lock.json") || isText(basename2, "composer.json"))
    return Parser.JsonStringify;
  // Prettier compares the lowercased name with the extensions as listed, so the ones with an uppercase letter
  // (`.4DForm`, `.4DProject`, `.JSON-tmLanguage`) never match.
  if (FILENAMES.some(other => isSame(other, basename2))) return Parser.Json;
  let found: [Bytes, Parser] | null = null;
  for (const item of EXTENSIONS) {
    const extension = item[0];
    if (endsWith(basename2, extension)) {
      found = item;
      break;
    }
  }
  const parser = found !== null ? found[1] : null;
  return parser;
}

const FILENAMES: Lasting<Bytes[]> = [
  letters(".all-contributorsrc"),
  letters(".arcconfig"),
  letters(".auto-changelog"),
  letters(".c8rc"),
  letters(".htmlhintrc"),
  letters(".imgbotconfig"),
  letters(".nycrc"),
  letters(".tern-config"),
  letters(".tern-project"),
  letters(".watchmanconfig"),
  letters(".babelrc"),
  letters(".jscsrc"),
  letters(".jshintrc"),
  letters(".jslintrc"),
  letters(".swcrc"),
];

const EXTENSIONS: Lasting<[Bytes, Parser][]> = [
  [letters(".importmap"), Parser.JsonStringify],
  [letters(".json"), Parser.Json],
  [letters(".avsc"), Parser.Json],
  [letters(".geojson"), Parser.Json],
  [letters(".gltf"), Parser.Json],
  [letters(".har"), Parser.Json],
  [letters(".ice"), Parser.Json],
  [letters(".json.example"), Parser.Json],
  [letters(".mcmeta"), Parser.Json],
  [letters(".sarif"), Parser.Json],
  [letters(".slnlaunch"), Parser.Json],
  [letters(".tact"), Parser.Json],
  [letters(".tfstate"), Parser.Json],
  [letters(".tfstate.backup"), Parser.Json],
  [letters(".topojson"), Parser.Json],
  [letters(".webapp"), Parser.Json],
  [letters(".webmanifest"), Parser.Json],
  [letters(".yy"), Parser.Json],
  [letters(".yyp"), Parser.Json],
  [letters(".jsonc"), Parser.Jsonc],
  [letters(".code-snippets"), Parser.Jsonc],
  [letters(".code-workspace"), Parser.Jsonc],
  [letters(".sublime-build"), Parser.Jsonc],
  [letters(".sublime-color-scheme"), Parser.Jsonc],
  [letters(".sublime-commands"), Parser.Jsonc],
  [letters(".sublime-completions"), Parser.Jsonc],
  [letters(".sublime-keymap"), Parser.Jsonc],
  [letters(".sublime-macro"), Parser.Jsonc],
  [letters(".sublime-menu"), Parser.Jsonc],
  [letters(".sublime-mousemap"), Parser.Jsonc],
  [letters(".sublime-project"), Parser.Jsonc],
  [letters(".sublime-settings"), Parser.Jsonc],
  [letters(".sublime-theme"), Parser.Jsonc],
  [letters(".sublime-workspace"), Parser.Jsonc],
  [letters(".sublime_metrics"), Parser.Jsonc],
  [letters(".sublime_session"), Parser.Jsonc],
  [letters(".json5"), Parser.Json5],
];

/** The settings derived from the options and the parser. */
export class Config implements Value {
  constructor(
    readonly parser: Parser,
    readonly flavor: Flavor,
    public printWidth: u32,
    readonly indentWidth: u32,
    readonly indentStyle: IndentStyle,
    public lineEnding: Bytes,
    readonly bracketSpacing: boolean,
    /** `objectWrap: "preserve"`: an object with a line break after its `{` stays broken. */
    readonly preservesWrap: boolean,
    readonly trailingComma: boolean,
    readonly quoteProperties: QuoteProperties,
    /** The quotes for all strings. `null` picks whichever needs fewer escapes. */
    readonly stringQuote: QuoteStyle | null,
    /** The quotes for a string that contains as many of one kind as of the other. */
    readonly preferredQuote: QuoteStyle,
    /** The quotes added to a name that has none. */
    readonly nameQuote: QuoteStyle,
    /** How many columns all lines are indented by, when formatting part of a document. */
    public alignment: u32,
  ) {}

  static new(parser: Parser, options: Pinned<FormatOptions>, text: Bytes): Config {
    // Prettier's `printString`. `json5` with `quoteProps: "preserve"` is how people asked for JSON with trailing
    // commas before `jsonc` existed.
    const isDouble =
      parser !== Parser.Json5 || (options.quoteProperties === QuoteProperties.Preserve && quoteStyleIsDouble(options.quoteStyle));
    const lineEnding = lineEndingAsBytes(lineEndingResolve(options.lineEnding, text));
    return new Config(
      parser,
      options.flavor,
      /* printWidth */ options.lineWidth,
      options.indentWidth,
      options.indentStyle,
      lineEnding,
      options.bracketSpacing,
      /* preservesWrap */ options.expand === Expand.Auto,
      (parser === Parser.Jsonc || parser === Parser.Json5) && !trailingCommasIsNone(options.trailingCommas),
      options.quoteProperties,
      /* stringQuote */ isDouble ? QuoteStyle.Double : null,
      /* preferredQuote */ options.quoteStyle,
      /* nameQuote */ isDouble ? QuoteStyle.Double : options.quoteStyle,
      /* alignment */ 0,
    );
  }

  isStringify(this: Pinned<Config>): boolean {
    return this.parser === Parser.JsonStringify;
  }
}

/** Everything that's allocated to format a document. It's reused for the next one. */
export class Scratch implements Value {
  constructor(
    readonly tree: Inline<Pinned<Tree>>,
    readonly frames: Inline<Pinned<Frames>>,
    readonly attached: Inline<Pinned<Vec<Attached>>>,
    readonly documentFrames: Inline<Pinned<Vec<Frame>>>,
    readonly storage: Inline<Pinned<Storage>>,
    readonly propagate: Inline<Pinned<Tracker>>,
    readonly printer: Inline<Pinned<PrinterBuffers>>,
    /** The text with every line break replaced by `\n`, if it has other kinds. */
    readonly normalized: Inline<Pinned<Buf>>,
  ) {}

  static default(): Scratch {
    "use inline";
    return new Scratch(
      Tree.default(),
      Frames.default(),
      new Vec<Attached>(),
      /* documentFrames */ new Vec<Frame>(),
      Storage.default(),
      /* propagate */ Tracker.default(),
      PrinterBuffers.default(),
      /* normalized */ new Buf(),
    );
  }
}

/** Appends the formatted `text` to `out`. */
export function format(text: Bytes, parser: Parser, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): void {
  const config = pinned(Config.new(parser, options, text));
  const text2 = stripPrefixBytes(text, BOM);
  let bom: Bytes;
  let text3: Bytes;
  if (text2 !== null) {
    bom = BOM;
    text3 = text2;
  } else {
    bom = OF_TEXT_TABLE;
    text3 = text;
  }
  // To Prettier, every `json` document has a pragma and none has an ignore pragma.
  const withPragma = pinned(new Buf());
  let text4 = text3;
  if (parser !== Parser.Json && (options.requirePragma || options.checkIgnorePragma || options.insertPragma)) {
    if ((options.requirePragma && !hasPragma(text4)) || (options.checkIgnorePragma && hasIgnorePragma(text4))) {
      out.add(text);
      return;
    }
    const isWhole = (options.rangeStart ?? 0) === 0 && options.rangeEnd === null;
    // The `json-stringify` printer can't print a comment.
    if (options.insertPragma && !options.requirePragma && isWhole && (parser as Parser) !== Parser.JsonStringify && !hasPragma(text4)) {
      insertPragma(text4, withPragma);
      text4 = withPragma.bytes();
    }
  }
  const normalized = pinned(scratch.normalized.taken());
  const hasCarriageReturn = containsChar(text4, 13);
  if (hasCarriageReturn) {
    normalized.length = 0;
    normalized.reserve(text4.length);
    pushCrlfAsLf(normalized, text4);
  }
  let result: true | ThrownFormatError;
  if (options.rangeStart !== null || options.rangeEnd !== null) {
    try {
      jsonRangeFormat(text, hasCarriageReturn ? normalized.bytes() : text4, config, options, scratch, out);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownFormatError)) throw e;
      result = e;
    }
  } else {
    // The BOM stays, even if only whitespace follows, which formats to nothing.
    out.add(bom);
    try {
      formatNormalized(hasCarriageReturn ? normalized.bytes() : text4, config, options, scratch, out);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownFormatError)) throw e;
      result = e;
    }
  }
  scratch.normalized.become(normalized);
  try {
    if (result instanceof ThrownFormatError) throw result;
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    throw new ThrownFormatError(formatErrorBeforeNormalizingEndOfLine(e.error, text4));
  }
}

/** Prettier's `coreFormat`. `text` has no byte order mark and no `\r`. */
export function formatNormalized(
  text: Bytes,
  config: Pinned<Config>,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
): void {
  const { tree, frames, attached, documentFrames, storage, propagate, printer } = scratch;
  parse(text, config, tree);
  // With this parser a comment is a syntax error, so no comment would have to move with a member.
  if (config.isStringify() && tree.comments.length === 0) {
    const how = options.sortPackageJson;
    if (how !== null) {
      const path = options.filepath;
      if (path !== null && isText(fileName(path), "package.json")) sort(text, tree, how);
    }
  }
  // The writer doesn't mark a line break in a string. See `FormatOptions.isInMarkdown`.
  const hasMarks = options.isInMarkdown && contains(text, letters("\\\n"));
  if (tree.comments.length === 0 && !hasMarks) {
    if (tree.nodes.length !== 0) write(text, tree, config, frames, out);
    return;
  }
  // Only `jsonc` accepts a document that's only comments.
  if (tree.comments.length !== 0 && (config.isStringify() || (tree.nodes.length === 0 && config.parser !== Parser.Jsonc))) {
    const isStringify = config.isStringify();
    throw new ThrownFormatError({
      kind: FormatErrorKind.SyntaxErrorAt,
      value: isStringify
        ? new SyntaxError(Message.UnexpectedToken, tree.comments.room[0].start)
        : new SyntaxError(Message.UnexpectedEnd, text.length >>> 0),
    });
  }
  attach(text, tree, attached);
  const root = build(text, tree, attached.all(), config, documentFrames, storage);
  propagateExpand(root, storage, propagate);
  // `config`'s line ending: the one from the options, or the text's if the options leave it to that.
  const printerOptions = pinned(options.clone());
  const lineEnding = config.lineEnding;
  printerOptions.lineEnding = isText(lineEnding, "\r\n")
    ? LineEnding.Crlf
    : lineEnding.length === 1 && lineEnding[0] === 13
      ? LineEnding.Cr
      : LineEnding.Lf;
  const printerOptions2 = PrinterOptions.new(printerOptions, text);
  const result = print(root, storage, text, printerOptions2, printer, out);
  let e: ThrownPrintError;
  if (result instanceof ThrownPrintError) {
    e = result;
    throw new ThrownFormatError(formatErrorFrom(e.error));
  }
}
