"use on demand";
"use among threads";
import { Buf, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiBlank, isText, startsWithText } from "../../../rust/bytes.ts";
import { failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { contains, immutableLastIndexOfChar, indexOf, indexOfCharPos, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { crlfAsLf, trimJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { OfU32 } from "../../common/manuals.ts";
import {
  DOC_EMPTY,
  type Doc,
  DocKind,
  Printer as CssDocPrinter,
  docFromBytes,
  docIsEmptyText,
  hardline,
  print,
  replaceEndOfLineWithLiteralLines,
  textToDoc,
} from "./doc.ts";
import { Memo } from "./memo.ts";
import { Context, Parsed } from "./parse.ts";
import { Placeholder, parse as cssPostcssParse } from "./postcss.ts";
import { Printer as PrinterPrinter } from "./printer.ts";
import { Sink } from "./sink.ts";
import { hasIndentedDelimiter, parse as formatFrontMatterParse, trimEndToLastLine } from "../front-matter.ts";
import { FormatErrorKind, ThrownFormatError, formatErrorBeforeNormalizingEndOfLine } from "../index.ts";
import { EmbeddedLanguageFormatting, type FormatOptions, HtmlRoot, QuoteStyle, TrailingCommas, flavorIsOxfmt } from "../options.ts";
import { BeforeParsingKind, beforeParsingCss } from "../pragma.ts";
import { Offsets } from "../range.ts";
import { Stack } from "../stack.ts";
import { SyntaxError, ThrownSyntaxErrorSyntaxError } from "../syntax-error.ts";
import { BOM, leadingWhiteSpaceLen } from "../text.ts";
import { document as formatYamlDocument } from "../yaml/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

export const enum Parser {
  Css,
  Less,
  Scss,
}

/** Prettier's `parser` option. */
export function parserFromName(name: Bytes): Parser | null {
  "use inline";
  if (isText(name, "css")) return Parser.Css;
  if (isText(name, "less")) return Parser.Less;
  if (isText(name, "scss")) return Parser.Scss;
  return null;
}

/** Returns the parser Prettier infers from a file name, or `null` if it isn't a style sheet. */
export function parserForPath(path: Bytes): Parser | null {
  let found: [Bytes, Parser] | null = null;
  for (const item of EXTENSIONS) {
    const extension = item[0];
    if (path.length >= extension.length && eqIgnoreAsciiCase(cut(path, path.length - extension.length), extension)) {
      found = item;
      break;
    }
  }
  const parser = found !== null ? found[1] : null;
  return parser;
}

const EXTENSIONS: Lasting<[Bytes, Parser][]> = [
  [letters(".scss"), Parser.Scss],
  [letters(".css"), Parser.Css],
  [letters(".wxss"), Parser.Css],
  [letters(".pcss"), Parser.Css],
  [letters(".postcss"), Parser.Css],
  [letters(".less"), Parser.Less],
];

/** Allocations for formatting a style sheet, reused for the next one. */
export class Scratch implements Value {
  constructor(readonly memo: Inline<Pinned<Memo>>) {}

  moved(): Scratch {
    return new Scratch(this.memo.moved());
  }

  become(this: Pinned<Scratch>, other: Scratch): void {
    this.memo.become(other.memo);
  }

  static default(): Scratch {
    return new Scratch(Memo.default());
  }
}

/**
 * Prettier's `replaceQuotesInInlineComments`. Returns the inline comments whose quotes and asterisks must be replaced
 * with spaces so that `postcss-less` doesn't trip over them.
 */
function inlineCommentsWithQuotes(text: Bytes): Vec<[usize, usize]> {
  let state: State = { kind: StateKind.Initial };
  let stateToReturnFromQuotes: State = { kind: StateKind.Initial };
  let inlineCommentStart: usize = 0;
  let inlineCommentContainsQuotes: boolean = false;
  const comments = pinned(new Vec<[usize, usize]>());
  let i: usize = 0;
  for (;;) {
    const at = i;
    if (at >= text.length) break;
    const c = text[at];
    const state2: State = state;
    switch (state2.kind) {
      case StateKind.Initial:
        {
          switch (c) {
            case ch("'"):
            case ch('"'):
              state = { kind: StateKind.Quotes, value: c } as State;
              break;
            case ch("u"):
            case ch("U"): {
              const to = i + 4;
              if (i <= to && to <= text.length && eqIgnoreAsciiCase(cut(text, i, to), letters("url("))) {
                state = { kind: StateKind.Url } as State;
                i += 3;
                break;
              }
              break;
            }
            case ch("/"): {
              const at = i + 1;
              if (at < text.length && text[at] === ch("*")) {
                state = { kind: StateKind.CommentBlock } as State;
                i++;
                break;
              }
              const at2 = i + 1;
              if (at2 < text.length && text[at2] === ch("/")) {
                state = { kind: StateKind.CommentInline } as State;
                inlineCommentStart = i;
                i++;
                break;
              }
              break;
            }
          }
        }
        break;
      case StateKind.Quotes: {
        const quote = state2.value;
        if (c === quote && text[i - 1] !== ch("\\")) {
          const old = stateToReturnFromQuotes;
          stateToReturnFromQuotes = { kind: StateKind.Initial } as State;
          state = old;
        }
        if (c === 10 || c === 13) return new Vec<[usize, usize]>();
        break;
      }
      case StateKind.Url:
        switch (c) {
          case ch(")"):
            state = { kind: StateKind.Initial } as State;
            break;
          case 10:
          case 13:
            return new Vec<[usize, usize]>();
          case ch("'"):
          case ch('"'):
            state = { kind: StateKind.Quotes, value: c } as State;
            stateToReturnFromQuotes = { kind: StateKind.Url } as State;
            break;
        }
        break;
      case StateKind.CommentBlock:
        if (c === ch("/") && text[i - 1] === ch("*")) state = { kind: StateKind.Initial } as State;
        break;
      case StateKind.CommentInline:
        switch (c) {
          case ch('"'):
          case ch("'"):
          case ch("*"):
            inlineCommentContainsQuotes = true;
            break;
          case 10:
          case 13:
            if (inlineCommentContainsQuotes) comments.push([inlineCommentStart, i]);
            state = { kind: StateKind.Initial } as State;
            inlineCommentContainsQuotes = false;
            break;
        }
        break;
    }
    i++;
  }
  return comments.moved();
}

const enum StateKind {
  Initial,
  Quotes,
  Url,
  CommentBlock,
  CommentInline,
}
type State =
  | { readonly kind: StateKind.Initial }
  | { readonly kind: StateKind.Quotes; readonly value: u8 }
  | { readonly kind: StateKind.Url }
  | { readonly kind: StateKind.CommentBlock }
  | { readonly kind: StateKind.CommentInline };

/**
 * oxfmt treats Less's `each(@list, { .. })` as a statement and adds the `;` after it if it's missing. `postcss-less`
 * would read on to the next `;`, wherever that is. So the `;` is inserted before parsing.
 */
function withSemicolonsAfterEach(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!contains(text, letters("each("))) return { kind: CowKind.Borrowed, value: text };
  // The number of open `(`, and what that number was when the current `each(` statement started. The contents of its
  // parentheses are printed verbatim.
  let depth: usize = 0;
  let statement: usize | null = null;
  const missing = pinned(new Vec<usize>());
  // The last character that's neither whitespace nor in a comment.
  let last: u8 = ch(";");
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= text.length) break;
    const byte = text[at2];
    const rest = cut(text, at);
    let len: usize;
    switch (byte) {
      case ch('"'):
      case ch("'"): {
        let end: usize = 1;
        for (;;) {
          if (!(end < rest.length && rest[end] !== byte)) break;
          end += 1 + bitOf(rest[end] === ch("\\"));
        }
        len = end + 1;
        break;
      }
      case ch("/"):
        if (startsWithText(rest, "/*")) {
          const index = indexOf(cut(rest, 2), letters("*/"));
          at += index !== null ? index + 4 : rest.length;
          continue;
        }
        if (startsWithText(rest, "//") && last !== ch(":")) {
          const more = indexOfCharUsize(rest, 10) ?? rest.length;
          at += more;
          continue;
        }
        len = 1;
        break;
      case ch("e"):
        if (statement === null && (last === 59 || last === 123 || last === 125) && startsWithText(rest, "each(")) {
          statement = depth;
          depth++;
          len = 5;
          break;
        }
        len = 1;
        break;
      case ch("("):
        depth++;
        len = 1;
        break;
      case ch(")"):
        depth = Math.max(depth - 1, 0);
        if (statement === depth) {
          statement = null;
          const whitespaceLen = leadingWhiteSpaceLen(cut(rest, 1));
          const at2 = 1 + whitespaceLen;
          if (!(at2 < rest.length && rest[at2] === ch(";"))) missing.push(at + 1);
          at += 1;
          last = ch(";");
          continue;
        }
        len = 1;
        break;
      default:
        len = 1;
    }
    at += len;
    if (!isAsciiBlank(byte)) {
      const at2 = at - 1;
      last = at2 < text.length ? text[at2] : byte;
    }
  }
  if (missing.length === 0) return { kind: CowKind.Borrowed, value: text };
  const result = pinned(new Buf(text.length + missing.length));
  let from: usize = 0;
  for (const at of missing.all()) {
    result.add(cut(text, from, at));
    result.push(ch(";"));
    from = at;
  }
  result.add(cut(text, from));
  return { kind: CowKind.Owned, value: result };
}

/** Parses `text`, whose line breaks must be `\n`, and writes it to `sink`. */
export function parseAndPrint(text: Bytes, parser: Parser, options: Pinned<FormatOptions>, sink: Pinned<Sink>, memo: Pinned<Memo>): Sink {
  const x = parser === Parser.Less && flavorIsOxfmt(options.flavor);
  const withSemicolons: Cow<Bytes, Pinned<Buf>> = x ? withSemicolonsAfterEach(text) : { kind: CowKind.Borrowed, value: text };
  const text2 = cowDeref_U8s(withSemicolons);
  // The front matter is replaced with spaces before parsing, so all offsets stay valid.
  const parse2 = formatFrontMatterParse(text2);
  const frontMatter = parse2 !== null ? cut(text2, 0, parse2.end) : null;
  let cow: Cow<Bytes, Pinned<Buf>>;
  if (frontMatter === null) {
    cow = { kind: CowKind.Borrowed, value: text2 };
  } else {
    const blanked = pinned(Buf.of(text2));
    const to = frontMatter.length;
    for (let i = 0; i < to; i++) if (blanked.room[i] !== 10) blanked.room[i] = ch(" ");
    cow = { kind: CowKind.Owned, value: blanked };
  }
  let blanked: Cow<Bytes, Pinned<Buf>> = cow;
  if (parser === Parser.Less) {
    const all = inlineCommentsWithQuotes(cowDeref_U8s(blanked)).all();
    for (const [start, end] of all) {
      if (blanked.kind === CowKind.Borrowed) {
        blanked = { kind: CowKind.Owned, value: pinned(Buf.of(blanked.value)) } as Cow<Bytes, Pinned<Buf>>;
      }
      if (blanked.kind === CowKind.Borrowed) unreachable();
      const it = blanked.value;
      for (let i = start; i < end; i++) {
        const item = it.room[i];
        if (item === 34 || item === 39 || item === 42) it.room[i] = ch(" ");
      }
    }
  }
  const placeholder = flavorIsOxfmt(options.flavor) ? Placeholder.Statement : Placeholder.AtRule;
  const tree = cssPostcssParse(cowDeref_U8s(blanked), parser, placeholder);
  let e: ThrownSyntaxErrorSyntaxError;
  if (tree instanceof ThrownSyntaxErrorSyntaxError) {
    e = tree;
    throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxErrorAt, value: e.error });
  }
  if (frontMatter !== null) {
    const hasNodes = tree.nodes.room[0].firstChild !== 0;
    // Prettier's `printEmbedFrontMatter`.
    const firstLineEnd = indexOfCharPos(frontMatter, 10, 0) ?? frontMatter.length;
    const lastIndex = immutableLastIndexOfChar(frontMatter, 10);
    const lastLineStart = lastIndex !== null ? lastIndex + 1 : 0;
    const language = trimJsWhitespace(cut(frontMatter, 3, firstLineEnd));
    const isToml = isText(language, "toml") || (language.length === 0 && startsWithText(frontMatter, "+++"));
    const isYaml = isText(language, "yaml") || (language.length === 0 && !isToml);
    const text = trimEndToLastLine(
      trimJsWhitespaceStart(
        firstLineEnd <= lastLineStart && lastLineStart <= frontMatter.length ? cut(frontMatter, firstLineEnd, lastLineStart) : NOTHING,
      ),
    );
    // There's no TOML formatter, and front matter that doesn't parse as YAML is kept verbatim.
    const embeddedLanguageFormatting = options.embeddedLanguageFormatting;
    const formatted: Doc | null =
      embeddedLanguageFormatting === EmbeddedLanguageFormatting.Off || hasIndentedDelimiter(frontMatter)
        ? null
        : text.length === 0 && (isYaml || isToml)
          ? DOC_EMPTY()
          : isYaml
            ? orNull(() => textToDoc(formatYamlDocument(text, options)), ThrownFormatError)
            : null;
    let frontMatter2: Doc;
    if (formatted !== null) {
      frontMatter2 = {
        kind: DocKind.MarkAsRoot,
        value: boxed<Doc>({
          kind: DocKind.Array,
          value: pinned(
            vecOf<Doc>([
              docFromBytes(cut(frontMatter, 0, 3)),
              docFromBytes(language),
              hardline(),
              docIsEmptyText(formatted) ? DOC_EMPTY() : { kind: DocKind.Array, value: pinned(vecOf([formatted, hardline()])) },
              docFromBytes(cut(frontMatter, lastLineStart)),
            ]),
          ),
        }),
      };
    } else {
      frontMatter2 = docFromBytes(frontMatter);
    }
    sink.document({ kind: DocKind.Array, value: pinned(vecOf([frontMatter2, hardline(), hasNodes ? hardline() : DOC_EMPTY()])) });
  }
  const context = pinned(
    new Context(
      /* text */ cowDeref_U8s(blanked),
      text2,
      /* isOriginalText */ blanked.kind === CowKind.Borrowed,
      tree.extra.bytes(),
      /* syntax */ parser,
      flavorIsOxfmt(options.flavor),
      /* rejection */ SyntaxError.default(),
      Stack.forTree(),
      /* convertibleSets */ HashMap.default2(OfU32),
    ),
  );
  const { quoteStyle: x2, trailingCommas: x3 } = options;
  const printer = pinned(
    new PrinterPrinter(
      context.moved(),
      x2 === QuoteStyle.Single,
      x3 !== TrailingCommas.None,
      flavorIsOxfmt(options.flavor),
      /* isHtmlStyleAttribute */ options.inHtml.isStyleAttribute,
      options.tailwind,
      /* valueStack */ new Vec<u32>(),
      /* commentAfterComma */ 0,
      /* indexInCommaGroup */ 0,
      /* commentsAboveItem */ [0, 0],
      /* scratch */ new Buf(),
      /* failure */ null,
      sink.moved(),
      memo,
      /* isMemoizable */ false,
    ),
  );
  printer.printRoot(tree, pinned(Parsed.default()));
  if (printer.context.stack.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  const error = printer.failure;
  if (error !== null) throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxErrorAt, value: error });
  printer.sink.result();
  return printer.sink.moved();
}

/**
 * Prettier's `textToDoc`: returns the document for a style sheet embedded in another language. `text`'s line breaks
 * must be `\n`.
 */
export function document(text: Bytes, parser: Parser, options: Pinned<FormatOptions>): Doc {
  const memo = pinned(Memo.default());
  const sink = pinned(parseAndPrint(text, parser, options, Sink.toDocument(), memo));
  return textToDoc(sink.intoDocument());
}

/** Appends the formatted `text` to `out`. */
export function format(text: Bytes, parser: Parser, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): void {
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
  const x = Offsets.new(text, first, options);
  const { start, end } = x;
  if (start >= end && text2.length !== 0) {
    out.add(text);
    return;
  }
  // Prettier can't format a part of a style sheet on its own, so with a range the text is only parsed and then
  // printed back unchanged.
  const isRange = start > first || end < text.length;
  const text3 = crlfAsLf(text2);
  const bytes = cowDeref_U8s(text3);
  const frontMatter = formatFrontMatterParse(cowDeref_U8s(text3));
  const beforeParsing = beforeParsingCss(bytes, frontMatter !== null ? frontMatter.end : 0, !isRange, options);
  if (beforeParsing.kind === BeforeParsingKind.LeaveUnchanged) {
    out.add(text);
    return;
  }
  const beforeParsingText = beforeParsing.value;
  const text4 = cowDeref_U8s(beforeParsingText);
  if (trimJsWhitespace(text4).length === 0) {
    if (hasBom) out.add(BOM);
    return;
  }
  const outStart = out.length;
  if (hasBom) out.add(BOM);
  if (isRange) {
    let result: Pinned<Sink>;
    try {
      try {
        result = parseAndPrint(text4, parser, options, Sink.toDocument(), scratch.memo);
      } catch (e) {
        if (!(e instanceof ThrownFormatError)) throw e;
        out.truncate(outStart);
        throw new ThrownFormatError(e.error);
      }
    } catch (e) {
      if (!(e instanceof ThrownFormatError)) throw e;
      throw new ThrownFormatError(formatErrorBeforeNormalizingEndOfLine(e.error, text2));
    }
    print(replaceEndOfLineWithLiteralLines({ kind: CowKind.Borrowed, value: text4 }), options, text, out);
    return;
  }
  const isInHtml = options.inHtml.root !== HtmlRoot.None;
  const sink = pinned(Sink.toOutput(CssDocPrinter.new(options, text, out), isInHtml));
  const result = failureOf(() => pinned(parseAndPrint(text4, parser, options, sink, scratch.memo)), ThrownFormatError);
  try {
    try {
      if (result instanceof ThrownFormatError) throw result;
    } catch (e) {
      if (!(e instanceof ThrownFormatError)) throw e;
      out.truncate(outStart);
      throw new ThrownFormatError(e.error);
    }
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    throw new ThrownFormatError(formatErrorBeforeNormalizingEndOfLine(e.error, text2));
  }
}
