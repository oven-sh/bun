"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isSame, startsWithText } from "../../../rust/bytes.ts";
import { maxI64, minI64, usizeOf } from "../../../rust/integers.ts";
import { Records } from "../../../rust/records.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, i64, int, letters, wrapI64, wrapU64 } from "dough";
import { FrontMatter } from "../../ahead.ts";
import {
  contains,
  firstNonAscii,
  indexOf as immutableIndexOf,
  indexOfAny,
  lastIndexOf as immutableLastIndexOf,
} from "../../bun-core/string/immutable.ts";
import { wtf8LenUtf16, wtf8OffsetOfUtf16Index } from "../../bun-core/string/immutable/wtf8-text.ts";
import { type Align, Kind, NONE, type Node as FormatMarkdownAstNode, type Str, Tree } from "../../format/markdown/ast.ts";
import { Extensions, parseToMdast } from "../../format/markdown/index.ts";
import { Comment, JoinedComment, tree_Mdast } from "../languages.ts";
import type { Dialect } from "./index.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";

/** A line and a column, both 1-based. The column counts UTF-16 code units. */
export class Loc implements Value {
  constructor(
    readonly line: i64,
    readonly column: i64,
  ) {}

  equals(loc: Loc): boolean {
    return this.line === loc.line && this.column === loc.column;
  }
}

/** The error that `getLocFromIndex` throws for an index outside the text. */
export class OutOfRange implements Value {
  constructor(
    readonly index: i64,
    /** `text.length` */
    readonly length: i64,
  ) {}
}

/** A parsed file. */
export class Mdast implements Value {
  readonly lineIndicesAt: Inline<Lasting<(Pinned<Vec<u32>> | null)[]>, 1>;

  get lineIndices(): Pinned<Vec<u32>> | null {
    return this.lineIndicesAt[0];
  }

  set lineIndices(x: Pinned<Vec<u32>> | null) {
    this.lineIndicesAt[0] = x;
  }

  constructor(
    readonly tree: Inline<Pinned<Tree>>,
    readonly root: u32,
    readonly frontMatter: FrontMatter,
    /** The index of each line start, for non-ASCII text. It's cached here because every rule needs it. */
    lineIndices: Pinned<Vec<u32>> | null,
  ) {
    this.lineIndicesAt = [lineIndices];
  }

  /** `text` has no byte order mark. Returns `null` if it's too long for the parser or nested too deeply. */
  static parse(text: Bytes, dialect: Dialect): Pinned<Mdast> | null {
    const { isGfm: x, math: x2, frontMatter: x3 } = dialect;
    let frontMatter: u8 | null;
    switch (x3) {
      case FrontMatter.None:
        frontMatter = null;
        break;
      case FrontMatter.Yaml:
      case FrontMatter.Json:
        frontMatter = ch("-");
        break;
      default:
        frontMatter = ch("+");
        break;
    }
    const with_ = new Extensions(x, x2, frontMatter);
    const tree = pinned(Tree.default());
    const root = parseToMdast(text, with_, tree);
    if (root === null) return null;
    return new Mdast(tree.moved(), root, dialect.frontMatter, /* lineIndices */ null);
  }
}

/** A tree and its source text. */
export class Document implements Value {
  constructor(
    public text: Bytes,
    readonly mdast: Pinned<Mdast>,
    readonly isAscii: boolean,
    /**
     * The last byte offset that was converted, and its index. Most lookups come in source order, and the whole file
     * can be a single line, so the next lookup counts from here instead of from the start of the line.
     */
    public lastLookup: [u32, u32],
    public length: i64 | null,
  ) {}

  moved(): Document {
    return new Document(this.text, this.mdast, this.isAscii, this.lastLookup, this.length);
  }

  /** Returns `null` if the file isn't Markdown. */
  static of(file: File): Pinned<Document> | null {
    const mdast = tree_Mdast(file);
    if (mdast === null) return null;
    return Document.new(mdast, file.hir.text);
  }

  static new(mdast: Pinned<Mdast>, text: Bytes): Document {
    "use inline";
    return new Document(text, mdast, /* isAscii */ firstNonAscii(text) === null, /* lastLookup */ [0, 0], /* length */ null);
  }

  root(this: Pinned<Document>): Node {
    return this.node(this.mdast.root);
  }

  node(this: Pinned<Document>, id: u32): Node {
    return new Node(this, id);
  }

  /** `text.slice(start, end)`, with byte offsets. */
  slice(this: Pinned<Document>, span: Span): Bytes {
    "use inline";
    const [from, to]: [usize, usize] = span.range();
    return from <= to && to <= this.text.length ? cut(this.text, from, to) : NOTHING;
  }

  /** `text.length` */
  getLength(this: Pinned<Document>): i64 {
    if (this.length === null) {
      let x: i64;
      if (this.isAscii) {
        x = i64(this.text.length);
      } else {
        const all = this.lineStarts();
        const start = all.length > 0 ? all[all.length - 1] : 0;
        const lineIndices = this.lineIndices();
        const before = lineIndices.length > 0 ? lineIndices[lineIndices.length - 1] : 0;
        x = wrapI64(i64(before) + length(start <= this.text.length ? cut(this.text, start) : NOTHING));
      }
      this.length = x;
    }
    return this.length;
  }

  lineStarts(this: Pinned<Document>): Lasting<u32[]> {
    return this.mdast.tree.getLineStarts();
  }

  lineIndices(this: Pinned<Document>): Lasting<u32[]> {
    if (this.isAscii) return this.lineStarts();
    makeOnce(this.mdast.lineIndicesAt, 0, () => {
      const lineBefore = Span.empty(0);
      let index: u32 = 0;
      let lineBefore2 = lineBefore;
      const all = this.lineStarts();
      const vec = pinned(new Vec<u32>());
      vec.reserve(all.length);
      for (const item of all) {
        lineBefore2 = Span.after(lineBefore2, item);
        const more = wtf8LenUtf16(this.slice(lineBefore2));
        index = (index + more) >>> 0;
        vec.push(index);
      }
      return vec;
    });
    return this.mdast.lineIndicesAt[0]!.all();
  }

  /** The 0-based number of the line that contains `at`. `starts` has the start of each line. */
  static lineAt(starts: Lasting<u32[]>, at: u32): usize {
    "use inline";
    return (
      Math.max(
        partitionPoint(starts, 0, starts.length, given => given <= at),
        1,
      ) - 1
    );
  }

  /** Converts a byte offset to an index. */
  indexOf(this: Pinned<Document>, offset: u32): i64 {
    if (this.isAscii) return i64(offset);
    const line = Document.lineAt(this.lineStarts(), offset);
    const all = this.lineStarts();
    const item = line < all.length ? all[line] : 0;
    const lineIndices = this.lineIndices();
    let from: [u32, u32] = [item, line < lineIndices.length ? lineIndices[line] : 0];
    const last = this.lastLookup;
    const x = last[0];
    if (x >= from[0] && x <= offset) from = last;
    const index = (from[1] + wtf8LenUtf16(this.slice(Span.new(from[0], offset)))) >>> 0;
    this.lastLookup = [offset, index];
    return i64(index);
  }

  /**
   * Converts an index to a byte offset. An index outside the text is clamped to its start or end. An index in the
   * middle of a surrogate pair maps to the start of the character.
   */
  offsetOf(this: Pinned<Document>, index: i64): u32 {
    const index2 = int(minI64(maxI64(index, 0n), 0xffffffffn) & 0xffffffffn);
    if (this.isAscii) return Math.min(index2, this.text.length >>> 0);
    const line = Document.lineAt(this.lineIndices(), index2);
    const all = this.lineStarts();
    const item = line < all.length ? all[line] : 0;
    const lineIndices = this.lineIndices();
    let from: [u32, u32] = [item, line < lineIndices.length ? lineIndices[line] : 0];
    const last = this.lastLookup;
    const x = last[1];
    if (x >= from[1] && x <= index2) from = last;
    const from2 = from[0];
    const rest = from2 <= this.text.length ? cut(this.text, from2) : NOTHING;
    return (from[0] + (wtf8OffsetOfUtf16Index(rest, (index2 - from[1]) >>> 0) >>> 0)) >>> 0;
  }

  /** Converts a line and a column to a byte offset. Returns `null` if the text has no such position. */
  offsetAt(this: Pinned<Document>, loc: Loc): u32 | null {
    const x = wrapI64(loc.line - 1n);
    if (!(x >= 0n)) return null;
    const line = usizeOf(wrapU64(x));
    const all = this.lineIndices();
    if (line >= all.length) return null;
    const index = wrapI64(wrapI64(i64(all[line]) + loc.column) - 1n);
    const offset = this.offsetOf(index);
    return loc.column >= 1n && this.loc(offset).equals(loc) ? offset : null;
  }

  /** `sourceCode.getLocFromIndex(index)` */
  locFromIndex(this: Pinned<Document>, index: i64): Loc | ThrownOutOfRange {
    const length = this.getLength();
    if (index < 0n || index > length) return new ThrownOutOfRange(new OutOfRange(index, length));
    const starts = this.lineIndices();
    const line = Document.lineAt(starts, int(index & 0xffffffffn));
    return new Loc(i64(line) + 1n, wrapI64(wrapI64(index - i64(line < starts.length ? starts[line] : 0)) + 1n));
  }

  /** Converts a byte offset to a node's `position.start` or `position.end`. */
  loc(this: Pinned<Document>, offset: u32): Loc {
    const line = Document.lineAt(this.lineStarts(), offset);
    const all = this.lineIndices();
    const start = line < all.length ? all[line] : 0;
    return new Loc(i64(line) + 1n, wrapI64(wrapI64(this.indexOf(offset) - i64(start)) + 1n));
  }

  /** The HTML comments in the file, which can configure ESLint: `<!-- eslint-disable -->`. */
  comments(this: Pinned<Document>): [Pinned<Vec<Comment>>, Pinned<Records<JoinedComment>>] {
    const comments = pinned(new Vec<Comment>());
    const joined = pinned(new Records<JoinedComment>());
    if (!contains(this.text, letters("eslint"))) return [comments, joined];
    let node = this.root();
    for (;;) {
      if (node.kind() === Kind.Html) {
        const html = pinned(JoinedComment.new(this.text, node.span(), node.containerPrefixes()));
        const result = html.getText();
        let from: usize = 0;
        const next = (): [usize, usize] | null => {
          const x = from;
          if (from > result.length) return null;
          const index = immutableIndexOf(cut(result, from), letters("<!--"));
          if (index === null) return null;
          const start = x + index;
          const x2 = start + 4;
          const from2 = start + 4;
          if (from2 > result.length) return null;
          const indexOf2 = immutableIndexOf(cut(result, from2), letters("-->"));
          if (indexOf2 === null) return null;
          const end = x2 + indexOf2 + 3;
          from = end;
          return [start, end];
        };
        for (let i = next(); i !== null; i = next()) {
          const [from2, to] = i;
          const span = html.spanOf([from2, to]);
          const value = span.shrink(4, 3);
          comments.push(new Comment(span, value));
          const all = html.getGaps();
          const gaps = pinned(new Vec<Span>());
          for (const item of all) {
            if (!value.contains(item)) continue;
            gaps.push(item);
          }
          if (gaps.length !== 0) joined.push(JoinedComment.new(this.text, value, gaps));
        }
      }
      const child = node.firstChild();
      if (child !== null) {
        node = child;
        continue;
      }
      for (;;) {
        const next = node.next();
        if (next !== null) {
          node = next;
          break;
        }
        const parent = node.parent();
        if (parent !== null) node = parent;
        else return [comments, joined];
      }
    }
  }
}

/** `string.length` */
export function length(string_: Bytes): i64 {
  return i64(wtf8LenUtf16(string_));
}

/** Converts byte offsets in a string to indices. The offsets have to be passed in ascending order. */
export class Indices implements Value {
  constructor(
    public string_: Bytes,
    /** The last byte offset that was converted, and its index. */
    public last: [usize, i64],
  ) {}

  /** `first` is the index of the start of `string`. */
  static new(string_: Bytes, first: i64): Indices {
    return new Indices(string_, [0, first]);
  }

  /** Converts a byte offset to an index. */
  at(this: Pinned<Indices>, offset: usize): i64 {
    const from = this.last[0];
    const between = from <= offset && offset <= this.string_.length ? cut(this.string_, from, offset) : NOTHING;
    this.last = [Math.max(offset, this.last[0]), wrapI64(this.last[1] + length(between))];
    return this.last[1];
  }
}

export class Node implements Value {
  constructor(
    readonly document: Pinned<Document>,
    readonly id: u32,
  ) {}

  eq(other: Node): boolean {
    return this.id === other.id;
  }

  get(): Pinned<FormatMarkdownAstNode> | null {
    return this.document.mdast.tree.get(this.id);
  }

  kind(): Kind {
    "use inline";
    const node = this.get();
    return node !== null ? node.kind : Kind.Root;
  }

  /** `node.type` */
  typeName(): string {
    switch (this.kind()) {
      case Kind.Root:
        return "root";
      case Kind.FrontMatter:
        switch (this.document.mdast.frontMatter) {
          case FrontMatter.Toml:
            return "toml";
          case FrontMatter.Json:
            return "json";
          default:
            return "yaml";
        }
        break;
      case Kind.Paragraph:
        return "paragraph";
      case Kind.Heading:
        return "heading";
      case Kind.ThematicBreak:
        return "thematicBreak";
      case Kind.Blockquote:
        return "blockquote";
      case Kind.List:
        return "list";
      case Kind.ListItem:
        return "listItem";
      case Kind.Html:
        return "html";
      case Kind.Code:
        return "code";
      case Kind.Definition:
        return "definition";
      case Kind.FootnoteDefinition:
        return "footnoteDefinition";
      case Kind.Table:
        return "table";
      case Kind.TableRow:
        return "tableRow";
      case Kind.TableCell:
        return "tableCell";
      case Kind.Math:
        return "math";
      case Kind.Text:
        return "text";
      case Kind.Emphasis:
        return "emphasis";
      case Kind.Strong:
        return "strong";
      case Kind.Delete:
        return "delete";
      case Kind.InlineCode:
        return "inlineCode";
      case Kind.Break:
        return "break";
      case Kind.Link:
        return "link";
      case Kind.Image:
        return "image";
      case Kind.LinkReference:
        return "linkReference";
      case Kind.ImageReference:
        return "imageReference";
      case Kind.FootnoteReference:
        return "footnoteReference";
      case Kind.InlineMath:
        return "inlineMath";
      default:
        // The parser never produces these when it's limited to the syntax that micromark supports.
        return "";
    }
  }

  /** `sourceCode.getRange(node)`, in bytes. */
  span(): Span {
    "use inline";
    const it = this.get();
    return it !== null ? Span.new(it.start, it.end) : Span.default();
  }

  /** `node.position.start.offset` */
  startIndex(): i64 {
    return this.document.indexOf(this.span().start);
  }

  /** `node.position.start` */
  start(): Loc {
    return this.document.loc(this.span().start);
  }

  /** `node.position.end` */
  end(): Loc {
    return this.document.loc(this.span().end);
  }

  /** `sourceCode.getText(node)` */
  text(): Bytes {
    return this.document.slice(this.span());
  }

  /**
   * The prefixes of the node's second and later lines that are in the source but not in `node.value`: the `> ` of a
   * block quote, the indentation of a list item.
   */
  containerPrefixes(): Vec<Span> {
    const text = this.text();
    const value = this.value() ?? NOTHING;
    const prefixes = pinned(new Vec<Span>());
    if (isSame(text, value)) return prefixes.moved();
    let rest: Bytes | null = text;
    const next = (): Bytes | null => {
      const text = rest;
      if (text === null) return null;
      const at = indexOfAny(text, letters("\r\n"));
      if (at === null) {
        rest = null;
        return text;
      }
      const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
      rest = cut(text, at + len);
      return cut(text, 0, at);
    };
    let rest2: Bytes | null = value;
    const next2 = (): Bytes | null => {
      const text = rest2;
      if (text === null) return null;
      const at = indexOfAny(text, letters("\r\n"));
      if (at === null) {
        rest2 = null;
        return text;
      }
      const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
      rest2 = cut(text, at + len);
      return cut(text, 0, at);
    };
    const all = pinned(new Vec<Bytes>());
    for (let item = next2(); item !== null; item = next2()) all.push(item);
    const bytess = all.all();
    let count = 0;
    let count2 = 0;
    for (let i = next(); i !== null; i = next()) {
      if (count2 >= bytess.length) break;
      const i2 = count2++;
      const lineOfValue = bytess[i2];
      if (!(count++ >= 1)) continue;
      const count3 = Math.min(i.length, lineOfValue.length);
      const x = i.length;
      let count4 = 0;
      for (let i3 = 0; i3 < count3; i3++) {
        const a = i[i.length - 1 - i3];
        const b = lineOfValue[lineOfValue.length - 1 - i3];
        if (a !== b) break;
        count4++;
      }
      const prefix = x - count4;
      if (prefix > 0) {
        const start = (this.span().start + ((addressOfBytes(i) - addressOfBytes(text)) >>> 0)) >>> 0;
        prefixes.push(Span.new(start, (start + (prefix >>> 0)) >>> 0));
      }
    }
    return prefixes.moved();
  }

  /** `sourceCode.getParent(node)` */
  parent(): Node | null {
    const node = this.get();
    if (node === null) return null;
    const parent = node.parent;
    return parent !== NONE ? this.document.node(parent) : null;
  }

  firstChild(): Node | null {
    const node = this.get();
    if (node === null) return null;
    const child = node.firstChild;
    return child !== NONE ? this.document.node(child) : null;
  }

  lastChild(): Node | null {
    const node = this.get();
    if (node === null) return null;
    const child = node.lastChild;
    return child !== NONE ? this.document.node(child) : null;
  }

  next(): Node | null {
    const node = this.get();
    if (node === null) return null;
    const next = node.next;
    return next !== NONE ? this.document.node(next) : null;
  }

  string(of: (a: Pinned<FormatMarkdownAstNode>) => Str): Bytes | null {
    const node = this.get();
    if (node === null) return null;
    const string_ = of(node);
    return !string_.isNull() ? this.document.mdast.tree.str(this.document.text, string_) : null;
  }

  /** `node.value`, or `null` for a node type that has no `value`. */
  value(): Bytes | null {
    switch (this.kind()) {
      case Kind.FrontMatter:
      case Kind.Html:
      case Kind.Code:
      case Kind.Math:
      case Kind.Text:
      case Kind.InlineCode:
      case Kind.InlineMath:
        return this.string(it => it.value) ?? NOTHING;
      default:
        return null;
    }
  }

  /** `node.depth` of a heading. */
  depth(): u32 {
    "use inline";
    const node = this.get();
    return node !== null ? node.number : 0;
  }

  /** `node.lang` of a code block. `null` means `null`. */
  lang(): Bytes | null {
    "use inline";
    return this.string(it => it.second);
  }

  /** `node.meta` of a code block. `null` means `null`. */
  meta(): Bytes | null {
    "use inline";
    return this.string(it => it.third);
  }

  /** `node.url` of a link, an image or a definition. */
  url(): Bytes {
    "use inline";
    return this.string(it => it.value) ?? NOTHING;
  }

  /** `node.title` of a link, an image or a definition. `null` means `null`. */
  title(): Bytes | null {
    "use inline";
    return this.string(it => it.second);
  }

  /** `node.alt` of an image or an image reference. */
  alt(): Bytes {
    "use inline";
    return this.string(it => it.third) ?? NOTHING;
  }

  /** `node.identifier` of a definition or a reference. */
  identifier(): Bytes {
    "use inline";
    return this.string(it => it.identifier) ?? NOTHING;
  }

  /** `node.label` of a definition or a reference. */
  label(): Bytes {
    const bytes = this.kind() === Kind.Definition ? this.string(it => it.third) : this.string(it => it.value);
    return bytes ?? NOTHING;
  }

  /** For tests, which also check the fields that no rule reads. */
  raw(): Pinned<FormatMarkdownAstNode> | null {
    return this.get();
  }

  aligns(): Lasting<Align[]> {
    const node = this.get();
    return node !== null ? this.document.mdast.tree.withAligns(node) : [];
  }
}

/** `text.indexOf(part)` */
export function indexOf(text: Bytes, part: Bytes): i64 {
  "use inline";
  const index = immutableIndexOf(text, part);
  return index !== null ? length(cut(text, 0, index)) : -1n;
}

/** `text.lastIndexOf(part)` */
export function lastIndexOf(text: Bytes, part: Bytes): i64 {
  "use inline";
  const lastIndex = immutableLastIndexOf(text, part);
  return lastIndex !== null ? length(cut(text, 0, lastIndex)) : -1n;
}

export class ThrownOutOfRange implements Value {
  constructor(readonly error: OutOfRange) {}
}

// From src/lint/markdown/document.rs:
// The tree is [mdast](https://github.com/syntax-tree/mdast), with the same node positions as mdast-util-from-markdown.
