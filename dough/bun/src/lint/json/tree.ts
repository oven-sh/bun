"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";
import type { Tree } from "./parse.ts";
import { tree } from "../languages.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";

export const enum NodeKind {
  Object,
  Array,
  String,
  Number,
  Boolean,
  Null,
  /** An unquoted key. */
  Identifier,
  NaN,
  Infinity,
}

export class Entry implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** The index of the first node after this one and its descendants. */
    readonly next: u32,
    readonly kind: NodeKind,
  ) {}

  withEnd(value: u32): Entry {
    "use inline";
    return new Entry(this.start, /* end */ value, this.next, this.kind);
  }

  withNext(value: u32): Entry {
    "use inline";
    return new Entry(this.start, this.end, /* next */ value, this.kind);
  }
}

/** A tree and its source text. */
export class Document implements Value {
  constructor(
    readonly tree: Pinned<Tree>,
    readonly text: Bytes,
  ) {}

  /** Returns `null` if the file isn't JSON. */
  static of(file: File): Document | null {
    "use inline";
    const fileTree = tree(file);
    if (fileTree === null) return null;
    return new Document(fileTree, file.hir.text);
  }

  node(index: u32): Node | null {
    "use inline";
    if (index >= this.tree.nodes.length) return null;
    const entry = this.tree.nodes.room[index];
    return new Node(this, index, entry);
  }

  body(): Node | null {
    "use inline";
    return this.node(0);
  }

  /** In source order. */
  comments(): Lasting<Span[]> {
    return this.tree.comments.all();
  }
}

export class Node implements Value {
  constructor(
    readonly document: Document,
    readonly index: u32,
    readonly entry: Entry,
  ) {}

  /** `sourceCode.getText(node)` */
  text(): Bytes {
    const text = this.document.text;
    const [from, to]: [usize, usize] = this.span().range();
    return from <= to && to <= text.length ? cut(text, from, to) : NOTHING;
  }

  /** The source text, without the quotes if it's a string. */
  unquotedText(): Bytes {
    "use inline";
    const kind = this.entry.kind;
    const text = this.text();
    if (kind === NodeKind.String && text.length >= 2) {
      const inner = cut(text, 1, text.length - 1);
      return inner;
    }
    return text;
  }

  /** The unescaped value of a key. A string that's a value is only unescaped if it contains a lone surrogate. */
  value(): Bytes {
    const tree = this.document.tree;
    const found = searchBy(tree.unescaped.all(), x => {
      return orderOf(x[0], this.index);
    });
    const result = found instanceof ThrownUsize ? null : found;
    const span = result !== null ? (result < tree.unescaped.length ? tree.unescaped.room[result] : null) : null;
    if (span !== null) {
      const span2 = span[1];
      const [from, to]: [usize, usize] = span2.range();
      return from <= to && to <= tree.texts.length ? cut(tree.texts.room, from, to) : NOTHING;
    }
    return this.unquotedText();
  }

  span(): Span {
    return Span.new(this.entry.start, this.entry.end);
  }
}

export class Member implements Value {
  unused: u8 = 0;

  constructor(
    /** A `String` or an `Identifier`. */
    readonly name: Node,
    readonly value: Node,
  ) {}

  /** The key's source text, without its quotes. */
  rawKey(this: Pinned<Member>): Bytes {
    return this.name.unquotedText();
  }

  /** The key with its escape sequences resolved. */
  key(this: Pinned<Member>): Bytes {
    return this.name.value();
  }

  span(this: Pinned<Member>): Span {
    "use inline";
    return this.name.span().to(this.value.span());
  }
}
