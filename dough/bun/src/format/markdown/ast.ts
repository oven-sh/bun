"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { type Aim, Ptr, aim, aimed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { containsChar, indexOfAny, split } from "../../bun-core/string/immutable.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import type { Token } from "./preprocess.ts";

class ToThirdOfNode extends Ptr<Str> {
  constructor(private readonly it: Pinned<Node>) {
    super();
  }

  get(): Str {
    return this.it.third;
  }

  set(x: Str): void {
    this.it.third = x;
  }
}

class ToValueOfNode extends Ptr<Str> {
  constructor(private readonly it: Pinned<Node>) {
    super();
  }

  get(): Str {
    return this.it.value;
  }

  set(x: Str): void {
    this.it.value = x;
  }
}

export const enum Kind {
  Root,
  FrontMatter,
  Paragraph,
  Heading,
  ThematicBreak,
  Blockquote,
  List,
  ListItem,
  Html,
  Code,
  Definition,
  FootnoteDefinition,
  /** For oxfmt: the content between `:::name`, which is its `value`, and `:::`, which is `second`. */
  Directive,
  Table,
  TableRow,
  TableCell,
  Math,
  LiquidNode,
  Text,
  Emphasis,
  Strong,
  Delete,
  InlineCode,
  Break,
  Link,
  Image,
  LinkReference,
  ImageReference,
  FootnoteReference,
  InlineMath,
  WikiLink,
  /** MDX: `import ..`, `export ..`, HTML that isn't a comment, `{/* .. * /}`. */
  Import,
  Export,
  Jsx,
  EsComment,
  /** The result of Prettier's `splitText` on a `Text`: words and whitespace, which aren't nodes here. */
  Sentence,
}

export const NONE: u32 = 0xffffffff;

/** A string: a range of the text, or of `Tree.strings`. */
export class Str implements Value {
  constructor(
    readonly start: u32,
    /** The highest bit means it's a range of `Tree.strings`. The bit below it means there's no string: `null`. */
    readonly len: u32,
  ) {}

  /** The text from `start` to `end`. */
  static source(start: u32, end: u32): Str {
    "use inline";
    return new Str(start, Math.max(end - start, 0) & ~(STR_OWNED | STR_NULL));
  }

  isNull(): boolean {
    return (this.len & STR_NULL) !== 0;
  }

  /** The substring from `start` to `end`. */
  slice(start: usize, end: usize): Str {
    "use inline";
    return new Str((this.start + (start >>> 0)) >>> 0, (Math.max(end - start, 0) | (this.len & STR_OWNED)) >>> 0);
  }
}

const STR_OWNED: u32 = (1 << 31) >>> 0;
const STR_NULL: u32 = 1 << 30;
export const STR_EMPTY: Str = new Str(0, 0);
export const STR_NO: Str = new Str(0, STR_NULL);

export const enum ReferenceType {
  Shortcut,
  Collapsed,
  Full,
}

export const enum Align {
  None,
  Left,
  Center,
  Right,
}

export class Node implements Value {
  constructor(
    public kind: Kind,
    /** A list's or item's `spread`, a list's `ordered`. */
    public spread: boolean,
    public ordered: boolean,
    /** A list's `isAligned`. */
    public isAligned: boolean,
    /** An item's `checked`: 0 is `null`, 1 `false`, 2 `true`. */
    public checked: u8,
    public referenceType: ReferenceType,
    /**
     * For oxfmt: 1 for HTML that ends at a specific text (`-->`, `</script>` ..), 1 for indented code.
     * A heading's `depth`, an ordered list's `start`, a table's column count (the columns are at
     * `Tree::aligns[first_align..]`), a sentence's token count (the tokens are at `Tree::tokens[first_align..]`). For
     * a list: how many lists of its kind are right before it.
     */
    public number: u32,
    public firstAlign: u32,
    public start: u32,
    public end: u32,
    public parent: u32,
    public previous: u32,
    public next: u32,
    public firstChild: u32,
    public lastChild: u32,
    /** `value`, `url`, or a reference's `label`. */
    public value: Str,
    /** `lang`, `title`, or a definition's `label`. */
    public second: Str,
    /** `meta`, `alt`, or a definition's `url`. See the accessors. */
    public third: Str,
    /** `identifier` */
    public identifier: Str,
  ) {}

  moved(): Node {
    return new Node(
      this.kind,
      this.spread,
      this.ordered,
      this.isAligned,
      this.checked,
      this.referenceType,
      this.number,
      this.firstAlign,
      this.start,
      this.end,
      this.parent,
      this.previous,
      this.next,
      this.firstChild,
      this.lastChild,
      this.value,
      this.second,
      this.third,
      this.identifier,
    );
  }

  become(this: Pinned<Node>, other: Node): void {
    this.kind = other.kind;
    this.spread = other.spread;
    this.ordered = other.ordered;
    this.isAligned = other.isAligned;
    this.checked = other.checked;
    this.referenceType = other.referenceType;
    this.number = other.number;
    this.firstAlign = other.firstAlign;
    this.start = other.start;
    this.end = other.end;
    this.parent = other.parent;
    this.previous = other.previous;
    this.next = other.next;
    this.firstChild = other.firstChild;
    this.lastChild = other.lastChild;
    this.value = other.value;
    this.second = other.second;
    this.third = other.third;
    this.identifier = other.identifier;
  }

  copy(): Node {
    return new Node(
      this.kind,
      this.spread,
      this.ordered,
      this.isAligned,
      this.checked,
      this.referenceType,
      this.number,
      this.firstAlign,
      this.start,
      this.end,
      this.parent,
      this.previous,
      this.next,
      this.firstChild,
      this.lastChild,
      this.value,
      this.second,
      this.third,
      this.identifier,
    );
  }

  static new(kind: Kind, start: u32, end: u32): Node {
    "use inline";
    return new Node(
      kind,
      /* spread */ false,
      /* ordered */ false,
      /* isAligned */ false,
      /* checked */ 0,
      ReferenceType.Shortcut,
      /* number */ 0,
      /* firstAlign */ 0,
      start,
      end,
      /* parent */ NONE,
      /* previous */ NONE,
      /* next */ NONE,
      /* firstChild */ NONE,
      /* lastChild */ NONE,
      /* value */ STR_NO,
      STR_NO,
      STR_NO,
      /* identifier */ STR_NO,
    );
  }
}

export class Tree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Records<Node>>>,
    readonly strings: Inline<Pinned<Buf>>,
    readonly aligns: Inline<Pinned<Vec<Align>>>,
    /** The words and whitespace of all sentences. */
    readonly tokens: Inline<Pinned<Vec<Token>>>,
    /** The start of each line of the text. */
    readonly lineStarts: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Tree {
    return new Tree(this.nodes.moved(), this.strings.moved(), this.aligns.moved(), this.tokens.moved(), this.lineStarts.moved());
  }

  static default(): Tree {
    "use inline";
    return new Tree(
      /* nodes */ new Records<Node>(),
      /* strings */ new Buf(),
      /* aligns */ new Vec<Align>(),
      /* tokens */ new Vec<Token>(),
      /* lineStarts */ new Vec<u32>(),
    );
  }

  clear(this: Pinned<Tree>): void {
    "use inline";
    this.nodes.length = 0;
    this.strings.length = 0;
    this.aligns.length = 0;
    this.tokens.length = 0;
    this.lineStarts.length = 0;
  }

  /** Adds a node with no parent yet. */
  add(this: Pinned<Tree>, kind: Kind, start: u32, end: u32): u32 {
    this.nodes.push(Node.new(kind, start, end));
    return this.nodes.length - 1;
  }

  get(this: Pinned<Tree>, id: u32): Pinned<Node> | null {
    "use inline";
    return id < this.nodes.length ? this.nodes.room[id] : null;
  }

  getMut(this: Pinned<Tree>, id: u32): Pinned<Node> | null {
    "use inline";
    return id < this.nodes.length ? this.nodes.room[id] : null;
  }

  kind(this: Pinned<Tree>, id: u32): Kind | null {
    "use inline";
    const node = this.get(id);
    return node !== null ? node.kind : null;
  }

  /** Makes `child` the last child of `parent`. */
  append(this: Pinned<Tree>, parent: u32, child: u32): void {
    const node2 = this.get(parent);
    if (node2 === null) return;
    const last = node2.lastChild;
    const node = this.getMut(child);
    if (node !== null) {
      node.parent = parent;
      node.previous = last;
      node.next = NONE;
    }
    const lastMut = this.getMut(last);
    if (lastMut !== null) {
      lastMut.next = child;
    } else {
      const parent2 = this.getMut(parent);
      if (parent2 !== null) parent2.firstChild = child;
    }
    const parent2 = this.getMut(parent);
    if (parent2 !== null) parent2.lastChild = child;
  }

  /** Makes `child` the first child of `parent`. */
  prepend(this: Pinned<Tree>, parent: u32, child: u32): void {
    const node2 = this.get(parent);
    if (node2 === null) return;
    const first = node2.firstChild;
    const node = this.getMut(child);
    if (node !== null) {
      node.parent = parent;
      node.previous = NONE;
      node.next = first;
    }
    const firstMut = this.getMut(first);
    if (firstMut !== null) {
      firstMut.previous = child;
    } else {
      const parent2 = this.getMut(parent);
      if (parent2 !== null) parent2.lastChild = child;
    }
    const parent2 = this.getMut(parent);
    if (parent2 !== null) parent2.firstChild = child;
  }

  /** Removes `child` from its parent. */
  detach(this: Pinned<Tree>, child: u32): void {
    const node = this.get(child);
    if (node === null) return;
    const { parent, previous, next } = node;
    const previous2 = this.getMut(previous);
    if (previous2 !== null) {
      previous2.next = next;
    } else {
      const parent2 = this.getMut(parent);
      if (parent2 !== null) parent2.firstChild = next;
    }
    const nextMut = this.getMut(next);
    if (nextMut !== null) {
      nextMut.previous = previous;
    } else {
      const parent2 = this.getMut(parent);
      if (parent2 !== null) parent2.lastChild = previous;
    }
    const child2 = this.getMut(child);
    if (child2 !== null) {
      child2.parent = NONE;
      child2.previous = NONE;
      child2.next = NONE;
    }
  }

  children(this: Pinned<Tree>, id: u32): Children {
    "use inline";
    const node = this.get(id);
    return new Children(this, node !== null ? node.firstChild : NONE);
  }

  /** A string whose value differs from the source text: whatever `write` appends. */
  owned(this: Pinned<Tree>, write: (a: Pinned<Buf>) => void): Str {
    "use inline";
    const start = this.strings.length;
    write(this.strings);
    return new Str(start >>> 0, (((this.strings.length - start) & ~(STR_OWNED | STR_NULL)) | STR_OWNED) >>> 0);
  }

  /** `text` is the text the tree was parsed from. A `null` string is empty. */
  str(this: Pinned<Tree>, text: Bytes, string_: Str): Bytes {
    if (string_.isNull()) return OF_TEXT_TABLE;
    const from = (string_.len & STR_OWNED) !== 0 ? this.strings.bytes() : text;
    const start = string_.start;
    const len = string_.len & ~STR_OWNED;
    const to = start + len;
    return start <= to && to <= from.length ? cut(from, start, to) : NOTHING;
  }

  /**
   * Remaps every offset into the text with `map`: node spans, strings that are ranges of the text, and line starts.
   * `copy(start, end, out)` gets the old range of each such string. If the text doesn't have the same bytes at the
   * new offsets, it appends the string to `out` and returns true.
   */
  mapOffsets(this: Pinned<Tree>, map: (a: u32) => u32, copy_: (a: u32, b: u32, c: Pinned<Buf>) => boolean): void {
    const strings = this.strings;
    const string_ = (it: Ref<Str>): void => {
      if ((it.value.len & (STR_OWNED | STR_NULL)) !== 0) return;
      const copiedFrom = strings.length;
      const x = copy_(it.value.start, (it.value.start + it.value.len) >>> 0, strings);
      it.value = x
        ? new Str(copiedFrom >>> 0, ((strings.length - copiedFrom) | STR_OWNED) >>> 0)
        : Str.source(map(it.value.start), map((it.value.start + it.value.len) >>> 0));
    };
    for (const node of this.nodes.all()) {
      const next = map(node.start);
      const next2 = map(node.end);
      node.start = next;
      node.end = next2;
      const ref = new Ref<Str>(node.value);
      string_(ref);
      node.value = ref.value;
      const ref2 = new Ref<Str>(node.second);
      string_(ref2);
      node.second = ref2.value;
      const ref3 = new Ref<Str>(node.third);
      string_(ref3);
      node.third = ref3.value;
      const ref4 = new Ref<Str>(node.identifier);
      string_(ref4);
      node.identifier = ref4.value;
    }
    const all = this.lineStarts.all();
    for (let i = 0; i < all.length; i++) {
      const next = map(all[i]);
      all[i] = next;
    }
  }

  /**
   * For a tree that was parsed from a copy of `text` in which every line break is `\n`, after `Tree.mapOffsets`. Puts
   * the line breaks of `text` back into the strings that were copied: the `value` of HTML and text nodes, and the label
   * of a definition. In those, the nth line break of the string is the nth line break of the node, unless one was
   * written as `&#10;`.
   */
  restoreLineBreaks(this: Pinned<Tree>, text: Bytes): void {
    for (const node of this.nodes.all()) {
      const kind = node.kind;
      let string_: Aim<Str>;
      if (kind === Kind.Html || kind === Kind.Text) string_ = new ToValueOfNode(node);
      else if (kind === Kind.Definition) string_ = new ToThirdOfNode(node);
      else continue;
      let source: Bytes = node.start <= node.end && node.end <= text.length ? cut(text, node.start, node.end) : NOTHING;
      if ((aimed<Str>(string_).len & STR_OWNED) === 0 || !containsChar(source, 13)) continue;
      const start = aimed<Str>(string_).start;
      const len = aimed<Str>(string_).len & ~STR_OWNED;
      const to = start + len;
      const copied = start <= to && to <= this.strings.length ? cut(this.strings.room, start, to) : NOTHING;
      if (!containsChar(copied, 10)) continue;
      const copied2 = pinned(Buf.of(copied));
      const restoredFrom = this.strings.length;
      const iterator = split(copied2.bytes(), letters("\n"));
      let count = 0;
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        const i = count++;
        if (i > 0) {
          const at = indexOfAny(source, letters("\r\n")) ?? source.length;
          const x = cut(source, at);
          const len = x.length >= 2 && x[0] === 13 && x[1] === 10 ? 2 : x.length === 0 ? 0 : 1;
          this.strings.add(len === 0 ? letters("\n") : cut(source, at, at + len));
          source = cut(source, at + len);
        }
        this.strings.add(line);
      }
      aim<Str>(string_, new Str(restoredFrom >>> 0, ((this.strings.length - restoredFrom) | STR_OWNED) >>> 0));
    }
  }

  /** The column alignments of the table `node`. */
  withAligns(this: Pinned<Tree>, node: Pinned<Node>): Lasting<Align[]> {
    "use inline";
    const first = node.firstAlign;
    const to = first + node.number;
    return first <= to && to <= this.aligns.length ? subarray(this.aligns.room, first, to) : [];
  }

  /** The offset of the start of each line. */
  getLineStarts(this: Pinned<Tree>): Lasting<u32[]> {
    return this.lineStarts.all();
  }

  /** The 1-based number of the line that `offset` is on. */
  line(this: Pinned<Tree>, offset: u32): u32 {
    "use inline";
    return (
      Math.max(
        partitionPoint(this.lineStarts.room, 0, this.lineStarts.length, given => given <= offset),
        1,
      ) >>> 0
    );
  }

  /** The start of the line that `offset` is on. */
  lineStart(this: Pinned<Tree>, offset: u32): u32 {
    const at = this.line(offset) - 1;
    return at < this.lineStarts.length ? this.lineStarts.room[at] : 0;
  }
}

export class Children implements Value {
  constructor(
    public tree: Pinned<Tree>,
    public next: u32,
  ) {}

  iteratorNext(this: Pinned<Children>): u32 | null {
    const id = this.next;
    const node = this.tree.get(id);
    if (node === null) return null;
    this.next = node.next;
    return id;
  }
}

export class ThrownStr {
  constructor(readonly error: string) {}
}

// From src/format/markdown/ast.rs:
// A Markdown text's syntax tree: [mdast](https://github.com/syntax-tree/mdast) as mdast-util-from-markdown builds it,
// with the nodes that Prettier's extensions add.
