"use on demand";
"use among threads";
import { Buf, stripPrefix, stripPrefixBytes, stripSuffix, stripSuffixBytes, trimAsciiStart } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiBlank,
  isAsciiLetter,
  isSame,
  isText,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Formatter, eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { allFrom, either } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { isAllAscii } from "../../../bun-core/index.ts";
import {
  contains,
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny as immutableIndexOfAny,
  indexOfCharUsize,
  isValidUtf8,
  lastIndexOfAny,
  splitOnce,
} from "../../../bun-core/string/immutable.ts";
import { pushCrlfAsLf } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfU32AndFunctionPart } from "../../../common/manuals.ts";
import { group_Unit, ifGroupBreaks } from "../../ir/builders.ts";
import { type FormatElement, FormatterBuffers, IrFormatterFormatter } from "../../ir/formatter.ts";
import { Outcome, PLACEHOLDER, PrinterBuffers, PrinterOptions, ThrownPrintError, print } from "../../ir/printer/index.ts";
import type { Scratch as IrRunScratch } from "../../ir/run.ts";
import { NO_COMMENTS } from "../comments.ts";
import { JsFormatContext } from "../context.ts";
import type { Emitter } from "./emit/call.ts";
import { commentsBetween, isCommentSettled, isInert } from "./emit/comments.ts";
import { Follow, followStatement } from "./emit/follow.ts";
import type { Part } from "./emit/function.ts";
import { type Hole, compareStatement, newEmitter, writeStatement } from "./emit/index.ts";
import { holeOf } from "./emit/statement.ts";
import { Buffers as SettledLexerBuffers, type Comment, Gap, Lexer, T } from "./lexer.ts";
import type { Parser } from "./parser/expression.ts";
import {
  Buffers as SettledParserBuffers,
  Language,
  Style,
  newParser,
  parserAreStatementsLinked,
  parserHasDuplicateExports,
} from "./parser/index.ts";
import { parserTopLevelStatement } from "./parser/statement.ts";
import { COMMENT, K, MULTILINE, NONE, type Node, TYPE_ONLY, Tree, UNSURE } from "./tree.ts";
import { PrintedImport, UnchangedImports } from "../sort-imports/oxfmt/run.ts";
import {
  AttributePosition,
  DebugComments,
  type Flavor,
  type FormatOptions,
  HtmlRoot,
  LineEnding,
  OperatorPosition,
  arrowParenthesesIsAsNeeded,
  indentStyleIsTab,
  lineEndingResolve,
  quotePropertiesIsConsistent,
  quoteStyleAsByte,
  semicolonsIsAlways,
} from "../../options.ts";
import { writeWithLineEnding } from "../../range.ts";
import { Oxc } from "../../tailwind.ts";
import { ScannerStopsBuffer } from "../../../model/highway.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";

/** Allocations that are reused for the next file. */
export class Scratch implements Value {
  constructor(
    readonly tree: Inline<Pinned<Tree>>,
    readonly parser: Inline<Pinned<SettledParserBuffers>>,
    readonly lexer: Inline<Pinned<SettledLexerBuffers>>,
    readonly stops: Inline<Pinned<ScannerStopsBuffer>>,
    readonly holes: Inline<Pinned<Vec<Hole>>>,
    readonly cache: Inline<Pinned<HashMap<[u32, Part], FormatElement, typeof OfU32AndFunctionPart>>>,
    readonly follow: Inline<Pinned<Follow>>,
    readonly formatter: Inline<Pinned<FormatterBuffers>>,
    readonly printer: Inline<Pinned<PrinterBuffers>>,
    readonly printed: Inline<Pinned<Buf>>,
    readonly elisions: Inline<Pinned<Vec<Elision>>>,
    readonly reduced: Inline<Pinned<Buf>>,
    /** See `Parser.hasSkipped`. */
    public hasSkipped: boolean,
    public hasSemicolons: boolean,
    public hasCarriageReturns: boolean,
    /** The text without carriage returns */
    readonly lines: Inline<Pinned<Buf>>,
    public areImportsUnsettled: boolean,
  ) {}

  moved(): Scratch {
    return new Scratch(
      this.tree.moved(),
      this.parser.moved(),
      this.lexer.moved(),
      this.stops.moved(),
      this.holes.moved(),
      this.cache.moved(),
      this.follow.moved(),
      this.formatter.moved(),
      this.printer.moved(),
      this.printed.moved(),
      this.elisions.moved(),
      this.reduced.moved(),
      this.hasSkipped,
      this.hasSemicolons,
      this.hasCarriageReturns,
      this.lines.moved(),
      this.areImportsUnsettled,
    );
  }

  become(this: Pinned<Scratch>, other: Scratch): void {
    this.tree.become(other.tree);
    this.parser.become(other.parser);
    this.lexer.become(other.lexer);
    this.stops.become(other.stops);
    this.holes.become(other.holes);
    this.cache.become(other.cache);
    this.follow.become(other.follow);
    this.formatter.become(other.formatter);
    this.printer.become(other.printer);
    this.printed.become(other.printed);
    this.elisions.become(other.elisions);
    this.reduced.become(other.reduced);
    this.hasSkipped = other.hasSkipped;
    this.hasSemicolons = other.hasSemicolons;
    this.hasCarriageReturns = other.hasCarriageReturns;
    this.lines.become(other.lines);
    this.areImportsUnsettled = other.areImportsUnsettled;
  }

  static default(): Scratch {
    "use inline";
    return new Scratch(
      Tree.default(),
      SettledParserBuffers.default(),
      SettledLexerBuffers.default(),
      ScannerStopsBuffer.default(),
      /* holes */ new Vec<Hole>(),
      /* cache */ HashMap.default2(OfU32AndFunctionPart),
      Follow.default(),
      FormatterBuffers.default(),
      PrinterBuffers.default(),
      /* printed */ new Buf(),
      new Vec<Elision>(),
      /* reduced */ new Buf(),
      /* hasSkipped */ false,
      /* hasSemicolons */ false,
      /* hasCarriageReturns */ false,
      /* lines */ new Buf(),
      /* areImportsUnsettled */ false,
    );
  }

  reduce(this: Pinned<Scratch>, text: Bytes): Verdict {
    this.reduced.length = 0;
    this.reduced.reserve(text.length);
    let at: usize = 0;
    for (const elision of this.elisions.all()) {
      const [before, after] = elision.aroundPlaceholder(this.hasSemicolons);
      const kept = at <= elision.start && elision.start <= text.length ? cut(text, at, elision.start) : NOTHING;
      if (contains(kept, bytesNear(PLACEHOLDER))) return Verdict.Unknown;
      const bytess: Lasting<Bytes[]> = [kept, before, bytesNear(PLACEHOLDER), after];
      for (const part of bytess) this.reduced.add(part);
      at = elision.end;
    }
    const rest = at <= text.length ? cut(text, at) : NOTHING;
    this.reduced.add(rest);
    if (this.reduced.length * 5 < text.length * 4 && !contains(rest, bytesNear(PLACEHOLDER))) return Verdict.Reduced;
    return Verdict.Unknown;
  }

  /** The file with placeholders for the statements that are formatted. See `FormatOptions.isReduced`. */
  getReduced(this: Pinned<Scratch>): Bytes {
    return this.reduced.bytes();
  }

  /**
   * Returns the result of formatting `text`, if it follows from `formatted`, which is what `Scratch.reduced`
   * was just formatted to with `scratch`.
   */
  restore(this: Pinned<Scratch>, text: Bytes, formatted: Bytes, scratch: Pinned<IrRunScratch>, out: Pinned<Buf>): Pinned<Buf> | null {
    const outcome = scratch.printer.outcome;
    if (require(outcome.placeholders === this.elisions.length) === null) return null;
    if (require(!outcome.hasPlaceholderInTry) === null) return null;
    if (isSame(formatted, this.reduced.bytes())) return Buf.over(text, text.length);
    if (require(!this.hasSkipped && !this.hasCarriageReturns) === null) return null;
    out.reserve(text.length + (text.length >> 2) + 64);
    let rest = formatted;
    for (const elision of this.elisions.all()) {
      const [before, after] = elision.aroundPlaceholder(this.hasSemicolons);
      const parts = splitOnce(rest, bytesNear(PLACEHOLDER));
      if (parts === null) return null;
      const [kept, placeholder] = parts;
      const kept2 = stripSuffixBytes(kept, before);
      if (kept2 === null) return null;
      const lines = stripSuffixBytes(kept2, elision.indentation(text));
      if (lines === null) return null;
      if (require(endsWithText(lines, "\n") || out.length + lines.length === 0) === null) return null;
      out.add(kept2);
      if (!(elision.start <= elision.end && elision.end <= text.length)) return null;
      out.add(cut(text, elision.start, elision.end));
      const prefixBytes = stripPrefixBytes(placeholder, after);
      if (prefixBytes === null) return null;
      rest = prefixBytes;
    }
    if (require(!contains(rest, bytesNear(PLACEHOLDER))) === null) return null;
    out.add(rest);
    return out;
  }
}

function areOptionsSupported(options: Pinned<FormatOptions>): boolean {
  const holds =
    options.indentWidth >= 1 &&
    options.indentWidth <= 16 &&
    options.lineWidth <= 10000 &&
    options.experimentalOperatorPosition !== OperatorPosition.Start &&
    !options.experimentalTernaries &&
    options.parser === null &&
    options.rangeStart === null &&
    options.rangeEnd === null &&
    options.cursorOffset === null &&
    !options.insertPragma &&
    !(options.isInMarkdown || options.isMdxJsx || options.isMdxEsSyntax) &&
    !options.isInHtmlFile &&
    options.inHtml.root === HtmlRoot.None &&
    options.htmlTemplateDepth === 0 &&
    options.jsdoc === null &&
    (options.tailwind === null || options.tailwind.oxc !== Oxc.After);
  return holds && options.debugComments === DebugComments.Off;
}

function languageOf(path: Bytes): Language | null {
  const lastIndex = immutableLastIndexOfChar(path, ch("."));
  if (lastIndex === null) return null;
  if (lastIndex > path.length) return null;
  const extension = cut(path, lastIndex);
  let isTypescript: boolean;
  if (isText(extension, ".ts") || isText(extension, ".tsx") || isText(extension, ".mts") || isText(extension, ".cts")) {
    isTypescript = true;
  } else if (isText(extension, ".js") || isText(extension, ".jsx") || isText(extension, ".mjs") || isText(extension, ".cjs")) {
    isTypescript = false;
  } else {
    return null;
  }
  const indexOfAny = lastIndexOfAny(path, letters("/\\"));
  const from = indexOfAny !== null ? indexOfAny + 1 : 0;
  if (from > path.length) return null;
  const name = cut(path, from);
  const isDeclarationFile = isTypescript && contains(name, letters(".d."));
  if (isDeclarationFile && !endsWithText(path, ".d.ts")) return null;
  return new Language(
    isTypescript,
    /* hasJsx */ !isTypescript || isText(extension, ".tsx"),
    /* allowsModuleSyntax */ !(isText(extension, ".cjs") || isText(extension, ".cts")),
    /* reservesAngleBrackets */ isText(extension, ".mts") || isText(extension, ".cts"),
    isDeclarationFile,
  );
}

function isTextSupported(text: Bytes, isAscii2: boolean): boolean {
  "use inline";
  return (
    text.length < 0x3fffffff &&
    endsWithText(text, "\n") &&
    immutableIndexOfAny(text, letters("\u0000\r\x7f")) === null &&
    (isAscii2 || (isValidUtf8(text) && !contains(text, letters("\xe2\x80\xa8")) && !contains(text, letters("\xe2\x80\xa9"))))
  );
}

/** False if the first block of a statement is indented in another style, so that next to nothing is formatted. */
function isIndentedAlike(text: Bytes, options: Pinned<FormatOptions>): boolean {
  const at = indexOf(text, letters("{\n"));
  if (at === null) return true;
  const lastIndex = immutableLastIndexOfChar(cut(text, 0, at), 10);
  const line = lastIndex !== null ? lastIndex + 1 : 0;
  const inside = cut(text, at + 2);
  let count = 0;
  for (const item of inside) {
    if (!(item === 32 || item === 9)) break;
    count++;
  }
  if (count === 0) return true;
  if (!isAsciiLetter(text[line])) return true;
  if (indentStyleIsTab(options.indentStyle)) return isText(cut(inside, 0, count), "\t");
  return count === options.indentWidth && inside[0] === ch(" ");
}

export function verdictFmt(self: Verdict, f: Formatter): true | null {
  "use inline";
  let x: string;
  switch (self) {
    case Verdict.Formatted:
      x = "Formatted";
      break;
    case Verdict.Reduced:
      x = "Reduced";
      break;
    default:
      x = "Unknown";
      break;
  }
  f.add(x);
  return true;
}

/** What `check` found. */
export const enum Verdict {
  /** Formatting succeeds and changes nothing. */
  Formatted,
  /** Only `Scratch.reduced` has to be formatted. */
  Reduced,
  Unknown,
}

/** `text` is the content of the JavaScript or TypeScript file at `path`, which isn't a Flow file. */
export function settledCheck(path: Bytes, text: Bytes, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>): Verdict {
  const resolve2 = lineEndingResolve(options.lineEnding, text);
  let hasCarriageReturns: boolean;
  if (resolve2 === LineEnding.Lf) hasCarriageReturns = false;
  else if (resolve2 === LineEnding.Crlf) hasCarriageReturns = true;
  else return Verdict.Unknown;
  scratch.hasCarriageReturns = hasCarriageReturns;
  if (!scratch.hasCarriageReturns) return checkLines(path, text, options, scratch);
  let lines = pinned(scratch.lines.taken());
  lines.length = 0;
  pushCrlfAsLf(lines, text);
  let verdict = Verdict.Unknown;
  if (lines.length + immutableCountChar(lines.bytes(), 10) === text.length && immutableCountChar(text, 10) === text.length - lines.length)
    verdict = checkLines(path, lines.bytes(), options, scratch);
  if (verdict === Verdict.Reduced) {
    lines.length = 0;
    writeWithLineEnding(scratch.reduced.bytes(), letters("\r\n"), lines);
    const old = lines;
    lines = scratch.reduced.moved();
    scratch.reduced.become(old);
  }
  scratch.lines.become(lines);
  return verdict;
}

/** The lines of `text` end with line feeds. */
function checkLines(path: Bytes, text: Bytes, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>): Verdict {
  const sort = options.sortImports;
  if (sort === null || sort.onlyMovesImports()) {
    const verdict = checkWith(path, text, options, Imports.Checked, scratch);
    const old = scratch.areImportsUnsettled;
    scratch.areImportsUnsettled = false;
    if (!old) return verdict;
  }
  if (sort !== null && sort.onlyLooksAtImports()) return checkWith(path, text, options, Imports.Kept, scratch);
  return Verdict.Unknown;
}

const enum Imports {
  /** Like other statements, and with `UnchangedImports` if they're sorted. */
  Checked,
  /** Everything up to the first token after the last import is left to the formatter. */
  Kept,
}

function checkWith(path: Bytes, text: Bytes, options: Pinned<FormatOptions>, imports: Imports, scratch: Pinned<Scratch>): Verdict {
  const language = languageOf(path);
  if (language === null) return Verdict.Unknown;
  const filepath = options.filepath;
  const isRenamed = filepath !== null && filepath.length !== 0 && !isSame(filepath, path);
  const isAscii2 = isAllAscii(text);
  if (isRenamed || !areOptionsSupported(options) || !isTextSupported(text, isAscii2) || !isIndentedAlike(text, options))
    return Verdict.Unknown;
  // The parser would ask for the order of classes that aren't sorted.
  if (options.tailwind !== null && (contains(text, letters("prettier-ignore")) || contains(text, letters("oxfmt-ignore"))))
    return Verdict.Unknown;
  const bytes = Math.max(text.length, 0xc000);
  scratch.tree.nodes.growsTo(bytes >> 1);
  scratch.tree.lists.growsTo(bytes >> 2);
  scratch.lexer.tokens.growsTo(bytes >> 1);
  scratch.lexer.blocks.growsTo((bytes >> 6) + 3);
  scratch.formatter.makeRoomForDocumentOf(text);
  const stops = pinned(scratch.stops.moved());
  scratch.stops.become(ScannerStopsBuffer.default());
  const x = stops.find(text);
  const old = pinned(scratch.lexer.moved());
  scratch.lexer.become(SettledLexerBuffers.default());
  const lexer = pinned(Lexer.new(text, x, old, options.lineWidth, options.indentWidth));
  const style = new Style(
    quoteStyleAsByte(options.quoteStyle),
    quoteStyleAsByte(options.jsxQuoteStyle),
    semicolonsIsAlways(options.semicolons),
    /* insideBraces */ options.bracketSpacing ? Gap.Space : Gap.None,
    arrowParenthesesIsAsNeeded(options.arrowParentheses),
    /* hasOneAttributePerLine */ options.attributePosition === AttributePosition.Multiline,
    /* hasConsistentKeys */ quotePropertiesIsConsistent(options.quoteProperties),
  );
  const tree = pinned(scratch.tree.moved());
  scratch.tree.become(Tree.default());
  const buffers = pinned(scratch.parser.moved());
  scratch.parser.become(SettledParserBuffers.default());
  const parser = pinned(newParser(lexer, tree, buffers, language, [style, options.tailwind]));
  const mine = NO_COMMENTS();
  const context = pinned(JsFormatContext.withoutFile(options.clone(), mine));
  const scratchOld = pinned(scratch.formatter.moved());
  scratch.formatter.become(FormatterBuffers.default());
  const formatter = pinned(IrFormatterFormatter.new(context, text, scratchOld));
  const flags = !language.isTypescript;
  const flags2 = !endsWithText(path, ".ts");
  scratch.follow.setOptions(options);
  const file = checkFile(parser, formatter, [flags, flags2, isAscii2], imports, scratch);
  let verdict: Verdict;
  if (file !== null && file) {
    verdict = Verdict.Formatted;
  } else if (file !== null && !file && !parserAreStatementsLinked(parser) && !language.isDeclarationFile) {
    scratch.hasSkipped = parser.hasSkipped;
    scratch.hasSemicolons = semicolonsIsAlways(options.semicolons);
    verdict = scratch.reduce(text);
  } else {
    verdict = Verdict.Unknown;
  }
  scratch.formatter.become(formatter.finish()[1]);
  scratch.tree.become(parser.tree.moved());
  scratch.parser.become(parser.buffers.moved());
  scratch.lexer.become(parser.lx.moved().intoBuffers());
  scratch.stops.become(stops);
  return verdict;
}

export function writePlaceholder(f: Pinned<IrFormatterFormatter>): void {
  ifGroupBreaks(PLACEHOLDER).fmt(f);
  group_Unit(true).fmt(f);
}

/** Consecutive statements that are formatted. */
class Elision implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly hasComments: boolean,
    readonly hasModuleSyntax: boolean,
  ) {}

  withStart(value: u32): Elision {
    "use inline";
    return new Elision(/* start */ value, this.end, this.hasComments, this.hasModuleSyntax);
  }

  withHasComments(value: boolean): Elision {
    "use inline";
    return new Elision(this.start, this.end, /* hasComments */ value, this.hasModuleSyntax);
  }

  withHasModuleSyntax(value: boolean): Elision {
    "use inline";
    return new Elision(this.start, this.end, this.hasComments, /* hasModuleSyntax */ value);
  }

  withEnd(value: u32): Elision {
    "use inline";
    return new Elision(this.start, /* end */ value, this.hasComments, this.hasModuleSyntax);
  }

  indentation(text: Bytes): Bytes {
    const before = this.start <= text.length ? cut(text, 0, this.start) : NOTHING;
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      if (before[i] === 10) break;
      count++;
    }
    const from = before.length - count;
    return from <= before.length ? cut(before, from) : NOTHING;
  }

  /** What's before and after the `PLACEHOLDER`. */
  aroundPlaceholder(hasSemicolons: boolean): [Bytes, Bytes] {
    const before = !this.hasModuleSyntax
      ? NOTHING
      : (this.hasModuleSyntax as boolean) && hasSemicolons
        ? letters("export {};\n")
        : letters("export {}\n");
    const after =
      !this.hasComments && !hasSemicolons
        ? NOTHING
        : !this.hasComments && hasSemicolons
          ? letters(";")
          : this.hasComments && !hasSemicolons
            ? letters(" //")
            : letters("; //");
    return [before, after];
  }
}

/** False if `comment`, which is before the first token, may be an invalid `/// <reference />`. */
function isKnownPragma(comment: Comment, src: Bytes): boolean {
  const text = comment.start <= comment.end && comment.end <= src.length ? cut(src, comment.start, comment.end) : NOTHING;
  const rest = stripPrefix(text, "///");
  const tag = rest !== null ? stripPrefix(trimAsciiStart(rest), "<") : null;
  if (tag === null) return true;
  const to = "reference".length;
  const name = to <= tag.length ? cut(tag, 0, to) : NOTHING;
  if (!eqIgnoreAsciiCase(name, letters("reference"))) return true;
  let self_: Bytes | null = null;
  for (const item of [letters('reference types="'), letters('reference path="'), letters('reference lib="')] as const) {
    const f = (it: Bytes): Bytes | null => {
      const rest = stripPrefixBytes(tag, it);
      if (rest === null) return null;
      return stripSuffix(rest, '" />');
    };
    const f2 = f(item);
    if (f2 !== null) {
      self_ = f2;
      break;
    }
  }
  return self_ !== null && !containsChar(self_, ch('"'));
}

/** Returns true if all of the file is formatted. */
function checkFile(
  parser: Pinned<Parser>,
  f: Pinned<IrFormatterFormatter>,
  flags: [boolean, boolean, boolean],
  how: Imports,
  scratch: Pinned<Scratch>,
): boolean | null {
  const src = parser.lx.src;
  const base = PrinterOptions.new(f.options(), src);
  const printerOptions = new PrinterOptions(
    base.indentWidth,
    base.printWidth,
    LineEnding.Lf,
    base.indentStyle,
    base.flavor,
    base.marksLineBreaksInTexts,
  );
  const list2 = List.new(src, 0, ((src.length >>> 0) - 1) >>> 0, 0, printerOptions);
  if (list2 === null) return null;
  let list = list2;
  if (startsWithText(src, "#!")) {
    const end = indexOfCharUsize(src, 10);
    if (end === null) return null;
    const at = end - 1;
    if (at >= src.length) return null;
    if (require(!isAsciiBlank(src[at])) === null) return null;
    list = list.withAt(end >>> 0);
    const ref = new Ref<List>(list);
    const result = listNextLine(ref, true);
    list = ref.value;
    if (result === null) return null;
  }
  const all = parser.lx.comments.all();
  let condition: boolean = true;
  for (const item of all) {
    if (item.start >= parser.lx.at.start) break;
    if (!isKnownPragma(item, src)) {
      condition = false;
      break;
    }
  }
  if (require(condition) === null) return null;
  scratch.elisions.length = 0;
  let hasOnlyDirectives: boolean = true;
  let counts: [u32, u32] = [0, 0];
  if (require(parser.lx.at.token !== T.Eof) === null) return null;
  const sort = f.options().sortImports;
  const imports = pinned(UnchangedImports.default());
  let isAfterImport: boolean = false;
  while (parser.lx.at.token !== T.Eof) {
    const id = parserTopLevelStatement(parser, hasOnlyDirectives);
    if (id === null) return null;
    parser.lx.findLongLines();
    const tree = parser.tree;
    const comments = parser.lx.comments.all();
    hasOnlyDirectives &&= tree.kind(id) === K.Directive;
    scratch.holes.length = 0;
    const checker = pinned(
      new Checker(
        newEmitter(f, tree, comments, [scratch.holes, scratch.cache, scratch.follow], flags),
        parser.lx.longLines.all(),
        list.nextComment,
        printerOptions,
        scratch.printer,
        scratch.printed,
        scratch.elisions,
        counts,
      ),
    );
    const gap = list.at;
    const failures = counts[0];
    const ref = new Ref<List>(list);
    checker.item(ref, id, (parser.lx.at.token as T) !== T.Eof ? parser.lx.at.start : null);
    list = ref.value;
    if (sort !== null) {
      const node = tree.node(id);
      let isImport2 = node.kind === K.Import;
      if (!isImport2) {
        let holds = node.kind === K.Empty;
        if (holds) {
          if (!(node.start <= node.end && node.end <= src.length)) return null;
          holds = contains(cut(src, node.start, node.end), letters("import"));
        }
        isImport2 = holds;
      }
      if (how === Imports.Kept && isImport2) {
        checker.elisions.length = 0;
        list = list.withIsFormatted(false);
        list = list.withIsEliding(false);
      } else if (how === Imports.Kept && !isImport2) {
        // What's between the imports ends up before it, and may lack a semicolon.
        let condition = !isAfterImport;
        if (!condition) {
          const at = node.start;
          if (at >= src.length) return null;
          condition = isAsciiLetter(src[at]);
        }
        if (require(condition) === null) return null;
        if (checker.elisions.length > 0 && isAfterImport) {
          checker.elisions.room[0] = checker.elisions.room[0].withStart(Math.max(checker.elisions.room[0].start, node.start));
        }
      } else {
        // Imports are left out of the reduced text together or not at all.
        scratch.areImportsUnsettled = true;
        if (isImport2) {
          if (require(checker.counts[0] === failures && list.isAtLineStart) === null) return null;
          if (addImport(imports, checker.emitter, gap, node) === null) return null;
        } else {
          if (require(imports.finish(sort)) === null) return null;
        }
        scratch.areImportsUnsettled = false;
      }
      isAfterImport = isImport2;
    }
    if (require(!checker.hasFailedTooOften()) === null) return null;
    counts = checker.counts;
  }
  scratch.areImportsUnsettled = sort !== null && !imports.finish(sort);
  if (require(!scratch.areImportsUnsettled) === null) return null;
  if (require(!hasOnlyDirectives || parser.lx.comments.length === 0) === null) return null;
  if (require(!parserHasDuplicateExports(parser)) === null) return null;
  return list.isFormatted;
}

/** `import` is formatted, and so are the comments from `gap` on, which is at the start of a line. */
function addImport(imports: Pinned<UnchangedImports>, e: Pinned<Emitter>, gap: u32, import_: Node): true | null {
  if (!imports.isEmpty()) {
    for (const comment of commentsBetween(e, gap, import_.start)) {
      const at = comment.start;
      if (at <= e.src.length && endsWithText(cut(e.src, 0, at), "\n\n")) imports.emptyLine();
      imports.comment();
    }
    const at = import_.start;
    if (at <= e.src.length && endsWithText(cut(e.src, 0, at), "\n\n")) imports.emptyLine();
  }
  const source = e.tree.node(import_.d);
  if (!(source.start <= source.end && source.end <= e.src.length)) return null;
  imports.import(
    new PrintedImport(
      cut(e.src, source.start, source.end),
      /* isSideEffect */ import_.op === T.Str,
      import_.has(TYPE_ONLY),
      /* hasDefault */ import_.a !== NONE,
      /* hasNamespace */ import_.b !== NONE,
      /* hasNamed */ e.tree.node(import_.c).len > 0,
    ),
  );
  return true;
}

function require(condition: boolean): true | null {
  return condition ? true : null;
}

/** The printer's `measuredGroupFits` after a statement. */
const enum Measured {
  Yes,
  AsBefore,
  Maybe,
}

/** The state of checking a list of statements. */
class List implements Value {
  constructor(
    readonly src: Bytes,
    readonly indentation: Bytes,
    readonly flavor: Flavor,
    readonly at: u32,
    readonly end: u32,
    /** The index of the first comment that doesn't start before `at`. */
    readonly nextComment: usize,
    readonly isAtLineStart: boolean,
    readonly isFormatted: boolean,
    readonly measured: Measured,
    /** The last elision ends in this list, and the next statement can be added to it. */
    readonly isEliding: boolean,
    /** For the statements since the start of that elision. */
    readonly isMeasuredInElision: boolean,
  ) {}

  withAt(value: u32): List {
    "use inline";
    return new List(
      this.src,
      this.indentation,
      this.flavor,
      /* at */ value,
      this.end,
      this.nextComment,
      this.isAtLineStart,
      this.isFormatted,
      this.measured,
      this.isEliding,
      this.isMeasuredInElision,
    );
  }

  withIsFormatted(value: boolean): List {
    "use inline";
    return new List(
      this.src,
      this.indentation,
      this.flavor,
      this.at,
      this.end,
      this.nextComment,
      this.isAtLineStart,
      /* isFormatted */ value,
      this.measured,
      this.isEliding,
      this.isMeasuredInElision,
    );
  }

  withIsEliding(value: boolean): List {
    "use inline";
    return new List(
      this.src,
      this.indentation,
      this.flavor,
      this.at,
      this.end,
      this.nextComment,
      this.isAtLineStart,
      this.isFormatted,
      this.measured,
      /* isEliding */ value,
      this.isMeasuredInElision,
    );
  }

  withNextComment(value: usize): List {
    "use inline";
    return new List(
      this.src,
      this.indentation,
      this.flavor,
      this.at,
      this.end,
      /* nextComment */ value,
      this.isAtLineStart,
      this.isFormatted,
      this.measured,
      this.isEliding,
      this.isMeasuredInElision,
    );
  }

  withIsAtLineStart(value: boolean): List {
    "use inline";
    return new List(
      this.src,
      this.indentation,
      this.flavor,
      this.at,
      this.end,
      this.nextComment,
      /* isAtLineStart */ value,
      this.isFormatted,
      this.measured,
      this.isEliding,
      this.isMeasuredInElision,
    );
  }

  withMeasured(value: Measured): List {
    "use inline";
    return new List(
      this.src,
      this.indentation,
      this.flavor,
      this.at,
      this.end,
      this.nextComment,
      this.isAtLineStart,
      this.isFormatted,
      /* measured */ value,
      this.isEliding,
      this.isMeasuredInElision,
    );
  }

  withIsMeasuredInElision(value: boolean): List {
    "use inline";
    return new List(
      this.src,
      this.indentation,
      this.flavor,
      this.at,
      this.end,
      this.nextComment,
      this.isAtLineStart,
      this.isFormatted,
      this.measured,
      this.isEliding,
      /* isMeasuredInElision */ value,
    );
  }

  /** `null` if `start` isn't at the start of a line. */
  static new(src: Bytes, start: u32, end: u32, nextComment: usize, options: PrinterOptions): List | null {
    if (start > src.length) return null;
    const before = cut(src, 0, start);
    const blank = indentStyleIsTab(options.indentStyle) ? 9 : ch(" ");
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      if (before[i] !== blank) break;
      count++;
    }
    const at = before.length - count;
    const lines = cut(before, 0, at);
    const indentation = cut(before, at);
    if (require(lines.length === 0 || (lines.length > 0 && lines[lines.length - 1] === 10)) === null) return null;
    return new List(
      src,
      indentation,
      options.flavor,
      /* at */ start,
      end,
      nextComment,
      /* isAtLineStart */ true,
      /* isFormatted */ true,
      Measured.AsBefore,
      /* isEliding */ false,
      /* isMeasuredInElision */ false,
    );
  }
}

function listNextLine(self: Ref<List>, allowsEmptyLine: boolean): true | null {
  if (self.value.at > self.value.src.length) return null;
  const rest = cut(self.value.src, self.value.at);
  let rest2: Bytes;
  done: {
    if (rest.length >= 2 && rest[0] === 10 && rest[1] === 10) {
      const rest3 = cut(rest, 2);
      if (allowsEmptyLine) {
        rest2 = rest3;
        break done;
      }
    }
    if (rest.length >= 1 && rest[0] === 10) {
      const rest3 = cut(rest, 1);
      rest2 = rest3;
    } else {
      return null;
    }
  }
  const rest3 = stripPrefixBytes(rest2, self.value.indentation);
  if (rest3 === null) return null;
  self.value = self.value.withAt((self.value.src.length - rest3.length) >>> 0);
  return true;
}

function listComment(self: Ref<List>, comment: Comment): true | null {
  if (require(comment.start === self.value.at) === null) return null;
  if (require(isCommentSettled(comment, self.value.src, self.value.indentation, self.value.flavor)) === null) return null;
  self.value = self.value.withAt(comment.end);
  self.value = self.value.withNextComment(self.value.nextComment + 1);
  return true;
}

function listUpToStatement(self: Ref<List>, start: u32, comments: Lasting<Comment[]>): true | null {
  while (self.value.at !== start) {
    const at = self.value.nextComment;
    if (at >= comments.length) return null;
    const comment = comments[at];
    if (listComment(self, comment) === null) return null;
    if (listNextLine(self, true) === null) return null;
    // It may be a type cast, or name the language of a template.
    if (
      require(comment.isLine || !(start < self.value.src.length && (self.value.src[start] === 40 || self.value.src[start] === 96))) === null
    )
      return null;
  }
  return true;
}

function listAfterStatement(self: Ref<List>, end: u32, isLast: boolean, comments: Lasting<Comment[]>): true | null {
  self.value = self.value.withAt(end);
  for (;;) {
    const at = self.value.nextComment;
    if (!(at < comments.length && comments[at].start < end)) break;
    self.value = self.value.withNextComment(self.value.nextComment + 1);
  }
  if (end === self.value.end) {
    if (end > self.value.src.length) return null;
    const x = cut(self.value.src, end);
    return require((x.length >= 1 && x[0] === 10) || (x.length >= 3 && x[0] === ch(" ") && x[1] === ch("/") && x[2] === ch("/")));
  }
  if (end < self.value.src.length && self.value.src[end] === ch(" ")) {
    self.value = self.value.withAt((self.value.at + 1) >>> 0);
    const at = self.value.nextComment;
    if (!(at < comments.length && comments[at].isLine)) return null;
    if (listComment(self, comments[at]) === null) return null;
  }
  if (!isLast) return listNextLine(self, true);
  while (self.value.at !== self.value.end) {
    if (listNextLine(self, true) === null) return null;
    const at = self.value.nextComment;
    if (at >= comments.length) return null;
    if (listComment(self, comments[at]) === null) return null;
  }
  return true;
}

function listOnlyComments(self: Ref<List>, comments: Lasting<Comment[]>): true | null {
  for (;;) {
    const at = self.value.nextComment;
    if (at >= comments.length) return null;
    if (listComment(self, comments[at]) === null) return null;
    if (self.value.at === self.value.end) return true;
    if (listNextLine(self, false) === null) return null;
  }
}

class Checker implements Value {
  constructor(
    readonly emitter: Inline<Pinned<Emitter>>,
    /** Without those that end before the current statement. */
    public longLines: Lasting<[u32, u32][]>,
    /** The comments before this index start before the current list. */
    public nextComment: usize,
    readonly printerOptions: PrinterOptions,
    readonly printer: Pinned<PrinterBuffers>,
    readonly printed: Pinned<Buf>,
    readonly elisions: Pinned<Vec<Elision>>,
    /** The number of statements that don't match, and that do. */
    public counts: [u32, u32],
  ) {}

  /** The file doesn't seem to be formatted. */
  hasFailedTooOften(this: Pinned<Checker>): boolean {
    "use inline";
    return this.counts[0] > 4 + Math.trunc(this.counts[1] / 2);
  }

  /** `next` is the start of the next statement. */
  item(this: Pinned<Checker>, list: Ref<List>, id: u32, next: u32 | null): void {
    const node = this.emitter.tree.node(id);
    const comments = this.emitter.comments;
    const firstElision = this.elisions.length;
    const gap = list.value.at;
    const startsWell = list.value.isAtLineStart && listUpToStatement(list, node.start, comments) !== null;
    let measured: Measured | null;
    if (startsWell) {
      measured = this.statement(id, list.value.indentation);
    } else {
      this.counts = [(this.counts[0] + 1) >>> 0, this.counts[1]];
      const leading = commentsBetween(this.emitter, gap, node.start);
      if (leading.every(x => isInert(x, list.value.src, list.value.flavor))) this.listsIn(id);
      measured = null;
    }
    // A comment after an empty statement trails this one.
    list.value = list.value.withNextComment(Math.max(list.value.nextComment, this.nextComment));
    const endsWell =
      listAfterStatement(list, node.end, next === null, comments) !== null &&
      (next === null || !(next < list.value.src.length && list.value.src[next] === ch(";")));
    list.value = list.value.withIsAtLineStart(endsWell);
    if (!endsWell) list.value = list.value.withAt(node.end);
    if (!(measured !== null && endsWell)) {
      list.value = list.value.withIsFormatted(false);
      list.value = list.value.withIsEliding(false);
      return;
    }
    if (measured !== Measured.AsBefore) list.value = list.value.withMeasured(measured);
    this.elisions.truncate(firstElision);
    if (node.kind === K.Directive) return;
    const wasMeasured = list.value.isEliding && list.value.isMeasuredInElision;
    let holds: boolean;
    switch (measured) {
      case Measured.Yes:
        holds = true;
        break;
      case Measured.AsBefore:
        holds = wasMeasured;
        break;
      default:
        holds = false;
        break;
    }
    list.value = list.value.withIsMeasuredInElision(holds);
    const canEndHere = list.value.isMeasuredInElision || list.value.indentation.length === 0;
    let hasModuleSyntax2 = list.value.indentation.length === 0;
    if (hasModuleSyntax2) {
      const kind = node.kind as K;
      switch (kind === K.Decorated ? this.emitter.tree.kind(node.b) : kind) {
        case K.Import:
        case K.Export:
        case K.ExportAll:
        case K.ExportDefault:
        case K.ExportNamed:
          hasModuleSyntax2 = true;
          break;
        default:
          hasModuleSyntax2 = false;
      }
    }
    const last = this.elisions.length - 1;
    if (this.elisions.length > 0 && list.value.isEliding) {
      if (canEndHere) {
        let next: Comment | null;
        if (list.value.nextComment >= 1) {
          const at = list.value.nextComment - 1;
          next = at < comments.length ? comments[at] : null;
        } else {
          next = null;
        }
        this.elisions.room[last] = this.elisions.room[last].withHasComments(
          either(this.elisions.room[last].hasComments, next !== null && next.start > this.elisions.room[last].start),
        );
        this.elisions.room[last] = this.elisions.room[last].withHasModuleSyntax(
          either(this.elisions.room[last].hasModuleSyntax, hasModuleSyntax2),
        );
        this.elisions.room[last] = this.elisions.room[last].withEnd(node.end);
        return;
      }
      return;
    }
    if (canEndHere) {
      list.value = list.value.withIsEliding(true);
      this.elisions.push(new Elision(/* start */ gap, node.end, gap < node.start || node.has(COMMENT), hasModuleSyntax2));
    }
  }

  /** `null` if it isn't known to be formatted. */
  statement(this: Pinned<Checker>, id: u32, indentation: Bytes): Measured | null {
    const node = this.emitter.tree.node(id);
    if (node.kind === K.Import && node.parent !== NONE) {
      if (require(this.emitter.f.options().sortImports === null) === null) return null;
    }
    while (this.longLines.length >= 1) {
      const end = this.longLines[0][1];
      const rest = subarray(this.longLines, 1);
      if (end > node.start) break;
      this.longLines = rest;
    }
    const longLines = this.longLines;
    if ((longLines.length === 0 || longLines[0][0] >= node.end) && !node.has(MULTILINE | COMMENT | UNSURE)) {
      const hasGroup = compareStatement(this.emitter, id);
      if (hasGroup !== null) {
        this.counts = [this.counts[0], (this.counts[1] + 1) >>> 0];
        return hasGroup ? Measured.Yes : Measured.AsBefore;
      }
    }
    const firstHole = this.emitter.holes.length;
    this.emitter.longLines = longLines;
    const withoutHoles = this.withoutHoles(id, indentation);
    if (withoutHoles === null) {
      this.counts = [(this.counts[0] + 1) >>> 0, this.counts[1]];
      this.emitter.holes.truncate(firstHole);
      const inner = commentsBetween(this.emitter, node.start, node.end);
      if (inner.every(x => isInert(x, this.emitter.src, this.printerOptions.flavor))) this.listsIn(id);
      return null;
    }
    const [outcome, hasGroup] = withoutHoles;
    this.counts = [this.counts[0], (this.counts[1] + 1) >>> 0];
    const to = this.emitter.holes.length;
    let isFormatted: boolean = true;
    let isMeasuredInHoles: boolean = true;
    const [from, end]: [usize, usize] = [firstHole, to];
    for (let index = from; index < end; index++) {
      if (index >= this.emitter.holes.length) return null;
      const hole = this.hole(this.emitter.holes.room[index]);
      if (hole === null) {
        isFormatted = false;
      } else if (!(hole !== null && hole === Measured.Yes)) {
        if (!(hole !== null && hole === Measured.AsBefore && !outcome.hasPlaceholderAfterFlatLineBreak)) isMeasuredInHoles = false;
      }
    }
    if (!isMeasuredInHoles) {
      if (!(firstHole <= to && to <= this.emitter.holes.length)) return null;
      const holes = subarray(this.emitter.holes.room, firstHole, to);
      let found: boolean = false;
      for (const longLine of longLines) {
        if (longLine[0] >= node.end) break;
        const end = longLine[1];
        if (holes.length > 0 && holes[0].end < end && !holes.some(x => x.start < end && end <= x.end)) {
          found = true;
          break;
        }
      }
      isFormatted &&= !found;
    }
    this.emitter.holes.truncate(firstHole);
    const isMeasured = hasGroup && isMeasuredInHoles && outcome.measuredGroupFits;
    return isFormatted ? (isMeasured ? Measured.Yes : Measured.Maybe) : null;
  }

  /** Also returns whether the statement has a group. */
  withoutHoles(this: Pinned<Checker>, id: u32, indentation: Bytes): [Outcome, boolean] | null {
    if (require(!this.emitter.tree.node(id).has(UNSURE)) === null) return null;
    const firstHole = this.emitter.holes.length;
    const hasGroup = followStatement(this.emitter, id, indentation);
    if (hasGroup !== null) {
      this.emitter.hasGivenUp = false;
      const outcome = new Outcome(
        /* measuredGroupFits */ true,
        /* placeholders */ 0,
        /* hasPlaceholderAfterFlatLineBreak */ false,
        /* hasPlaceholderInTry */ false,
      );
      return [outcome, hasGroup];
    }
    if (require(!this.emitter.hasGivenUp) === null) return null;
    if (this.printAndCompare(id, indentation, firstHole) === null) {
      if (require(this.emitter.hasStandIns && !this.emitter.hasGivenUp) === null) return null;
      this.emitter.exact = 1;
      const result = this.printAndCompare(id, indentation, firstHole);
      this.emitter.exact = 0;
      if (result === null) return null;
    }
    if (require(!this.printer.outcome.hasPlaceholderInTry) === null) return null;
    return [this.printer.outcome, this.emitter.hasGroup];
  }

  printAndCompare(this: Pinned<Checker>, id: u32, indentation: Bytes, firstHole: usize): true | null {
    const e = this.emitter;
    e.holes.truncate(firstHole);
    writeStatement(e, id, indentation);
    if (require(!e.hasGivenUp) === null) return null;
    this.printed.length = 0;
    const root = e.f.root();
    const options = this.printerOptions;
    const result = print(root, e.f.storage, e.src, options, this.printer, this.printed) instanceof ThrownPrintError ? null : true;
    if (result === null) return null;
    if (e.holes.length > firstHole + 1) {
      if (firstHole > e.holes.length) return null;
      const holes = subarray(e.holes.room, firstHole, e.holes.length);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, holes.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      if (!allFrom(from, end, i => holes[i - 1].start < holes[i].start)) {
        sortSliceByKey(holes, it => it.start, u32Cmp);
        const rest = pinned(e.holes.splitOff(firstHole));
        rest.dedup((x, y) => x.start === y.start);
        e.holes.add(rest.all());
        rest.length = 0;
      }
    }
    const node = e.tree.node(id);
    let at: usize = node.start - indentation.length;
    let printed = this.printed.bytes();
    if (firstHole > e.holes.length) return null;
    for (let i = firstHole; i < e.holes.length; i++) {
      const hole = e.holes.room[i];
      if (!(at <= hole.start && hole.start <= e.src.length)) return null;
      const before = cut(e.src, at, hole.start);
      const rest = stripPrefixBytes(printed, before);
      if (rest === null) return null;
      const prefix = stripPrefix(rest, PLACEHOLDER);
      if (prefix === null) return null;
      printed = prefix;
      at = hole.end;
    }
    if (!(at <= node.end && node.end <= e.src.length)) return null;
    return require(isSame(printed, cut(e.src, at, node.end)));
  }

  hole(this: Pinned<Checker>, hole: Hole): Measured | null {
    const { src, tree } = this.emitter;
    const comments = this.emitter.comments;
    const statements = tree.list(hole.owner);
    const options = this.printerOptions;
    for (;;) {
      const at = this.nextComment;
      if (!(at < comments.length && comments[at].start < hole.start)) break;
      this.nextComment++;
    }
    const list = List.new(src, hole.start, hole.end, this.nextComment, options);
    if (list === null) {
      for (const statement of statements) this.listsIn(statement);
      return null;
    }
    let list2 = list;
    if (statements.length === 0) {
      const ref = new Ref<List>(list2);
      const result = listOnlyComments(ref, comments);
      list2 = ref.value;
      return result !== null ? Measured.AsBefore : null;
    }
    const last = statements[statements.length - 1];
    for (let i = 0; i < statements.length; i++) {
      const id = statements[i];
      if (this.hasFailedTooOften()) return null;
      const at = i + 1;
      const ref = new Ref<List>(list2);
      this.item(ref, id, at < statements.length ? tree.node(statements[at]).start : null);
      list2 = ref.value;
    }
    if (require(tree.kind(last) !== K.Directive || !tree.node(hole.owner).has(COMMENT)) === null) return null;
    return list2.isFormatted ? list2.measured : null;
  }

  /** Checks the lists of statements in `id`, which isn't known to be formatted itself. */
  listsIn(this: Pinned<Checker>, id: u32): void {
    const tree = this.emitter.tree;
    const start = tree.node(id).start;
    const owners = pinned(new Vec<u32>(64));
    let skipsFrom: u32 = 0xffffffff;
    // A node is added after the nodes in it.
    const end = id + 1;
    for (let inner = end - 1; inner >= 1; inner--) {
      const node = tree.node(inner);
      if (node.start < start) break;
      if (node.start >= skipsFrom) continue;
      switch (node.kind) {
        case K.Block:
        case K.Body:
        case K.Case:
          skipsFrom = node.start;
          if (node.len > 0) owners.push(inner);
          break;
        case K.Template:
        case K.Params:
        case K.Extends:
        case K.ModuleBlock:
        case K.Decorators:
          skipsFrom = node.start;
          break;
      }
    }
    const all = owners.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const owner = all[i];
      this.hole(holeOf(this.emitter, owner));
    }
  }
}
