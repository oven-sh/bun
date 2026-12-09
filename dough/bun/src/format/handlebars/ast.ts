"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";

export function withChildrenOfKind(kind: HandlebarsAstKind, value: Range): HandlebarsAstKind {
  switch (kind.kind) {
    case HandlebarsAstKindKind.Element:
      return {
        kind: HandlebarsAstKindKind.Element,
        tag: kind.tag,
        attributes: kind.attributes,
        blockParams: kind.blockParams,
        children: value,
        isSelfClosing: kind.isSelfClosing,
      };
    default:
      unreachable();
  }
}

export function withInverseOfKind(kind: HandlebarsAstKind, value: u32): HandlebarsAstKind {
  switch (kind.kind) {
    case HandlebarsAstKindKind.BlockStatement:
      return { kind: HandlebarsAstKindKind.BlockStatement, call: kind.call, program: kind.program, inverse: value, strip: kind.strip };
    default:
      unreachable();
  }
}

export function withProgramOfKind(kind: HandlebarsAstKind, value: u32): HandlebarsAstKind {
  switch (kind.kind) {
    case HandlebarsAstKindKind.BlockStatement:
      return { kind: HandlebarsAstKindKind.BlockStatement, call: kind.call, program: value, inverse: kind.inverse, strip: kind.strip };
    default:
      unreachable();
  }
}

export function withStripOfKind(kind: HandlebarsAstKind, value: u8): HandlebarsAstKind {
  switch (kind.kind) {
    case HandlebarsAstKindKind.BlockStatement:
      return { kind: HandlebarsAstKindKind.BlockStatement, call: kind.call, program: kind.program, inverse: kind.inverse, strip: value };
    case HandlebarsAstKindKind.Mustache:
      return { kind: HandlebarsAstKindKind.Mustache, call: kind.call, isTrusting: kind.isTrusting, strip: value };
    default:
      unreachable();
  }
}

/** The node that represents `undefined`. It prints nothing. */
export const AST_NOTHING: u32 = 0;

/** A range of bytes in the template, or in `Tree.owned` for text that isn't a substring of the template. */
export class Text implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  withLen(value: u32): Text {
    "use inline";
    return new Text(this.start, value);
  }

  static default(): Text {
    return new Text(0, 0);
  }

  static source(start: usize, end: usize): Text {
    return new Text(start >>> 0, Math.max(end - start, 0) >>> 0);
  }

  isEmpty(): boolean {
    return this.len === 0;
  }

  /** Without the first and the last byte. */
  withoutEnds(): Text {
    return new Text((this.start + 1) >>> 0, Math.max(this.len - 2, 0));
  }

  isOwned(): boolean {
    return (this.start & OWNED) !== 0;
  }

  range(): [usize, usize] {
    "use inline";
    const start = this.start & ~OWNED;
    return [start, start + this.len];
  }
}

const OWNED: u32 = (1 << 31) >>> 0;
export const TEXT_EMPTY: Text = new Text(0, 0);

/** A range of `Tree.lists` or `Tree.names`. */
export class Range implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  static default(): Range {
    return new Range(0, 0);
  }

  isEmpty(): boolean {
    return this.len === 0;
  }
}

/** `path`, `params` and the pairs of `hash`. */
export class Call implements Value {
  constructor(
    readonly path: u32,
    readonly params: Range,
    readonly pairs: Range,
  ) {}

  withParams(value: Range): Call {
    "use inline";
    return new Call(this.path, value, this.pairs);
  }

  withPairs(value: Range): Call {
    "use inline";
    return new Call(this.path, this.params, value);
  }
}

export const enum Head {
  This,
  At,
  Var,
}

/** `strip.open` of a mustache, `openStrip.open` of a block. */
export const OPEN_OPEN: u8 = 1;

export const OPEN_CLOSE: u8 = 1 << 1;
export const INVERSE_OPEN: u8 = 1 << 2;
export const INVERSE_CLOSE: u8 = 1 << 3;
export const CLOSE_OPEN: u8 = 1 << 4;
export const CLOSE_CLOSE: u8 = 1 << 5;

/** Block: it's written as `{{else a}}`. */
export const CHAINED: u8 = 1 << 6;

export const enum HandlebarsAstKindKind {
  Nothing,
  FrontMatter,
  Template,
  Block,
  Element,
  BlockStatement,
  Mustache,
  ElementModifier,
  SubExpression,
  Attr,
  Concat,
  HashPair,
  Text,
  MustacheComment,
  Comment,
  /** `<!DOCTYPE html>`, which `@glimmer/syntax` has no node for. */
  Doctype,
  Path,
  String,
  /** The number's source text. */
  Number,
  Boolean,
  Undefined,
  Null,
}
export type HandlebarsAstKind =
  | { readonly kind: HandlebarsAstKindKind.Nothing }
  | { readonly kind: HandlebarsAstKindKind.FrontMatter }
  | { readonly kind: HandlebarsAstKindKind.Template; readonly body: Range }
  | { readonly kind: HandlebarsAstKindKind.Block; readonly body: Range; readonly blockParams: Range }
  | {
      readonly kind: HandlebarsAstKindKind.Element;
      readonly tag: Text;
      readonly attributes: Range;
      readonly blockParams: Range;
      readonly children: Range;
      readonly isSelfClosing: boolean;
    }
  | {
      readonly kind: HandlebarsAstKindKind.BlockStatement;
      readonly call: Call;
      readonly program: u32;
      readonly inverse: u32;
      readonly strip: u8;
    }
  | { readonly kind: HandlebarsAstKindKind.Mustache; readonly call: Call; readonly isTrusting: boolean; readonly strip: u8 }
  | { readonly kind: HandlebarsAstKindKind.ElementModifier; readonly call: Call }
  | { readonly kind: HandlebarsAstKindKind.SubExpression; readonly call: Call }
  | { readonly kind: HandlebarsAstKindKind.Attr; readonly name: Text; readonly value: u32 }
  | { readonly kind: HandlebarsAstKindKind.Concat; readonly parts: Range }
  | { readonly kind: HandlebarsAstKindKind.HashPair; readonly key: Text; readonly value: u32 }
  | { readonly kind: HandlebarsAstKindKind.Text; readonly chars: Text }
  | { readonly kind: HandlebarsAstKindKind.MustacheComment; readonly value: Text }
  | { readonly kind: HandlebarsAstKindKind.Comment; readonly value: Text }
  | { readonly kind: HandlebarsAstKindKind.Doctype }
  | { readonly kind: HandlebarsAstKindKind.Path; readonly head: Head; readonly name: Text; readonly tail: Range }
  | { readonly kind: HandlebarsAstKindKind.String; readonly value: Text }
  | { readonly kind: HandlebarsAstKindKind.Number; readonly token: Text }
  | { readonly kind: HandlebarsAstKindKind.Boolean; readonly value: boolean }
  | { readonly kind: HandlebarsAstKindKind.Undefined }
  | { readonly kind: HandlebarsAstKindKind.Null };

export class Node implements Value {
  constructor(
    readonly kind: HandlebarsAstKind,
    /** `loc.start.offset` and `loc.end.offset`, in bytes. */
    readonly start: u32,
    readonly end: u32,
    /**
     * `kind` doesn't capture everything in the template from `start` to `end`, because the parsers dropped or changed
     * something. So that text is printed verbatim, as with `prettier-ignore`.
     */
    readonly isVerbatim: boolean,
  ) {}

  withKind(value: HandlebarsAstKind): Node {
    "use inline";
    return new Node(/* kind */ value, this.start, this.end, this.isVerbatim);
  }

  withStart(value: u32): Node {
    "use inline";
    return new Node(this.kind, /* start */ value, this.end, this.isVerbatim);
  }

  withEnd(value: u32): Node {
    "use inline";
    return new Node(this.kind, this.start, /* end */ value, this.isVerbatim);
  }

  withIsVerbatim(value: boolean): Node {
    "use inline";
    return new Node(this.kind, this.start, this.end, /* isVerbatim */ value);
  }
}

const NO_NODE: Node = new Node({ kind: HandlebarsAstKindKind.Nothing }, /* start */ 0, /* end */ 0, /* isVerbatim */ false);

export class Tree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Vec<Node>>>,
    readonly lists: Inline<Pinned<Vec<u32>>>,
    /** The tails of paths, and block parameters. */
    readonly names: Inline<Pinned<Vec<Text>>>,
    readonly owned: Inline<Pinned<Buf>>,
    /** The parsers dropped something that isn't inside any node. So the whole template is printed verbatim. */
    public hasLostText: boolean,
  ) {}

  moved(): Tree {
    return new Tree(this.nodes.moved(), this.lists.moved(), this.names.moved(), this.owned.moved(), this.hasLostText);
  }

  static default(): Tree {
    const tree = pinned(
      new Tree(
        /* nodes */ new Vec<Node>(),
        /* lists */ new Vec<u32>(),
        /* names */ new Vec<Text>(),
        /* owned */ new Buf(),
        /* hasLostText */ false,
      ),
    );
    tree.clear();
    return tree.moved();
  }

  clear(this: Pinned<Tree>): void {
    "use inline";
    this.nodes.length = 0;
    this.nodes.push(NO_NODE);
    this.lists.length = 0;
    this.names.length = 0;
    this.owned.length = 0;
    this.hasLostText = false;
  }

  add(this: Pinned<Tree>, kind: HandlebarsAstKind, start: usize, end: usize): u32 {
    this.nodes.push(new Node(kind, start >>> 0, end >>> 0, /* isVerbatim */ false));
    return this.nodes.length - 1;
  }

  node(this: Pinned<Tree>, id: u32): Node {
    "use inline";
    return id < this.nodes.length ? this.nodes.room[id] : NO_NODE;
  }

  /** See `Node.isVerbatim`. */
  keepVerbatim(this: Pinned<Tree>, id: u32): void {
    "use inline";
    if (id < this.nodes.length) this.nodes.room[id] = this.nodes.room[id].withIsVerbatim(true);
  }

  kind(this: Pinned<Tree>, id: u32): HandlebarsAstKind {
    return this.node(id).kind;
  }

  list(this: Pinned<Tree>, range: Range): Lasting<u32[]> {
    "use inline";
    const to = (range.start + range.len) >>> 0;
    return range.start <= to && to <= this.lists.length ? subarray(this.lists.room, range.start, to) : [];
  }

  withNames(this: Pinned<Tree>, range: Range): Lasting<Text[]> {
    "use inline";
    const to = (range.start + range.len) >>> 0;
    return range.start <= to && to <= this.names.length ? subarray(this.names.room, range.start, to) : [];
  }

  addList(this: Pinned<Tree>, nodes: Lasting<u32[]>): Range {
    "use inline";
    const start = this.lists.length;
    this.lists.add(nodes);
    return new Range(start, nodes.length);
  }

  addNames(this: Pinned<Tree>, names: Lasting<Text[]>): Range {
    "use inline";
    const start = this.names.length;
    this.names.add(names);
    return new Range(start, names.length);
  }

  /** `source` is the template. */
  text(this: Pinned<Tree>, source: Bytes, text: Text): Bytes {
    const bytes = text.isOwned() ? this.owned.bytes() : source;
    const [from, to]: [usize, usize] = text.range();
    return from <= to && to <= bytes.length ? cut(bytes, from, to) : NOTHING;
  }

  /** Returns the start of a text that's about to be written to `owned`. */
  startText(this: Pinned<Tree>): usize {
    return this.owned.length;
  }

  write(this: Pinned<Tree>, bytes: Bytes): void {
    this.owned.add(bytes);
  }

  writeText(this: Pinned<Tree>, source: Bytes, text: Text): void {
    if (text.isOwned()) {
      const range = text.range();
      this.owned.addFromWithin(range[0], range[1]);
      return;
    }
    const [from, to]: [usize, usize] = text.range();
    this.owned.add(from <= to && to <= source.length ? cut(source, from, to) : NOTHING);
  }

  /** Returns the text written since `startText` returned `start`. */
  endText(this: Pinned<Tree>, start: usize): Text {
    return new Text((start | OWNED) >>> 0, (this.owned.length - start) >>> 0);
  }

  /** Moves `text` to the end of `owned`, so that it can grow. */
  own(this: Pinned<Tree>, source: Bytes, text: Ref<Text>): void {
    if (text.value.isOwned() && text.value.range()[1] === this.owned.length) return;
    const start = this.startText();
    this.writeText(source, text.value);
    text.value = this.endText(start);
  }

  /** `text += source[start..end]`. Nothing is copied as long as `text` stays a contiguous piece of the template. */
  appendSource(this: Pinned<Tree>, source: Bytes, text: Ref<Text>, start: usize, end: usize): void {
    if (text.value.isEmpty()) {
      text.value = Text.source(start, end);
      return;
    }
    if (!text.value.isOwned() && text.value.range()[1] === start) {
      text.value = text.value.withLen((text.value.len + ((end - start) >>> 0)) >>> 0);
      return;
    }
    this.append(source, text, start <= end && end <= source.length ? cut(source, start, end) : NOTHING);
  }

  /** `text += bytes` */
  append(this: Pinned<Tree>, source: Bytes, text: Ref<Text>, bytes: Bytes): void {
    "use inline";
    this.own(source, text);
    this.owned.add(bytes);
    text.value = text.value.withLen((text.value.len + (bytes.length >>> 0)) >>> 0);
  }
}
