"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { DEFAULT_TAG_DEFINITION, Display, type TagDefinition } from "./data.ts";
import { Span } from "./lexer.ts";
import type { Tree } from "./utilities.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

export const enum Kind {
  Root,
  FrontMatter,
  Element,
  Text,
  Cdata,
  Comment,
  DocType,
  IeConditionalComment,
  IeConditionalStartComment,
  IeConditionalEndComment,
  Interpolation,
  AngularControlFlowBlock,
  AngularControlFlowBlockParameters,
  AngularControlFlowBlockParameter,
  AngularLetDeclaration,
  AngularIcuExpression,
  AngularIcuCase,
}

type Flags = u32;

/** Used as an `Id` when there's no such node. */
export const NONE: u32 = 0xffffffff;

export class Node implements Value {
  constructor(
    public kind: Kind,
    public cssDisplay: Display,
    public flags: Flags,
    public parent: u32,
    public prev: u32,
    public next: u32,
    /** `$children`: the `children`, the `cases` of an ICU expression, the `expression` of an ICU case. */
    public firstChild: u32,
    public lastChild: u32,
    /** Block: its parameters. */
    public parameters: u32,
    /** `sourceSpan` */
    public span: Span,
    public startSpan: Span,
    public endSpan: Span,
    /** Declaration: the span of the value. */
    public nameSpan: Span,
    /** A range of `Tree.attrs`. */
    public attrs: [u32, u32],
    /** A range of `Tree.startTagComments`. */
    public startTagComments: [u32, u32],
    /** The name of an element or a block, the `id` of a declaration, or the `type` of an ICU expression. */
    public name: Cow<Bytes, Pinned<Buf>>,
    /** Empty if there's none. */
    public namespace: Bytes,
    /**
     * The `switchValue` of an ICU expression, the `expression` of a block parameter, or the `condition` of a
     * conditional comment or of an element that one has been merged into.
     */
    public value: Cow<Bytes, Pinned<Buf>>,
    public tagDefinition: Pinned<TagDefinition>,
  ) {}

  moved(): Node {
    return new Node(
      this.kind,
      this.cssDisplay,
      this.flags,
      this.parent,
      this.prev,
      this.next,
      this.firstChild,
      this.lastChild,
      this.parameters,
      this.span,
      this.startSpan,
      this.endSpan,
      this.nameSpan,
      this.attrs,
      this.startTagComments,
      this.name,
      this.namespace,
      this.value,
      this.tagDefinition,
    );
  }

  become(this: Pinned<Node>, other: Node): void {
    this.kind = other.kind;
    this.cssDisplay = other.cssDisplay;
    this.flags = other.flags;
    this.parent = other.parent;
    this.prev = other.prev;
    this.next = other.next;
    this.firstChild = other.firstChild;
    this.lastChild = other.lastChild;
    this.parameters = other.parameters;
    this.span = other.span;
    this.startSpan = other.startSpan;
    this.endSpan = other.endSpan;
    this.nameSpan = other.nameSpan;
    this.attrs = other.attrs;
    this.startTagComments = other.startTagComments;
    this.name = other.name;
    this.namespace = other.namespace;
    this.value = other.value;
    this.tagDefinition = other.tagDefinition;
  }

  static new(kind: Kind, span: Span): Node {
    "use inline";
    return new Node(
      kind,
      /* cssDisplay */ Display.Inline,
      /* flags */ 0,
      /* parent */ NONE,
      /* prev */ NONE,
      /* next */ NONE,
      /* firstChild */ NONE,
      /* lastChild */ NONE,
      /* parameters */ NONE,
      span,
      /* startSpan */ Span.default(),
      /* endSpan */ Span.default(),
      /* nameSpan */ Span.default(),
      /* attrs */ [0, 0],
      /* startTagComments */ [0, 0],
      /* name */ { kind: CowKind.Borrowed, value: NOTHING },
      /* namespace */ NOTHING,
      { kind: CowKind.Borrowed, value: NOTHING },
      DEFAULT_TAG_DEFINITION,
    );
  }

  static text(value: Cow<Bytes, Pinned<Buf>>, span: Span): Node {
    const base = pinned(Node.new(Kind.Text, span));
    return new Node(
      base.kind,
      base.cssDisplay,
      base.flags,
      base.parent,
      base.prev,
      base.next,
      base.firstChild,
      base.lastChild,
      base.parameters,
      base.span,
      base.startSpan,
      base.endSpan,
      base.nameSpan,
      base.attrs,
      base.startTagComments,
      base.name,
      base.namespace,
      value,
      base.tagDefinition,
    );
  }

  has(this: Pinned<Node>, flags: Flags): boolean {
    "use inline";
    return (this.flags & flags) >>> 0 === flags;
  }

  getStartSpan(this: Pinned<Node>): Span | null {
    return this.has(FLAGS_HAS_START_SPAN) ? this.startSpan : null;
  }

  getEndSpan(this: Pinned<Node>): Span | null {
    return this.has(FLAGS_HAS_END_SPAN) ? this.endSpan : null;
  }

  setStartSpan(this: Pinned<Node>, span: Span): void {
    "use inline";
    this.startSpan = span;
    this.flags = (this.flags | FLAGS_HAS_START_SPAN) >>> 0;
  }

  setEndSpan(this: Pinned<Node>, span: Span | null): void {
    "use inline";
    this.endSpan = span ?? Span.default();
    if (span !== null) this.flags = (this.flags | FLAGS_HAS_END_SPAN) >>> 0;
    else this.flags = (this.flags & ~FLAGS_HAS_END_SPAN) >>> 0;
  }

  /** True if it has a `children` property. */
  hasChildrenProperty(this: Pinned<Node>): boolean {
    "use inline";
    switch (this.kind) {
      case Kind.Root:
      case Kind.Element:
      case Kind.IeConditionalComment:
      case Kind.Interpolation:
      case Kind.AngularControlFlowBlock:
      case Kind.AngularControlFlowBlockParameters:
        return true;
      default:
        return false;
    }
  }

  isFullName(this: Pinned<Node>, name: Bytes): boolean {
    return isFullName(this.namespace, cowDeref_U8s(this.name), name);
  }

  /** `rawName`, in two parts: the namespace, if it's written in the source, and the name. */
  rawName(this: Pinned<Node>): [Bytes, Bytes] {
    return [this.has(FLAGS_HAS_EXPLICIT_NAMESPACE) ? this.namespace : NOTHING, cowDeref_U8s(this.name)];
  }

  hasAttrs(this: Pinned<Node>): boolean {
    return this.attrs[0] < this.attrs[1];
  }

  hasStartTagComments(this: Pinned<Node>): boolean {
    return this.startTagComments[0] < this.startTagComments[1];
  }
}

export class Attribute implements Value {
  constructor(
    public span: Span,
    public nameSpan: Span,
    /** Includes the quotes. */
    public valueSpan: Span | null,
    public name: Cow<Bytes, Pinned<Buf>>,
    /** Empty if there's none. */
    public namespace: Bytes,
    public hasExplicitNamespace: boolean,
    public value: Bytes | null,
  ) {}

  moved(): Attribute {
    return new Attribute(this.span, this.nameSpan, this.valueSpan, this.name, this.namespace, this.hasExplicitNamespace, this.value);
  }

  become(this: Pinned<Attribute>, other: Attribute): void {
    this.span = other.span;
    this.nameSpan = other.nameSpan;
    this.valueSpan = other.valueSpan;
    this.name = other.name;
    this.namespace = other.namespace;
    this.hasExplicitNamespace = other.hasExplicitNamespace;
    this.value = other.value;
  }

  isFullName(this: Pinned<Attribute>, name: Bytes): boolean {
    return isFullName(this.namespace, cowDeref_U8s(this.name), name);
  }

  /** `fullName` */
  fullName(this: Pinned<Attribute>): Cow<Bytes, Pinned<Buf>> {
    const namespace = this.namespace;
    if (namespace.length === 0) return { kind: CowKind.Borrowed, value: cowDeref_U8s(this.name) };
    return { kind: CowKind.Owned, value: pinned(concat(namespace, letters(":"), cowDeref_U8s(this.name))) };
  }

  /** `rawName`, in two parts. */
  rawName(this: Pinned<Attribute>): [Bytes, Bytes] {
    "use inline";
    return [this.hasExplicitNamespace ? this.namespace : NOTHING, cowDeref_U8s(this.name)];
  }
}

/** A comment in a start tag. */
export class StartTagComment implements Value {
  constructor(
    readonly span: Span,
    readonly value: Bytes,
    /** It ends at the end of the line. */
    readonly isSingleLine: boolean,
  ) {}
}

/** `fullName === name` */
function isFullName(namespace: Bytes, own: Bytes, name: Bytes): boolean {
  "use inline";
  if (namespace.length === 0) return isSame(own, name);
  const rest = stripPrefixBytes(name, namespace);
  const bytes = rest !== null ? stripPrefix(rest, ":") : null;
  return bytes !== null && isSame(bytes, own);
}

export function some(id: u32): u32 | null {
  return id !== NONE ? id : null;
}

/** Iterates over a node's children in order. */
export class Children implements Value {
  constructor(
    public tree: Pinned<Tree>,
    public next: u32,
  ) {}

  iteratorNext(this: Pinned<Children>): u32 | null {
    "use inline";
    const id = some(this.next);
    if (id === null) return null;
    this.next = this.tree.nodes.room[id].next;
    return id;
  }
}

/** Element: a conditional comment has been merged into its start tag. */
export const FLAGS_HAS_CONDITION: Flags = 1 << 14;

export const FLAGS_HAS_DANGLING_SPACES: Flags = 1 << 6;
export const FLAGS_HAS_END_SPAN: Flags = 1 << 1;
export const FLAGS_HAS_EXPLICIT_NAMESPACE: Flags = 1 << 2;
export const FLAGS_HAS_HTM_COMPONENT_CLOSING_TAG: Flags = 1 << 13;
export const FLAGS_HAS_LEADING_SPACES: Flags = 1 << 4;
const FLAGS_HAS_START_SPAN: Flags = 1;
export const FLAGS_HAS_TRAILING_SPACES: Flags = 1 << 5;

/** Conditional comment: its contents could be parsed. */
export const FLAGS_IS_COMPLETE: Flags = 1 << 3;

export const FLAGS_IS_DANGLING_SPACE_SENSITIVE: Flags = 1 << 11;
export const FLAGS_IS_INDENTATION_SENSITIVE: Flags = 1 << 8;

/** Set on an element in a Vue file that has `v-pre` or an ancestor with `v-pre`. */
export const FLAGS_IS_IN_V_PRE: Flags = 1 << 16;

export const FLAGS_IS_LEADING_SPACE_SENSITIVE: Flags = 1 << 9;
export const FLAGS_IS_SELF_CLOSING: Flags = 1 << 12;
export const FLAGS_IS_TRAILING_SPACE_SENSITIVE: Flags = 1 << 10;
export const FLAGS_IS_WHITESPACE_SENSITIVE: Flags = 1 << 7;

/** `shouldPreserveContent` */
export const FLAGS_PRESERVES_CONTENT: Flags = 1 << 15;
