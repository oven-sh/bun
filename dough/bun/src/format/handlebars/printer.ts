"use on demand";
"use among threads";
import { Buf, stripPrefix, trimAscii, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWithText,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiLower,
  isSame,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { USIZE_MAX, orNull, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { floatIn } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, floatOf, latin1, letters } from "dough";
import {
  contains,
  containsChar,
  immutableCountChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  split,
} from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { DOC_EMPTY, type Doc, type Elements, Group, IndentCommandKind, Line, docIsEmptyText, textToDoc } from "../css/doc.ts";
import { Parser, document as formatCssDocument } from "../css/index.ts";
import { type FrontMatter, hasIndentedDelimiter, parse, trimEndToLastLine } from "../front-matter.ts";
import {
  AST_NOTHING,
  CHAINED,
  CLOSE_CLOSE,
  CLOSE_OPEN,
  type Call,
  type HandlebarsAstKind,
  HandlebarsAstKindKind,
  Head,
  INVERSE_CLOSE,
  INVERSE_OPEN,
  type Node,
  OPEN_CLOSE,
  OPEN_OPEN,
  Range,
  type Text,
  type Tree,
} from "./ast.ts";
import { idLen } from "./lexer.ts";
import { isVoidTag } from "./tokenizer.ts";
import { ThrownFormatError } from "../index.ts";
import { EmbeddedLanguageFormatting, type FormatOptions } from "../options.ts";
import type { Stack } from "../stack.ts";
import { document as formatYamlDocument } from "../yaml/index.ts";
import { toLowerCase } from "../../lint/utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { numberToString } from "../../sema/atom.ts";

const HTML_WHITE_SPACE: Bytes = bytesOf("\t\n\f\r ");

/** `string.toUpperCase() === string`, for the first UTF-16 code unit of a tag name. */
function startsWithUpperCase(tag: Bytes): boolean {
  "use inline";
  return !(tag.length > 0 && isAsciiLower(tag[0]));
}

/** Tells if the words have whitespace on each side. */
class SurroundingWhitespace implements Value {
  constructor(
    readonly before: boolean,
    readonly after: boolean,
  ) {}

  static default(): SurroundingWhitespace {
    return new SurroundingWhitespace(false, false);
  }
}

/** A text's neighbors in a `ConcatStatement`. */
class Neighbors implements Value {
  constructor(
    readonly followsMustache: boolean,
    readonly precedesMustache: boolean,
  ) {}

  static default(): Neighbors {
    return new Neighbors(false, false);
  }
}

/** A text's parent. */
const enum Parent {
  Template,
  Block,
  Element,
  Style,
}

/** The characters to escape when a text is printed. */
const enum EscapesKind {
  Nothing,
  /** `{{`. A mustache in a text must have been escaped in the source. */
  Mustaches,
  /** `{{` and the quote around the text. */
  MustachesAndQuote,
}
type Escapes =
  | { readonly kind: EscapesKind.Nothing }
  | { readonly kind: EscapesKind.Mustaches }
  | { readonly kind: EscapesKind.MustachesAndQuote; readonly value: u8 };

export class Printer implements Value {
  constructor(
    readonly tree: Pinned<Tree>,
    /** `options.originalText`, with the front matter replaced with spaces. */
    readonly source: Bytes,
    readonly frontMatter: Bytes,
    readonly options: Pinned<FormatOptions>,
    /** `options.htmlWhitespaceSensitivity !== "ignore"` */
    public isWhiteSpaceSensitive: boolean,
    readonly singleQuote: boolean,
    readonly out: Pinned<Elements>,
    /** The number of enclosing elements in which all whitespace is significant. */
    public preDepth: usize,
    readonly stack: Inline<Pinned<Stack>>,
  ) {}

  text(this: Pinned<Printer>, text: Text): Bytes {
    return this.tree.text(this.source, text);
  }

  list(this: Pinned<Printer>, range: Range): Lasting<u32[]> {
    return this.tree.list(range);
  }

  token(this: Pinned<Printer>, text: string): void {
    "use inline";
    this.out.token(text);
  }

  startGroup(this: Pinned<Printer>): void {
    this.out.startGroup(Group.default());
  }

  startIndent(this: Pinned<Printer>): void {
    this.out.startIndent({ kind: IndentCommandKind.Indent });
  }

  /** `generateHardlines` */
  hardLines(this: Pinned<Printer>, count: usize): void {
    "use inline";
    const end = Math.min(count, 2);
    for (let i = 0; i < end; i++) this.out.hardLine();
  }

  /**
   * Prints a `line`, or as many `hardline`s as `whiteSpace` has line breaks, at most two. With `isDedented`, each
   * is wrapped in a `dedent`.
   */
  breaks(this: Pinned<Printer>, whiteSpace: Bytes, isDedented: boolean): void {
    const newLines = immutableCountChar(whiteSpace, 10);
    const end = Math.min(Math.max(newLines, 1), 2);
    for (let i = 0; i < end; i++) {
      if (isDedented) this.out.startIndent({ kind: IndentCommandKind.Dedent });
      if (newLines === 0) this.out.line(Line.Space);
      else this.out.hardLine();
      if (isDedented) this.out.endIndent();
    }
  }

  /** Prints a text that can contain line breaks. In a Markdown code block, Prettier turns them into `literalline`s. */
  verbatim(this: Pinned<Printer>, text: Bytes): void {
    if (this.options.isInMarkdown) {
      this.withLiteralLines(text, { kind: EscapesKind.Nothing });
      return;
    }
    this.out.text(text);
  }

  /** `replaceEndOfLine(text)` */
  withLiteralLines(this: Pinned<Printer>, text: Bytes, escapes: Escapes): void {
    const iterator = split(text, letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) {
        this.out.line(Line.Literal);
        this.out.breakParent();
      }
      this.withEscapes(line, escapes);
    }
  }

  withEscapes(this: Pinned<Printer>, text: Bytes, escapes: Escapes): void {
    switch (escapes.kind) {
      case EscapesKind.Nothing:
        this.out.text(text);
        return;
      case EscapesKind.Mustaches:
        this.escaped(text);
        return;
      case EscapesKind.MustachesAndQuote: {
        const quote = escapes.value;
        // Prettier prints the quote unescaped.
        for (;;) {
          const at = indexOfCharUsize(text, quote);
          if (at === null) break;
          this.escaped(cut(text, 0, at));
          this.token(quote === ch('"') ? "&quot;" : "&apos;");
          text = cut(text, at + 1);
        }
        this.escaped(text);
        return;
      }
    }
    unreachable();
  }

  /** `text.replaceAll("{{", "\\{{")`: a mustache in a text must have been escaped in the source. */
  escaped(this: Pinned<Printer>, text: Bytes): void {
    for (;;) {
      const at = indexOf(text, letters("{{"));
      if (at === null) break;
      this.out.text(cut(text, 0, at));
      this.token("\\{{");
      text = cut(text, at + 2);
    }
    this.out.text(text);
  }

  /** `fill(getTextValueParts(text))`, where `text` is `words` plus the whitespace that `surrounding` describes. */
  fill(this: Pinned<Printer>, words: Bytes, surrounding: SurroundingWhitespace): void {
    this.out.startFill();
    if (surrounding.before) {
      const out = this.out;
      out.startItem();
      out.endItem();
      const out2 = this.out;
      out2.startItem();
      out2.line(Line.Space);
      out2.endItem();
    }
    let rest = words;
    for (;;) {
      const len = indexOfAny(rest, HTML_WHITE_SPACE) ?? rest.length;
      this.out.startItem();
      this.escaped(cut(rest, 0, len));
      this.out.endItem();
      rest = cut(rest, len);
      if (rest.length === 0) break;
      const out = this.out;
      out.startItem();
      out.line(Line.Space);
      out.endItem();
      rest = trimAsciiStart(rest);
    }
    if (surrounding.after) {
      const out = this.out;
      out.startItem();
      out.line(Line.Space);
      out.endItem();
      const out2 = this.out;
      out2.startItem();
      out2.endItem();
    }
    this.out.endFill();
  }

  /**
   * `isWhitespaceNode`. Prettier uses JavaScript's definition of whitespace, which includes a no-break space. HTML's
   * doesn't.
   */
  isWhiteSpaceNode(this: Pinned<Printer>, node: u32): boolean {
    const kind = this.tree.kind(node);
    if (kind.kind === HandlebarsAstKindKind.Text) {
      if (trimAsciiStart(this.text(kind.chars)).length === 0) return true;
    }
    return false;
  }

  areWhiteSpace(this: Pinned<Printer>, nodes: Lasting<u32[]>): boolean {
    return nodes.every(x => this.isWhiteSpaceNode(x));
  }

  /** `isVoidElement`. Prettier treats `<imG>` as `<img>`, even if it has children. */
  isVoidElement(this: Pinned<Printer>, tag: Bytes, children: Lasting<u32[]>, isSelfClosing: boolean): boolean {
    return (
      isSelfClosing ||
      (((isVoidTag(cowDeref_U8s(toLowerCase(tag))) && !startsWithUpperCase(tag)) ||
        (!startsWithText(tag, ":") && (startsWithUpperCase(tag) || containsChar(tag, ch("."))))) &&
        this.areWhiteSpace(children))
    );
  }

  /** `isPrettierIgnoreNode` */
  isPrettierIgnore(this: Pinned<Printer>, node: u32): boolean {
    const kind = this.tree.kind(node);
    if (kind.kind === HandlebarsAstKindKind.MustacheComment) {
      if (isText(trimJsWhitespace(this.text(kind.value)), "prettier-ignore")) return true;
    }
    return false;
  }

  /** Prints the node's source text. */
  ignored(this: Pinned<Printer>, node: Node): void {
    "use inline";
    this.verbatim(node.start <= node.end && node.end <= this.source.length ? cut(this.source, node.start, node.end) : NOTHING);
  }

  template(this: Pinned<Printer>, template: u32): void {
    const kind = this.tree.kind(template);
    if (kind.kind === HandlebarsAstKindKind.Template) {
      const body = kind.body;
      this.startGroup();
      this.children(this.list(body), Parent.Template, null);
      this.out.endGroup();
    }
  }

  /** `path.map(print, "body")` or `"children"`. `outer` is set if `nodes` is the `{{else}}` part of that block. */
  children(this: Pinned<Printer>, nodes: Lasting<u32[]>, parent: Parent, outer: [Call, u8] | null): void {
    if (!this.stack.hasRoom()) return;
    for (let index = 0; index < nodes.length; index++) {
      const id = nodes[index];
      const node = this.tree.node(id);
      const isVerbatim = node.isVerbatim || this.isPrettierIgnore(id) || (index >= 2 && this.isPrettierIgnore(nodes[index - 2]));
      const kind = node.kind;
      if (kind.kind === HandlebarsAstKindKind.Text) {
        let chars: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: this.text(kind.chars) } as Cow<Bytes, Pinned<Buf>>;
        // Add a backslash, or the last one would escape the `{{` that's printed next. Before a mustache the
        // tree already has the extra one (Prettier's `addBackslash`).
        // When whitespace is insignificant, the block goes on the next line anyway.
        if (endsWithText(cowDeref_U8s(chars), "\\")) {
          const at = index + 1;
          const kind = at < nodes.length ? this.tree.kind(nodes[at]) : null;
          if (
            (kind !== null && kind.kind === HandlebarsAstKindKind.MustacheComment) ||
            (kind !== null && kind.kind === HandlebarsAstKindKind.BlockStatement
              ? this.isWhiteSpaceSensitive || this.preDepth > 0 || isVerbatim
              : kind === null && parent === Parent.Block && this.isWhiteSpaceSensitive)
          ) {
            if (chars.kind === CowKind.Borrowed) {
              chars = { kind: CowKind.Owned, value: pinned(Buf.of(chars.value)) } as Cow<Bytes, Pinned<Buf>>;
            }
            if (chars.kind === CowKind.Borrowed) unreachable();
            chars.value.push(ch("\\"));
          }
        }
        if (isVerbatim && this.options.isInMarkdown) {
          // The backslash that escapes a mustache comes before the text node's span, so Prettier doesn't
          // print it.
          this.withLiteralLines(cowDeref_U8s(chars), { kind: EscapesKind.Mustaches });
        } else if (isVerbatim) {
          this.escaped(cowDeref_U8s(chars));
        } else {
          this.textNode(cowDeref_U8s(chars), nodes, index, parent);
        }
        continue;
      }
      if (isVerbatim) {
        this.ignored(node);
        continue;
      }
      const nodeKind = node.kind;
      switch (nodeKind.kind) {
        case HandlebarsAstKindKind.Element: {
          const followsElement = index > 0 && this.tree.kind(nodes[index - 1]).kind === HandlebarsAstKindKind.Element;
          this.element(node, followsElement);
          break;
        }
        case HandlebarsAstKindKind.BlockStatement: {
          const outer2 = outer !== null && nodes.length === 1 && this.isElseIf(id, outer) ? outer : null;
          this.blockStatement(node, outer2 !== null ? outer2[1] : null);
          break;
        }
        case HandlebarsAstKindKind.Mustache:
          this.mustacheNode(node, false);
          break;
        case HandlebarsAstKindKind.MustacheComment:
          this.mustacheComment(node, this.text(nodeKind.value));
          break;
        case HandlebarsAstKindKind.Comment: {
          const value = nodeKind.value;
          this.token("<!--");
          this.verbatim(this.text(value));
          this.token("-->");
          break;
        }
        case HandlebarsAstKindKind.Doctype:
          this.ignored(node);
          break;
        case HandlebarsAstKindKind.FrontMatter:
          this.printFrontMatter(this.frontMatter);
          break;
      }
    }
  }

  mustacheComment(this: Pinned<Printer>, node: Node, value: Bytes): void {
    const at: usize | null = node.start + 2;
    const stripsLeft = (at !== null ? (at < this.source.length ? this.source[at] : null) : null) === ch("~");
    const nodeAt: usize | null = node.end >= 3 ? node.end - 3 : null;
    const stripsRight = (nodeAt !== null ? (nodeAt < this.source.length ? this.source[nodeAt] : null) : null) === ch("~");
    // Prettier only checks the first condition. Without dashes, the second would parse as a comment that ends at
    // `--}}`, and the third as one that strips the following whitespace.
    const needsDashes = contains(value, letters("}}")) || startsWithText(value, "--") || (endsWithText(value, "~") && !stripsRight);
    const dashes = needsDashes ? "--" : "";
    this.token(stripsLeft ? "{{~!" : "{{!");
    this.token(dashes);
    this.verbatim(value);
    this.token(dashes);
    this.token(stripsRight ? "~}}" : "}}");
  }

  /** Prettier's `printEmbedFrontMatter`, or `printFrontMatter` where that doesn't apply. */
  printFrontMatter(this: Pinned<Printer>, raw: Bytes): void {
    const frontMatter = parse(raw);
    let formatted: [Bytes, Doc] | null;
    if (frontMatter !== null) {
      const f = (frontMatter: FrontMatter): [Bytes, Doc] | null => {
        if (hasIndentedDelimiter(raw) || this.options.embeddedLanguageFormatting === EmbeddedLanguageFormatting.Off) return null;
        const language = cut(raw, frontMatter.explicitLanguage[0], frontMatter.explicitLanguage[1]);
        const isToml = isText(language, "toml") || (language.length === 0 && startsWithText(raw, "+++"));
        const isYaml = isText(language, "yaml") || (language.length === 0 && !isToml);
        const value = trimEndToLastLine(trimJsWhitespaceStart(cut(raw, frontMatter.value[0], frontMatter.value[1])));
        let value2: Doc;
        if (value.length === 0 && (isYaml || isToml)) {
          value2 = DOC_EMPTY();
        } else if (isYaml) {
          const doc: Doc | null = orNull(() => textToDoc(formatYamlDocument(value, this.options)), ThrownFormatError);
          if (doc === null) return null;
          value2 = doc;
        } else {
          return null;
        }
        return [language, value2];
      };
      formatted = f(frontMatter);
    } else {
      formatted = null;
    }
    if (formatted === null) {
      this.verbatim(raw);
      return;
    }
    const [language, cssDocDoc] = formatted;
    this.out.startIndent({ kind: IndentCommandKind.MarkAsRoot });
    this.out.text(cut(raw, 0, 3));
    this.out.text(language);
    this.out.hardLine();
    if (!docIsEmptyText(cssDocDoc)) {
      this.out.document(cssDocDoc);
      this.out.hardLine();
    }
    this.out.text(cut(raw, raw.length - 3));
    this.out.endIndent();
  }

  /** `embed`: formats the style sheet of a `<style>` whose only child is a text. */
  embeddedStyleSheet(this: Pinned<Printer>, attributes: Lasting<u32[]>, children: Lasting<u32[]>): Doc | null {
    if (children.length !== 1) return null;
    const child = children[0];
    const kind = this.tree.kind(child);
    if (kind.kind !== HandlebarsAstKindKind.Text) return null;
    const chars = kind.chars;
    if (this.options.embeddedLanguageFormatting === EmbeddedLanguageFormatting.Off) return null;
    let language: u32 | null = null;
    for (const attribute of attributes) {
      const kind = this.tree.kind(attribute);
      const x = kind.kind === HandlebarsAstKindKind.Attr && isText(this.text(kind.name), "lang") ? kind.value : null;
      if (x !== null) {
        language = x;
        break;
      }
    }
    if (language !== null) {
      const kind = this.tree.kind(language);
      if (kind.kind !== HandlebarsAstKindKind.Text) return null;
      const text = this.text(kind.chars);
      if (!(text.length === 0 || isText(text, "css"))) return null;
    }
    const doc: Doc | null = orNull(() => formatCssDocument(this.text(chars), Parser.Css, this.options), ThrownFormatError);
    if (doc === null) return null;
    return !docIsEmptyText(doc) ? doc : null;
  }

  element(this: Pinned<Printer>, node: Node, followsElement: boolean): void {
    const kind = node.kind;
    if (kind.kind !== HandlebarsAstKindKind.Element) return;
    const { tag, attributes, blockParams, children, isSelfClosing } = kind;
    const tag2 = this.text(tag);
    const attributes2 = this.list(attributes);
    const children2 = this.list(children);
    const isVoid = this.isVoidElement(tag2, children2, isSelfClosing);
    if (!this.isWhiteSpaceSensitive && followsElement) this.out.line(Line.Soft);
    this.startGroup();
    this.token("<");
    this.out.text(tag2);
    this.startIndent();
    for (const attribute of attributes2) {
      this.out.line(Line.Space);
      this.attribute(attribute);
    }
    if (!blockParams.isEmpty()) {
      this.out.line(Line.Space);
      this.blockParams(blockParams);
    }
    this.out.endIndent();
    this.out.startIfBreak(0);
    this.out.line(Line.Soft);
    this.token(isVoid ? "/>" : ">");
    this.out.otherwise();
    if (isVoid) {
      this.token(" />");
      this.out.line(Line.Soft);
    } else {
      this.token(">");
    }
    this.out.endIfBreak();
    this.out.endGroup();
    if (isVoid) return;
    // Prettier fills the text of `<script>` and `<textarea>` like any other text, which joins the lines.
    const text = isText(tag2, "style");
    const isRawText = text
      ? this.hasSignificantMustacheInStyle(children2)
      : (eqIgnoreAsciiCase(tag2, letters("script")) || eqIgnoreAsciiCase(tag2, letters("textarea"))) && !this.areWhiteSpace(children2);
    const isStyle = isText(tag2, "style") && !isRawText;
    const keepsWhiteSpace = isRawText || eqIgnoreAsciiCase(tag2, letters("pre"));
    const wasWhiteSpaceSensitive = this.isWhiteSpaceSensitive;
    this.isWhiteSpaceSensitive ||= isRawText;
    this.preDepth += bitOf(keepsWhiteSpace);
    const isEmpty = children2.length === 0 || ((!this.isWhiteSpaceSensitive || isStyle) && this.areWhiteSpace(children2));
    if (!isEmpty) {
      if (isStyle || !this.isWhiteSpaceSensitive) {
        // Nothing.
        this.startIndent();
        this.out.line(Line.Soft);
        const doc = isStyle ? this.embeddedStyleSheet(attributes2, children2) : undefined;
        const styleSheet = doc !== undefined ? doc : null;
        if (styleSheet !== null) this.out.document(styleSheet);
        else this.children(children2, isStyle ? Parent.Style : Parent.Element, null);
        this.out.endIndent();
        this.out.line(Line.Soft);
      } else {
        this.startIndent();
        // `printStartingTag`
        this.startGroup();
        this.children(children2, Parent.Element, null);
        this.out.endGroup();
        this.out.endIndent();
      }
    }
    this.preDepth -= bitOf(keepsWhiteSpace);
    this.isWhiteSpaceSensitive = wasWhiteSpaceSensitive;
    this.token("</");
    this.out.text(tag2);
    this.token(">");
  }

  /**
   * True if the `children` of a `<style>` have an escaped mustache, which Prettier prints without its backslash, or
   * whitespace next to a mustache, which Prettier drops.
   */
  hasSignificantMustacheInStyle(this: Pinned<Printer>, children: Lasting<u32[]>): boolean {
    let found: boolean = false;
    for (let item = 0; item < children.length; item++) {
      const kind = this.tree.kind(children[item]);
      if (kind.kind === HandlebarsAstKindKind.Text) {
        const chars = this.text(kind.chars);
        if (
          contains(chars, letters("{{")) ||
          (item > 0 && trimAsciiStart(chars).length < chars.length) ||
          (item + 1 < children.length && trimAsciiEnd(chars).length < chars.length)
        ) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  /** Prints an attribute, a modifier or a comment in a tag. */
  attribute(this: Pinned<Printer>, id: u32): void {
    const node = this.tree.node(id);
    const kind = node.kind;
    if (node.isVerbatim) {
      this.ignored(node);
      return;
    }
    switch (kind.kind) {
      case HandlebarsAstKindKind.Attr: {
        const { name, value } = kind;
        this.attrNode(this.text(name), value);
        return;
      }
      case HandlebarsAstKindKind.ElementModifier: {
        const call = kind.call;
        this.startGroup();
        this.token("{{");
        this.pathAndParams(call, false);
        this.token("}}");
        this.out.endGroup();
        return;
      }
      case HandlebarsAstKindKind.MustacheComment:
        if (this.isPrettierIgnore(id)) {
          this.ignored(node);
          return;
        }
        this.mustacheComment(node, this.text(kind.value));
        return;
    }
  }

  /** `getPreferredQuote`, for the texts in `nodes`. */
  preferredQuoteOf(this: Pinned<Printer>, nodes: Lasting<u32[]>): string {
    let double: usize = 0;
    let single: usize = 0;
    for (const node of nodes) {
      const kind = this.tree.kind(node);
      if (kind.kind === HandlebarsAstKindKind.Text) {
        const chars = kind.chars;
        const more = immutableCountChar(this.text(chars), ch('"'));
        double += more;
        const more2 = immutableCountChar(this.text(chars), ch("'"));
        single += more2;
      }
    }
    return preferredQuote(double, single, this.singleQuote);
  }

  attrNode(this: Pinned<Printer>, name: Bytes, value: u32): void {
    const node = this.tree.node(value);
    const isClass = eqIgnoreAsciiCase(name, letters("class"));
    const kind = node.kind;
    let quote: string;
    switch (kind.kind) {
      case HandlebarsAstKindKind.Text:
        if (kind.chars.isEmpty() && node.start === node.end) {
          // The attribute has no value.
          this.out.text(name);
          return;
        }
        quote = this.preferredQuoteOf([value]);
        break;
      case HandlebarsAstKindKind.Concat:
        quote = this.preferredQuoteOf(this.list(kind.parts));
        break;
      default:
        quote = "";
    }
    let escapes: Escapes;
    if (quote.length >= 1) {
      const quote2 = quote.charCodeAt(0);
      escapes = { kind: EscapesKind.MustachesAndQuote, value: quote2 };
    } else {
      escapes = { kind: EscapesKind.Mustaches };
    }
    this.out.text(name);
    this.token("=");
    this.token(quote);
    const isGrouped = isText(name, "class") && quote !== "";
    if (isGrouped) {
      this.startGroup();
      this.startIndent();
    }
    const nodeKind = node.kind;
    switch (nodeKind.kind) {
      case HandlebarsAstKindKind.Text:
        this.textInAttribute(this.text(nodeKind.chars), isClass, Neighbors.default(), escapes);
        break;
      case HandlebarsAstKindKind.Concat: {
        const parts = this.list(nodeKind.parts);
        const tree = this.tree;
        for (let index = 0; index < parts.length; index++) {
          const part = parts[index];
          const kind = this.tree.kind(part);
          if (kind.kind === HandlebarsAstKindKind.Text) {
            const chars = kind.chars;
            const index2: usize | null = index >= 1 ? index - 1 : null;
            const part: u32 | null = index2 !== null ? (index2 < parts.length ? parts[index2] : null) : null;
            const followsMustache = part !== null && tree.kind(part).kind === HandlebarsAstKindKind.Mustache;
            const index3: usize | null = index + 1;
            const part2: u32 | null = index3 !== null ? (index3 < parts.length ? parts[index3] : null) : null;
            const neighbors: Neighbors = new Neighbors(
              followsMustache,
              part2 !== null && tree.kind(part2).kind === HandlebarsAstKindKind.Mustache,
            );
            this.textInAttribute(this.text(chars), isClass, neighbors, escapes);
          } else if (kind.kind === HandlebarsAstKindKind.Mustache) {
            this.mustacheNode(this.tree.node(part), true);
          }
        }
        break;
      }
      case HandlebarsAstKindKind.Mustache:
        this.mustacheNode(node, false);
        break;
    }
    if (isGrouped) {
      this.out.endIndent();
      this.out.endGroup();
    }
    this.token(quote);
  }

  textInAttribute(this: Pinned<Printer>, chars: Bytes, isClass: boolean, neighbors: Neighbors, escapes: Escapes): void {
    const { followsMustache, precedesMustache } = neighbors;
    // Add a backslash, or the last one would escape the mustache. Prettier only does that for text in an element.
    const needsBackslash = precedesMustache && endsWithText(chars, "\\");
    if (!isClass) {
      this.withLiteralLines(chars, escapes);
      if (needsBackslash) this.token("\\");
      return;
    }
    // Prettier uses JavaScript's definition of whitespace, but some of those characters can be part of a class
    // name.
    let classes = trimAscii(chars);
    if (followsMustache && trimAsciiStart(chars).length < chars.length) this.out.line(Line.Space);
    const hasClasses = classes.length !== 0;
    // `.replaceAll(/\s+/g, " ")`
    while (classes.length !== 0) {
      const len = indexOfAny(classes, HTML_WHITE_SPACE) ?? classes.length;
      this.withEscapes(cut(classes, 0, len), escapes);
      classes = cut(classes, len);
      if (classes.length !== 0) {
        this.token(" ");
        classes = trimAsciiStart(classes);
      }
    }
    if (needsBackslash) this.token("\\");
    if (precedesMustache && hasClasses && trimAsciiEnd(chars).length < chars.length) this.out.line(Line.Space);
  }

  textNode(this: Pinned<Printer>, chars: Bytes, siblings: Lasting<u32[]>, index: usize, parent: Parent): void {
    if (parent === Parent.Style) {
      this.textInStyle(chars);
      return;
    }
    // Prettier only preserves text that's a direct child of a `<pre>`, and prints an escaped mustache without its
    // backslash.
    if (this.preDepth > 0) {
      this.withLiteralLines(chars, { kind: EscapesKind.Mustaches });
      return;
    }
    const isFirst = index === 0;
    const isLast = index + 1 === siblings.length;
    const isWhiteSpaceOnly = trimAsciiStart(chars).length === 0;
    if (this.isWhiteSpaceSensitive) {
      const trimsLeading = isFirst && (parent as Parent) === Parent.Template;
      const trimsTrailing = isLast && (parent as Parent) === Parent.Template;
      if (isWhiteSpaceOnly) {
        if (!trimsLeading && !trimsTrailing) this.breaks(chars, isLast);
        return;
      }
      const withoutLeading = trimAsciiStart(chars);
      const words = trimAsciiEnd(withoutLeading);
      const leading = cut(chars, 0, chars.length - withoutLeading.length);
      const trailing = cut(withoutLeading, words.length);
      if (leading.length !== 0) this.breaks(leading, false);
      this.fill(words, SurroundingWhitespace.default());
      if (trailing.length !== 0 && !trimsTrailing) this.breaks(trailing, isLast);
      return;
    }
    if ((isFirst || isLast) && isWhiteSpaceOnly) return;
    const index2: usize | null = index >= 1 ? index - 1 : null;
    const x: u32 | null = index2 !== null ? (index2 < siblings.length ? siblings[index2] : null) : null;
    const index3: usize | null = index + 1;
    const x2: u32 | null = index3 !== null ? (index3 < siblings.length ? siblings[index3] : null) : null;
    const previous: HandlebarsAstKind = x !== null ? this.tree.kind(x) : { kind: HandlebarsAstKindKind.Nothing };
    const next: HandlebarsAstKind = x2 !== null ? this.tree.kind(x2) : { kind: HandlebarsAstKindKind.Nothing };
    // A text next to a text means an escaped mustache. Prettier joins the two.
    const lineBreaks = immutableCountChar(chars, 10);
    // `countLeadingNewLines`, `countTrailingNewLines`
    let leadingLineBreaks: usize = immutableCountChar(cut(chars, 0, chars.length - trimJsWhitespaceStart(chars).length), 10);
    let trailingLineBreaks: usize = immutableCountChar(cut(chars, trimJsWhitespaceEnd(chars).length), 10);
    if (isWhiteSpaceOnly && lineBreaks > 0) {
      leadingLineBreaks = Math.min(lineBreaks, 2);
      trailingLineBreaks = 0;
    } else {
      if (next.kind === HandlebarsAstKindKind.BlockStatement || next.kind === HandlebarsAstKindKind.Element)
        trailingLineBreaks = Math.max(trailingLineBreaks, 1);
      if (previous.kind === HandlebarsAstKindKind.BlockStatement || previous.kind === HandlebarsAstKindKind.Element)
        leadingLineBreaks = Math.max(leadingLineBreaks, 1);
    }
    let trailingSpace: boolean =
      trailingLineBreaks === 0 && (next.kind === HandlebarsAstKindKind.Mustache || next.kind === HandlebarsAstKindKind.Text);
    let leadingSpace: boolean =
      leadingLineBreaks === 0 && (previous.kind === HandlebarsAstKindKind.Mustache || previous.kind === HandlebarsAstKindKind.Text);
    if (isFirst) {
      leadingLineBreaks = 0;
      leadingSpace = false;
    }
    if (isLast) {
      trailingLineBreaks = 0;
      trailingSpace = false;
    }
    const words = trimAscii(chars);
    this.hardLines(leadingLineBreaks);
    if (words.length === 0) {
      // The leading space that Prettier adds is then treated as trailing whitespace, so a space is only printed
      // if both are wanted.
      const before = leadingSpace && trailingSpace;
      this.fill(NOTHING, new SurroundingWhitespace(before, false));
    } else {
      const hasLeading = chars.length > 0 && isAsciiBlank(chars[0]);
      const hasTrailing = chars.length > 0 && isAsciiBlank(chars[chars.length - 1]);
      this.fill(words, new SurroundingWhitespace(hasLeading && leadingSpace, hasTrailing && trailingSpace));
    }
    this.hardLines(trailingLineBreaks);
  }

  /** Prints a text in `<style>` that isn't formatted as a style sheet. */
  textInStyle(this: Pinned<Printer>, chars: Bytes): void {
    let count = 0;
    for (const char of chars) {
      if (char !== 10) break;
      count++;
    }
    const text = cut(chars, count);
    const text2 = trimAsciiEnd(text);
    // `htmlWhitespace.dedentString(text)`
    let minIndentation: usize = USIZE_MAX;
    const iterator = split(text2, letters("\n"));
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const indentation = line.length - trimAsciiStart(line).length;
      if (line.length === 0 || (indentation === line.length && indentation > 0)) continue;
      minIndentation = Math.min(minIndentation, indentation);
      if (indentation === 0) break;
    }
    if (minIndentation === USIZE_MAX) minIndentation = 0;
    const iterator2 = split(text2, letters("\n"));
    let count2 = 0;
    for (let line: Bytes | null = iterator2.iteratorNext(); line !== null; line = iterator2.iteratorNext()) {
      const i = count2++;
      if (i > 0) this.out.hardLine();
      this.out.text(minIndentation <= line.length ? cut(line, minIndentation) : NOTHING);
    }
  }

  /** Returns the helper's name if it's a variable. */
  headName(this: Pinned<Printer>, call: Call): Bytes | null {
    const kind = this.tree.kind(call.path);
    if (kind.kind === HandlebarsAstKindKind.Path && kind.head === Head.Var) return this.text(kind.name);
    return null;
  }

  /** `isElseIfBlock`, for a node that's the only child of the `{{else}}` part of the block `outer`. */
  isElseIf(this: Pinned<Printer>, id: u32, outer: [Call, u8]): boolean {
    const node = this.tree.node(id);
    const kind = node.kind;
    if (kind.kind !== HandlebarsAstKindKind.BlockStatement) return false;
    const { call, inverse, strip } = kind;
    // Turning `{{else}}{{~#if a}}..{{/if}}` into `{{else if a}}`, as Prettier does, would lose the `~` of the inner
    // tags.
    let strips: u8 = (strip & (~INVERSE_OPEN & 255) & (~INVERSE_CLOSE & 255)) | (outer[1] & (INVERSE_CLOSE | CLOSE_OPEN));
    // Printed as `{{else if a}}`, the block loses its `{{/if}}`, and Handlebars then uses the `~` of a following
    // `{{~else if b}}` as its close strip too (`prepareBlock` gets the inverse chain as `close`).
    const x = this.bodyOf(inverse)[0];
    if (x.length === 1) {
      const next = x[0];
      const kind = this.tree.kind(next);
      if (kind.kind === HandlebarsAstKindKind.BlockStatement && (kind.strip & CHAINED) !== 0) strips |= strip & INVERSE_OPEN;
    }
    if (node.isVerbatim || ((strip & CHAINED) === 0 && strips !== 0)) return false;
    const name = this.headName(call);
    if (name !== null && isText(name, "if")) return true;
    if (name !== null) {
      const headName = this.headName(outer[0]);
      return headName !== null && isSame(headName, name);
    }
    return false;
  }

  bodyOf(this: Pinned<Printer>, block: u32): [Lasting<u32[]>, Range] {
    const kind = this.tree.kind(block);
    if (kind.kind === HandlebarsAstKindKind.Block) {
      const { body, blockParams } = kind;
      return [this.list(body), blockParams];
    }
    return [[], Range.default()];
  }

  blockParams(this: Pinned<Printer>, names: Range): void {
    this.token("as |");
    const all = this.tree.withNames(names);
    for (let index = 0; index < all.length; index++) {
      const name = all[index];
      if (index > 0) this.token(" ");
      this.verbatim(this.text(name));
    }
    this.token("|");
  }

  openMustache(this: Pinned<Printer>, strips: boolean, mark: string): void {
    this.token(strips ? "{{~" : "{{");
    this.token(mark);
  }

  closeMustache(this: Pinned<Printer>, strips: boolean): void {
    "use inline";
    this.token(strips ? "~}}" : "}}");
  }

  /** If `outerStrip` is set, the block is printed as the `{{else if ..}}` of an outer block with that `strip`. */
  blockStatement(this: Pinned<Printer>, node: Node, outerStrip: u8 | null): void {
    const kind = node.kind;
    if (kind.kind !== HandlebarsAstKindKind.BlockStatement) return;
    const { call, program, inverse, strip } = kind;
    const [body, blockParams] = this.bodyOf(program);
    const hasParams = !call.params.isEmpty() || !call.pairs.isEmpty();
    const isIgnoringWhiteSpace = !this.isWhiteSpaceSensitive;
    this.startGroup();
    if (outerStrip !== null) {
      // `printElseIfBlock`
      this.openMustache((outerStrip & INVERSE_OPEN) !== 0, "else ");
      // Prettier prints only `path.head.name`, exactly as the tree has it.
      this.expression(call.path, false);
      this.startIndent();
      this.out.line(Line.Space);
      this.startGroup();
      this.params(call, false);
      this.out.endGroup();
      if (!blockParams.isEmpty()) {
        this.out.line(Line.Space);
        this.blockParams(blockParams);
      }
      this.out.endIndent();
      this.out.line(Line.Soft);
      this.closeMustache((outerStrip & INVERSE_CLOSE) !== 0);
    } else {
      // `printOpenBlock`
      this.openMustache((strip & OPEN_OPEN) !== 0, "#");
      this.expression(call.path, false);
      if (hasParams || !blockParams.isEmpty()) {
        this.startIndent();
        this.out.line(Line.Space);
        if (hasParams) {
          this.startGroup();
          this.params(call, false);
          this.out.endGroup();
        }
        if (!blockParams.isEmpty()) {
          if (hasParams) this.out.line(Line.Space);
          this.blockParams(blockParams);
        }
        this.out.endIndent();
      }
      this.out.line(Line.Soft);
      this.closeMustache((strip & OPEN_CLOSE) !== 0);
    }
    this.out.endGroup();
    if (outerStrip === null) this.startGroup();
    // `printProgram`
    // Prettier drops a whitespace-only body even inside a `<pre>`.
    const isBlank = this.areWhiteSpace(body) && (this.preDepth === 0 || body.length === 0);
    if (!isBlank) {
      this.startIndent();
      if (isIgnoringWhiteSpace) this.out.hardLine();
      this.startGroup();
      this.children(body, Parent.Block, null);
      this.out.endGroup();
      this.out.endIndent();
    }
    // `printInverse`
    if (inverse !== AST_NOTHING) {
      const body = this.bodyOf(inverse)[0];
      const isChained = body.length === 1 && this.isElseIf(body[0], [call, strip]);
      if (!isChained) {
        // `printElseBlock`
        if (isIgnoringWhiteSpace) this.out.hardLine();
        this.openMustache((strip & INVERSE_OPEN) !== 0, "else");
        this.closeMustache((strip & INVERSE_CLOSE) !== 0);
        this.startIndent();
      }
      if (isIgnoringWhiteSpace) this.out.hardLine();
      this.startGroup();
      this.children(body, Parent.Block, [call, strip]);
      this.out.endGroup();
      if (!isChained) this.out.endIndent();
    }
    if (outerStrip !== null) return;
    // `printCloseBlock`
    if (isIgnoringWhiteSpace) {
      if (isBlank) this.out.line(Line.Soft);
      else this.out.hardLine();
    }
    this.openMustache((strip & CLOSE_OPEN) !== 0, "/");
    this.expression(call.path, false);
    this.closeMustache((strip & CLOSE_CLOSE) !== 0);
    this.out.endGroup();
  }

  /** `isInQuotes` is true if it's part of a quoted attribute value. */
  mustacheNode(this: Pinned<Printer>, node: Node, isInQuotes: boolean): void {
    const kind = node.kind;
    if (kind.kind !== HandlebarsAstKindKind.Mustache) return;
    const { call, isTrusting, strip } = kind;
    if (node.isVerbatim) {
      this.ignored(node);
      return;
    }
    this.startGroup();
    // Prettier prints `{{{~a~}}}`, which doesn't parse.
    const x = (strip & OPEN_OPEN) !== 0;
    this.token(isTrusting && x ? "{{~{" : isTrusting && !x ? "{{{" : !isTrusting && x ? "{{~" : "{{");
    this.pathAndParams(call, isInQuotes);
    const x2 = (strip & OPEN_CLOSE) !== 0;
    this.token(isTrusting && x2 ? "}~}}" : isTrusting && !x2 ? "}}}" : !isTrusting && x2 ? "~}}" : "}}");
    this.out.endGroup();
  }

  /** `printPathAndParams` */
  pathAndParams(this: Pinned<Printer>, call: Call, isInQuotes: boolean): void {
    if (call.params.isEmpty() && call.pairs.isEmpty()) {
      this.expression(call.path, isInQuotes);
      return;
    }
    this.startIndent();
    this.expression(call.path, isInQuotes);
    this.out.line(Line.Space);
    this.params(call, isInQuotes);
    this.out.endIndent();
    this.out.line(Line.Soft);
  }

  /** `printParams` */
  params(this: Pinned<Printer>, call: Call, isInQuotes: boolean): void {
    const params = this.list(call.params);
    const pairs = this.list(call.pairs);
    for (let index = 0; index < params.length; index++) {
      const param = params[index];
      if (index > 0) this.out.line(Line.Space);
      this.expression(param, isInQuotes);
    }
    for (let index = 0; index < pairs.length; index++) {
      const pair = pairs[index];
      if (index > 0 || params.length !== 0) this.out.line(Line.Space);
      const kind = this.tree.kind(pair);
      if (kind.kind === HandlebarsAstKindKind.HashPair) {
        const { key, value } = kind;
        this.verbatim(this.text(key));
        this.token("=");
        this.expression(value, false);
      }
    }
  }

  /** `needsOppositeQuote` is Prettier's `needsOppositeQuote`, which only matters for a string. */
  expression(this: Pinned<Printer>, id: u32, needsOppositeQuote: boolean): void {
    const node = this.tree.node(id);
    const kind = node.kind;
    if (node.isVerbatim) {
      this.ignored(node);
      return;
    }
    switch (kind.kind) {
      case HandlebarsAstKindKind.SubExpression: {
        if (!this.stack.hasRoom()) return;
        const call = kind.call;
        this.startGroup();
        this.token("(");
        if (call.params.isEmpty() && call.pairs.isEmpty()) {
          this.expression(call.path, needsOppositeQuote);
        } else {
          this.startIndent();
          this.expression(call.path, needsOppositeQuote);
          this.out.line(Line.Space);
          this.startGroup();
          this.params(call, needsOppositeQuote);
          this.out.endGroup();
          this.out.endIndent();
        }
        this.out.line(Line.Soft);
        this.token(")");
        this.out.endGroup();
        return;
      }
      case HandlebarsAstKindKind.Path: {
        const { head, name, tail } = kind;
        const name2 = head === Head.This ? letters("this") : this.text(name);
        if (this.pathRoundTrips(head, name2, tail)) {
          this.path(name2, tail);
          return;
        }
        // The trailing backslash would escape the closing quote.
        this.ignored(node);
        return;
      }
      case HandlebarsAstKindKind.String: {
        if (endsWithText(this.text(kind.value), "\\")) {
          this.ignored(node);
          return;
        }
        let self_ = this.text(kind.value);
        const double = immutableCountChar(self_, ch('"'));
        const single = immutableCountChar(self_, ch("'"));
        const quote = preferredQuote(double, single, this.singleQuote !== needsOppositeQuote);
        this.token(quote);
        for (;;) {
          const at = indexOfCharUsize(self_, quote.charCodeAt(0));
          if (at === null) break;
          this.verbatim(cut(self_, 0, at));
          this.token("\\");
          this.token(quote);
          self_ = cut(self_, at + 1);
        }
        this.verbatim(self_);
        this.token(quote);
        return;
      }
      case HandlebarsAstKindKind.Number:
        this.number(this.text(kind.token));
        return;
      case HandlebarsAstKindKind.Boolean:
        this.token(kind.value ? "true" : "false");
        return;
      case HandlebarsAstKindKind.Undefined:
        this.token("undefined");
        return;
      case HandlebarsAstKindKind.Null:
        this.token("null");
        return;
    }
  }

  /** `String(Number(token))` */
  number(this: Pinned<Printer>, token: Bytes): void {
    const isAsPrinted = token.length <= 15 && token.every(x => isAsciiDigit(x)) && (token.length === 1 || token[0] !== ch("0"));
    if (isAsPrinted) {
      this.out.text(token);
      return;
    }
    const x = isUtf8(token) ? floatIn(latin1(token)) : null;
    const printed = pinned(numberToString(x ?? floatOf(0x7ff8000000000000n)));
    // Prettier can print exponents and `Infinity`, which the lexer doesn't accept.
    let found: boolean = true;
    for (const item of printed.bytes()) {
      let holds: boolean;
      switch (item) {
        case 48:
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57:
        case 45:
        case 46:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    this.out.text(found ? printed.bytes() : token);
  }

  /**
   * True if what `path` prints parses back to the same path. A name that was in brackets might not: `[this]`,
   * `[@a]`, `[true]`, `[-1]`, `[else]`, `[a]b]`.
   */
  pathRoundTrips(this: Pinned<Printer>, kind: Head, head: Bytes, tail: Range): boolean {
    const tail2 = this.tree.withNames(tail);
    if (kind === Head.Var && (isText(head, "this") || startsWithText(head, "@"))) return false;
    if (tail2.length === 0 && containsChar(head, ch("/"))) {
      const names = stripPrefix(head, "@") ?? head;
      const iterator = split(names, letters("/"));
      let found: boolean = true;
      for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
        if (!(name.length !== 0 && idLen(name) === name.length && !isText(name, "this"))) {
          found = false;
          break;
        }
      }
      return found;
    }
    const isLiteral =
      isText(head, "true") || isText(head, "false") || isText(head, "null") || isText(head, "undefined") || isNegativeNumber(head);
    return (
      !isText(head, "else") &&
      !(tail2.length === 0 && isLiteral) &&
      pathPartRoundTrips(head, true) &&
      tail2.every(x => pathPartRoundTrips(this.text(x), false))
    );
  }

  /** `printPathExpression` */
  path(this: Pinned<Printer>, head: Bytes, tail: Range): void {
    const tail2 = this.tree.withNames(tail);
    if (tail2.length === 0 && containsChar(head, ch("/"))) {
      this.verbatim(head);
      return;
    }
    this.pathPart(head, true);
    for (const part of tail2) {
      this.token(".");
      this.pathPart(this.text(part), false);
    }
  }

  pathPart(this: Pinned<Printer>, part: Bytes, isFirst: boolean): void {
    const brackets = needsBrackets(part, isFirst);
    if (brackets) this.token("[");
    this.verbatim(part);
    if (brackets) this.token("]");
  }
}

/** `isPathExpressionPartNeedBrackets` */
function needsBrackets(part: Bytes, isFirst: boolean): boolean {
  "use inline";
  // `/[\s!"#%&'()*+,./;<=>@[\\\]^`{|}~]/`: everything that can't be in an `ID`.
  return (
    !(isFirst && startsWithText(part, "@")) &&
    ((!isFirst && (isText(part, "true") || isText(part, "false") || isText(part, "null") || isText(part, "undefined"))) ||
      (part.length > 0 && isAsciiDigit(part[0])) ||
      idLen(part) !== part.length)
  );
}

function pathPartRoundTrips(part: Bytes, isFirst: boolean): boolean {
  const brackets = needsBrackets(part, isFirst);
  if (brackets)
    return (
      indexOfAny(part, letters("]\\\n\r")) === null && !contains(part, letters("\xe2\x80\xa8")) && !contains(part, letters("\xe2\x80\xa9"))
    );
  if (!brackets && isFirst) {
    const name = stripPrefix(part, "@") ?? part;
    return name.length !== 0 && idLen(name) === name.length;
  }
  return part.length !== 0 && !isText(part, "this") && !isNegativeNumber(part);
}

/** `-1`, which is only a name when it's in brackets. */
function isNegativeNumber(name: Bytes): boolean {
  "use inline";
  if (name.length >= 1 && name[0] === ch("-")) {
    const digits = cut(name, 1);
    if (digits.length !== 0 && digits.every(x => isAsciiDigit(x))) return true;
  }
  return false;
}

/** `getPreferredQuote`, for a text with that many quotes of each kind. */
function preferredQuote(double: usize, single: usize, prefersSingle: boolean): string {
  "use inline";
  const isSingle = prefersSingle ? single <= double : double > single;
  if (isSingle) return "'";
  return '"';
}
