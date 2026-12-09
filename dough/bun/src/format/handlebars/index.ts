"use on demand";
"use among threads";
import { Buf, stripPrefixBytes, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, startsWith } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { type Aim, ToRef } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, lastingOf, letters } from "dough";
import { crlfAsLf } from "../../bun-core/string/immutable/whitespace.ts";
import { Elements, Printer as CssDocPrinter, print, replaceEndOfLineWithLiteralLines } from "../css/doc.ts";
import { parse as formatFrontMatterParse } from "../front-matter.ts";
import { HandlebarsAstKindKind, Tree } from "./ast.ts";
import { type Token, lex } from "./lexer.ts";
import { type Statement, parse as parserParse } from "./parser.ts";
import { Printer as PrinterPrinter } from "./printer.ts";
import { sortClasses } from "./tailwind.ts";
import { build } from "./tokenizer.ts";
import { Writer } from "./verify.ts";
import { FormatErrorKind, ThrownFormatError, formatErrorBeforeNormalizingEndOfLine } from "../index.ts";
import { type FormatOptions, HtmlWhitespaceSensitivity, QuoteStyle } from "../options.ts";
import { Offsets, normalizedLen } from "../range.ts";
import { Stack } from "../stack.ts";
import { Message, SyntaxError, rejectionNote, rejectionReason } from "../syntax-error.ts";
import { BOM } from "../text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

export const enum ErrorKind {
  Syntax,
  NestedTooDeeply,
}
export type HandlebarsError = { readonly kind: ErrorKind.Syntax; readonly value: true } | { readonly kind: ErrorKind.NestedTooDeeply };

/** True if Prettier treats the file at `path` as Handlebars. */
export function isHandlebarsPath(path: Bytes): boolean {
  "use inline";
  return (
    (path.length >= 4 && eqIgnoreAsciiCase(cut(path, path.length - 4), letters(".hbs"))) ||
    (path.length >= 11 && eqIgnoreAsciiCase(cut(path, path.length - 11), letters(".handlebars")))
  );
}

/** Allocations that are reused for the next file. */
export class Scratch implements Value {
  constructor(
    readonly tokens: Inline<Pinned<Vec<Token>>>,
    readonly statements: Inline<Pinned<Vec<Statement>>>,
    readonly tree: Inline<Pinned<Tree>>,
    readonly elements: Inline<Pinned<Elements>>,
  ) {}

  static default(): Scratch {
    "use inline";
    return new Scratch(/* tokens */ new Vec<Token>(), /* statements */ new Vec<Statement>(), Tree.default(), Elements.default());
  }
}

/**
 * Prettier's `parse`. `content` has no `\r`, and its front matter, which ends at `frontMatterEnd`, has been replaced
 * with spaces. Returns the template node.
 */
function parse(content: Bytes, frontMatterEnd: usize, scratch: Pinned<Scratch>, rejection: Aim<SyntaxError>): u32 | ThrownHandlebarsError {
  const { tokens, statements, tree } = scratch;
  tokens.length = 0;
  statements.length = 0;
  tree.clear();
  // Offsets are stored in 31 bits.
  if (content.length > 0x7fffffff) {
    rejectionNote(rejection, Message.TooLarge, 0);
    return new ThrownHandlebarsError({ kind: ErrorKind.Syntax, value: true });
  }
  const result = lex(content, tokens, rejection);
  if (result instanceof ThrownHandlebarsError) return result;
  const contentParse = parserParse(content, tokens.all(), tree, statements, rejection);
  if (contentParse instanceof ThrownHandlebarsError) return contentParse;
  const frontMatter = frontMatterEnd > 0 ? tree.add({ kind: HandlebarsAstKindKind.FrontMatter }, 0, frontMatterEnd) : null;
  const contentBuild = build(content, statements.all(), frontMatter, tree, rejection);
  if (contentBuild instanceof ThrownHandlebarsError) return contentBuild;
  return contentBuild;
}

/**
 * Returns `text`, which has no `\r`, with its front matter replaced with spaces so that all offsets stay valid, and
 * the end of the front matter.
 */
function withoutFrontMatter(text: Bytes): [Cow<Bytes, Pinned<Buf>>, usize] {
  const frontMatter = formatFrontMatterParse(text);
  const frontMatterEnd = frontMatter !== null ? frontMatter.end : 0;
  let content: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: text } as Cow<Bytes, Pinned<Buf>>;
  if (frontMatterEnd > 0) {
    if (content.kind === CowKind.Borrowed) {
      content = { kind: CowKind.Owned, value: pinned(Buf.of(content.value)) } as Cow<Bytes, Pinned<Buf>>;
    }
    if (content.kind === CowKind.Borrowed) unreachable();
    const it = content.value;
    for (let i = 0; i < frontMatterEnd; i++) if (it.room[i] !== 10) it.room[i] = ch(" ");
  }
  return [content, frontMatterEnd];
}

/**
 * `--debug-check`: true if `after`, the output of `format` for `before`, still means the same as `before`. See
 * `verify.rs`.
 */
export function hasSameMeaning(before: Bytes, after: Bytes, options: Pinned<FormatOptions>): boolean {
  const scratch = pinned(Scratch.default());
  const f = (text: Bytes): [Pinned<Buf>, boolean] | null => {
    const text2 = crlfAsLf(stripPrefixBytes(text, BOM) ?? text);
    const [content, frontMatterEnd] = withoutFrontMatter(cowDeref_U8s(text2));
    const parse2 = parse(cowDeref_U8s(content), frontMatterEnd, scratch, lastingOf(1, SyntaxError.default()));
    const template = parse2 instanceof ThrownHandlebarsError ? null : parse2;
    if (template === null) return null;
    if (scratch.tree.hasLostText) {
      const buf: Pinned<Buf> = content.kind === CowKind.Borrowed ? Buf.of(content.value) : content.value;
      return [buf, false];
    }
    const htmlWhitespaceSensitivity = options.htmlWhitespaceSensitivity;
    const tailwind = options.tailwind;
    const writer = pinned(
      new Writer(
        scratch.tree,
        /* source */ cowDeref_U8s(content),
        /* isWhiteSpaceSensitive */ htmlWhitespaceSensitivity !== HtmlWhitespaceSensitivity.Ignore,
        /* out */ new Buf(),
        /* run */ new Buf(),
        /* preDepth */ 0,
        tailwind,
        /* touches */ null,
        Stack.new(),
      ),
    );
    writer.template(template);
    return [writer.out.moved(), writer.stack.getRanOut()];
  };
  const before2 = f(before);
  const f2 = (text: Bytes): [Pinned<Buf>, boolean] | null => {
    const text2 = crlfAsLf(stripPrefixBytes(text, BOM) ?? text);
    const [content, frontMatterEnd] = withoutFrontMatter(cowDeref_U8s(text2));
    const parse2 = parse(cowDeref_U8s(content), frontMatterEnd, scratch, lastingOf(1, SyntaxError.default()));
    const template = parse2 instanceof ThrownHandlebarsError ? null : parse2;
    if (template === null) return null;
    if (scratch.tree.hasLostText) {
      const buf: Pinned<Buf> = content.kind === CowKind.Borrowed ? Buf.of(content.value) : content.value;
      return [buf, false];
    }
    const htmlWhitespaceSensitivity = options.htmlWhitespaceSensitivity;
    const tailwind = options.tailwind;
    const writer = pinned(
      new Writer(
        scratch.tree,
        /* source */ cowDeref_U8s(content),
        /* isWhiteSpaceSensitive */ htmlWhitespaceSensitivity !== HtmlWhitespaceSensitivity.Ignore,
        /* out */ new Buf(),
        /* run */ new Buf(),
        /* preDepth */ 0,
        tailwind,
        /* touches */ null,
        Stack.new(),
      ),
    );
    writer.template(template);
    return [writer.out.moved(), writer.stack.getRanOut()];
  };
  const after2 = f2(after);
  if (!(before2 !== null && after2 !== null)) return false;
  if (before2[1] || after2[1]) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  return isSame(before2[0].bytes(), after2[0].bytes());
}

/** Appends the formatted `text` to `out`: Prettier's `formatWithCursor`, without the cursor. */
export function format(text: Bytes, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): void {
  const first = startsWith(text, BOM) ? BOM.length : 0;
  const x = Offsets.new(text, first, options);
  const { start, end } = x;
  // The offsets after `\r\n` has become `\n`.
  const start2 = normalizedLen(first <= start && start <= text.length ? cut(text, first, start) : NOTHING);
  const end2 = normalizedLen(first <= end && end <= text.length ? cut(text, first, end) : NOTHING);
  const text2 = crlfAsLf(cut(text, first));
  const text3 = cowDeref_U8s(text2);
  if (start2 >= end2 && text3.length !== 0) {
    out.add(text);
    return;
  }
  const isRange = start2 > 0 || end2 < text3.length;
  // Prettier also counts a no-break space as whitespace here.
  if (!isRange && trimAscii(text3).length === 0) {
    out.add(cut(text, 0, first));
    return;
  }
  const [content, frontMatterEnd] = withoutFrontMatter(text3);
  const rejection: Gc<Ref<SyntaxError>> = new Ref<SyntaxError>(SyntaxError.default());
  const template = parse(cowDeref_U8s(content), frontMatterEnd, scratch, new ToRef<SyntaxError>(rejection));
  let e: ThrownHandlebarsError;
  if (template instanceof ThrownHandlebarsError) {
    e = template;
    const error = e.error;
    throw new ThrownFormatError(
      error.kind === ErrorKind.Syntax
        ? formatErrorBeforeNormalizingEndOfLine(
            { kind: FormatErrorKind.SyntaxErrorAt, value: rejectionReason(new ToRef<SyntaxError>(rejection)) },
            cut(text, first),
          )
        : { kind: FormatErrorKind.NestedTooDeeply },
    );
  }
  if (scratch.tree.hasLostText) {
    out.add(text);
    return;
  }
  out.add(cut(text, 0, first));
  // Prettier can't format a part of a template on its own, so with a range the text is printed back unchanged.
  if (isRange) {
    print(replaceEndOfLineWithLiteralLines({ kind: CowKind.Borrowed, value: text3 }), options, text, out);
    return;
  }
  const tailwind = options.tailwind;
  if (tailwind !== null) sortClasses(scratch.tree, cowDeref_U8s(content), tailwind);
  scratch.elements.clear();
  const { htmlWhitespaceSensitivity: x2, quoteStyle: x3 } = options;
  const printer = pinned(
    new PrinterPrinter(
      scratch.tree,
      /* source */ cowDeref_U8s(content),
      cut(text3, 0, frontMatterEnd),
      options,
      /* isWhiteSpaceSensitive */ x2 !== HtmlWhitespaceSensitivity.Ignore,
      x3 === QuoteStyle.Single,
      /* out */ scratch.elements,
      /* preDepth */ 0,
      Stack.forTree(),
    ),
  );
  printer.template(template);
  if (printer.stack.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  const printer2 = pinned(CssDocPrinter.new(options, text, out));
  printer2.print(scratch.elements, 0, 0);
  printer2.result();
}

export class ThrownHandlebarsError implements Value {
  constructor(readonly error: HandlebarsError) {}
}
