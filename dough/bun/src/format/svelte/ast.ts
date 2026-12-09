"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Ptr } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";

export class ToInstanceOfTree extends Ptr<u32 | null> {
  constructor(private readonly it: Pinned<Tree>) {
    super();
  }

  get(): u32 | null {
    return this.it.instance;
  }

  set(x: u32 | null): void {
    this.it.instance = x;
  }
}

export class ToModuleOfTree extends Ptr<u32 | null> {
  constructor(private readonly it: Pinned<Tree>) {
    super();
  }

  get(): u32 | null {
    return this.it.module;
  }

  set(x: u32 | null): void {
    this.it.module = x;
  }
}

function cloneValue(value: AstValue): AstValue {
  switch (value.kind) {
    case ValueKind.True:
      return { kind: ValueKind.True };
    case ValueKind.Tag:
      return { kind: ValueKind.Tag, value: value.value };
    case ValueKind.Parts:
      return { kind: ValueKind.Parts, value: pinned(value.value.clone()) };
  }
}

export function cloneKind(kind: SvelteAstKind): SvelteAstKind {
  switch (kind.kind) {
    case SvelteAstKindKind.Text: {
      const raw = kind.raw;
      const cow: Cow<Bytes, Pinned<Buf>> = raw.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: raw.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(raw.value.bytes())) };
      return { kind: SvelteAstKindKind.Text, raw: cow };
    }
    case SvelteAstKindKind.Comment:
      return { kind: SvelteAstKindKind.Comment, data: kind.data };
    case SvelteAstKindKind.Element:
      return { kind: SvelteAstKindKind.Element, value: pinned(kind.value.clone()) };
    case SvelteAstKindKind.Attribute:
      return { kind: SvelteAstKindKind.Attribute, name: kind.name, value: cloneValue(kind.value) };
    case SvelteAstKindKind.SpreadAttribute:
      return { kind: SvelteAstKindKind.SpreadAttribute, value: kind.value };
    case SvelteAstKindKind.AttachTag:
      return { kind: SvelteAstKindKind.AttachTag, value: kind.value };
    case SvelteAstKindKind.Directive:
      return {
        kind: SvelteAstKindKind.Directive,
        what: kind.what,
        name: kind.name,
        modifiers: pinned(kind.modifiers.clone()),
        expression: kind.expression,
      };
    case SvelteAstKindKind.StyleDirective:
      return {
        kind: SvelteAstKindKind.StyleDirective,
        name: kind.name,
        modifiers: pinned(kind.modifiers.clone()),
        value: cloneValue(kind.value),
      };
    case SvelteAstKindKind.ExpressionTag:
      return { kind: SvelteAstKindKind.ExpressionTag, value: kind.value };
    case SvelteAstKindKind.HtmlTag:
      return { kind: SvelteAstKindKind.HtmlTag, value: kind.value };
    case SvelteAstKindKind.RenderTag:
      return { kind: SvelteAstKindKind.RenderTag, value: kind.value };
    case SvelteAstKindKind.ConstTag:
      return { kind: SvelteAstKindKind.ConstTag, first: kind.first, second: kind.second };
    case SvelteAstKindKind.DeclarationTag:
      return { kind: SvelteAstKindKind.DeclarationTag, value: kind.value };
    case SvelteAstKindKind.DebugTag:
      return { kind: SvelteAstKindKind.DebugTag, value: pinned(kind.value.clone()) };
    case SvelteAstKindKind.IfBlock:
      return {
        kind: SvelteAstKindKind.IfBlock,
        isElseIf: kind.isElseIf,
        test: kind.test,
        consequent: kind.consequent,
        alternate: kind.alternate,
      };
    case SvelteAstKindKind.EachBlock:
      return {
        kind: SvelteAstKindKind.EachBlock,
        expression: kind.expression,
        context: kind.context,
        index: kind.index,
        key: kind.key,
        body: kind.body,
        fallback: kind.fallback,
      };
    case SvelteAstKindKind.AwaitBlock:
      return {
        kind: SvelteAstKindKind.AwaitBlock,
        expression: kind.expression,
        value: kind.value,
        error: kind.error,
        pending: kind.pending,
        then: kind.then,
        catch_: kind.catch_,
      };
    case SvelteAstKindKind.KeyBlock:
      return { kind: SvelteAstKindKind.KeyBlock, expression: kind.expression, fragment: kind.fragment };
    case SvelteAstKindKind.SnippetBlock:
      return { kind: SvelteAstKindKind.SnippetBlock, expression: kind.expression, endOfParameters: kind.endOfParameters, body: kind.body };
    case SvelteAstKindKind.Script:
      return {
        kind: SvelteAstKindKind.Script,
        isModule: kind.isModule,
        attributes: pinned(kind.attributes.clone()),
        content: kind.content,
      };
    case SvelteAstKindKind.StyleSheet:
      return { kind: SvelteAstKindKind.StyleSheet, attributes: pinned(kind.attributes.clone()), content: kind.content };
  }
}

export function withAlternateOfKind(kind: SvelteAstKind, value: u32 | null): SvelteAstKind {
  switch (kind.kind) {
    case SvelteAstKindKind.IfBlock:
      return { kind: SvelteAstKindKind.IfBlock, isElseIf: kind.isElseIf, test: kind.test, consequent: kind.consequent, alternate: value };
    default:
      unreachable();
  }
}

export function withCatch_OfKind(kind: SvelteAstKind, value: u32 | null): SvelteAstKind {
  switch (kind.kind) {
    case SvelteAstKindKind.AwaitBlock:
      return {
        kind: SvelteAstKindKind.AwaitBlock,
        expression: kind.expression,
        value: kind.value,
        error: kind.error,
        pending: kind.pending,
        then: kind.then,
        catch_: value,
      };
    default:
      unreachable();
  }
}

export function withErrorOfKind(kind: SvelteAstKind, value: Pattern | null): SvelteAstKind {
  switch (kind.kind) {
    case SvelteAstKindKind.AwaitBlock:
      return {
        kind: SvelteAstKindKind.AwaitBlock,
        expression: kind.expression,
        value: kind.value,
        error: value,
        pending: kind.pending,
        then: kind.then,
        catch_: kind.catch_,
      };
    default:
      unreachable();
  }
}

export function withFallbackOfKind(kind: SvelteAstKind, value: u32 | null): SvelteAstKind {
  switch (kind.kind) {
    case SvelteAstKindKind.EachBlock:
      return {
        kind: SvelteAstKindKind.EachBlock,
        expression: kind.expression,
        context: kind.context,
        index: kind.index,
        key: kind.key,
        body: kind.body,
        fallback: value,
      };
    default:
      unreachable();
  }
}

export function withThenOfKind(kind: SvelteAstKind, value: u32 | null): SvelteAstKind {
  switch (kind.kind) {
    case SvelteAstKindKind.AwaitBlock:
      return {
        kind: SvelteAstKindKind.AwaitBlock,
        expression: kind.expression,
        value: kind.value,
        error: kind.error,
        pending: kind.pending,
        then: value,
        catch_: kind.catch_,
      };
    default:
      unreachable();
  }
}

export function withValueOfKind(kind: SvelteAstKind, value: Pattern | null): SvelteAstKind {
  switch (kind.kind) {
    case SvelteAstKindKind.AwaitBlock:
      return {
        kind: SvelteAstKindKind.AwaitBlock,
        expression: kind.expression,
        value,
        error: kind.error,
        pending: kind.pending,
        then: kind.then,
        catch_: kind.catch_,
      };
    default:
      unreachable();
  }
}

export class Span implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}

  withEnd(value: u32): Span {
    "use inline";
    return new Span(this.start, value);
  }

  static default(): Span {
    return new Span(0, 0);
  }

  static new(start: usize, end: usize): Span {
    return new Span(start >>> 0, end >>> 0);
  }

  of(text: Bytes): Bytes {
    "use inline";
    return this.start <= this.end && this.end <= text.length ? cut(text, this.start, this.end) : NOTHING;
  }
}

/** An expression's ESTree node type. Only the types that some code checks get their own variant. */
export const enum ExpressionKind {
  Identifier,
  StringLiteral,
  /** The text of `this="a"`, which Svelte turns into a string literal. */
  Text,
  /** `null`, a number, `true`, a regular expression .. */
  OtherLiteral,
  Sequence,
  Call,
  Object,
  Other,
}

/** An expression. `span` is the node without its surrounding parentheses. */
export class Expression implements Value {
  constructor(
    readonly span: Span,
    readonly kind: ExpressionKind,
    /** Start of the first of its `leadingComments`, or of the node if it has none. */
    readonly from: u32,
    /** The node with its surrounding parentheses, plus the comments before, between and after them. */
    readonly outer: Span,
  ) {}

  withSpan(value: Span): Expression {
    "use inline";
    return new Expression(/* span */ value, this.kind, this.from, this.outer);
  }

  withOuter(value: Span): Expression {
    "use inline";
    return new Expression(this.span, this.kind, this.from, /* outer */ value);
  }

  withKind(value: ExpressionKind): Expression {
    "use inline";
    return new Expression(this.span, /* kind */ value, this.from, this.outer);
  }

  /** An expression without parentheses or comments around it. */
  static new(span: Span, kind: ExpressionKind): Expression {
    return new Expression(span, kind, /* from */ span.start, /* outer */ span);
  }
}

/** A pattern, with its type annotation. */
export class Pattern implements Value {
  constructor(
    /** Extends to the end of the annotation, unless the pattern is an identifier. */
    readonly span: Span,
    /** `typeAnnotation.typeAnnotation`, starting at the first comment after the `:`. */
    readonly annotation: Span | null,
    /** True for comments in the pattern or in the annotation. */
    readonly hasComments: boolean,
  ) {}

  /** The span including the annotation, which an identifier's `span` excludes. */
  withAnnotation(): Span {
    const annotation = this.annotation;
    return new Span(this.span.start, annotation !== null ? Math.max(annotation.end, this.span.end) : this.span.end);
  }
}

export const enum ElementKind {
  RegularElement,
  Component,
  TitleElement,
  SlotElement,
  SvelteHead,
  SvelteOptions,
  SvelteWindow,
  SvelteDocument,
  SvelteBody,
  SvelteElement,
  SvelteComponent,
  SvelteSelf,
  SvelteFragment,
  SvelteBoundary,
}

export const enum DirectiveKindTag {
  Use,
  Animate,
  Bind,
  Class,
  On,
  Let,
  /** `in:`, `out:` or `transition:`. The fields are `intro` and `outro`. */
  Transition,
}
export type DirectiveKind =
  | { readonly kind: DirectiveKindTag.Use }
  | { readonly kind: DirectiveKindTag.Animate }
  | { readonly kind: DirectiveKindTag.Bind }
  | { readonly kind: DirectiveKindTag.Class }
  | { readonly kind: DirectiveKindTag.On }
  | { readonly kind: DirectiveKindTag.Let }
  | { readonly kind: DirectiveKindTag.Transition; readonly first: boolean; readonly second: boolean };

export function directiveKindName(self: DirectiveKind): string {
  switch (self.kind) {
    case DirectiveKindTag.Use:
      return "UseDirective";
    case DirectiveKindTag.Animate:
      return "AnimateDirective";
    case DirectiveKindTag.Bind:
      return "BindDirective";
    case DirectiveKindTag.Class:
      return "ClassDirective";
    case DirectiveKindTag.On:
      return "OnDirective";
    case DirectiveKindTag.Let:
      return "LetDirective";
    case DirectiveKindTag.Transition:
      return "TransitionDirective";
  }
}

/** `attribute.value` */
export const enum ValueKind {
  True,
  /** An `ExpressionTag`. */
  Tag,
  /** `Text` and `ExpressionTag`. */
  Parts,
}
export type AstValue =
  | { readonly kind: ValueKind.True }
  | { readonly kind: ValueKind.Tag; readonly value: u32 }
  | { readonly kind: ValueKind.Parts; readonly value: Pinned<Vec<u32>> };

/** Its `Text` and `ExpressionTag` nodes. */
export function valueParts(self: AstValue): Lasting<u32[]> {
  "use inline";
  switch (self.kind) {
    case ValueKind.True:
      return [];
    case ValueKind.Tag: {
      const tag = self.value;
      return [tag];
    }
    case ValueKind.Parts:
      return self.value.all();
  }
}

export class Element implements Value {
  constructor(
    readonly kind: ElementKind,
    readonly name: Bytes,
    readonly attributes: Inline<Pinned<Vec<u32>>>,
    readonly fragment: u32,
    /** `expression` of `<svelte:component this={..}>`, `tag` of `<svelte:element this={..}>`. */
    readonly this_: Expression | null,
    /**
     * The span of the `this` attribute, if its value has several parts and `this` above is only the first:
     * `this="h{level}"`.
     */
    readonly multipartThisAttribute: Span | null,
    /** Offset of the start tag's `>` or `/>`. */
    readonly startTagEnd: u32,
  ) {}

  clone(this: Pinned<Element>): Element {
    return new Element(
      this.kind,
      this.name,
      this.attributes.clone(),
      this.fragment,
      this.this_,
      this.multipartThisAttribute,
      this.startTagEnd,
    );
  }
}

export const enum SvelteAstKindKind {
  /** The printer trims it and merges adjacent text nodes. */
  Text,
  Comment,
  Element,
  Attribute,
  SpreadAttribute,
  AttachTag,
  Directive,
  StyleDirective,
  ExpressionTag,
  HtmlTag,
  RenderTag,
  /** The declarator, and its `init`. */
  ConstTag,
  /** The declaration. */
  DeclarationTag,
  DebugTag,
  IfBlock,
  EachBlock,
  AwaitBlock,
  KeyBlock,
  SnippetBlock,
  Script,
  StyleSheet,
}
export type SvelteAstKind =
  | { readonly kind: SvelteAstKindKind.Text; readonly raw: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: SvelteAstKindKind.Comment; readonly data: Bytes }
  | { readonly kind: SvelteAstKindKind.Element; readonly value: Pinned<Element> }
  | { readonly kind: SvelteAstKindKind.Attribute; readonly name: Bytes; readonly value: AstValue }
  | { readonly kind: SvelteAstKindKind.SpreadAttribute; readonly value: Expression }
  | { readonly kind: SvelteAstKindKind.AttachTag; readonly value: Expression }
  | {
      readonly kind: SvelteAstKindKind.Directive;
      readonly what: DirectiveKind;
      readonly name: Bytes;
      readonly modifiers: Pinned<Vec<Bytes>>;
      readonly expression: Expression | null;
    }
  | {
      readonly kind: SvelteAstKindKind.StyleDirective;
      readonly name: Bytes;
      readonly modifiers: Pinned<Vec<Bytes>>;
      readonly value: AstValue;
    }
  | { readonly kind: SvelteAstKindKind.ExpressionTag; readonly value: Expression }
  | { readonly kind: SvelteAstKindKind.HtmlTag; readonly value: Expression }
  | { readonly kind: SvelteAstKindKind.RenderTag; readonly value: Expression }
  | { readonly kind: SvelteAstKindKind.ConstTag; readonly first: Span; readonly second: Expression }
  | { readonly kind: SvelteAstKindKind.DeclarationTag; readonly value: Span }
  | { readonly kind: SvelteAstKindKind.DebugTag; readonly value: Pinned<Vec<Span>> }
  | {
      readonly kind: SvelteAstKindKind.IfBlock;
      readonly isElseIf: boolean;
      readonly test: Expression;
      readonly consequent: u32;
      readonly alternate: u32 | null;
    }
  | {
      readonly kind: SvelteAstKindKind.EachBlock;
      readonly expression: Expression;
      readonly context: Pattern | null;
      readonly index: Bytes | null;
      readonly key: Expression | null;
      readonly body: u32;
      readonly fallback: u32 | null;
    }
  | {
      readonly kind: SvelteAstKindKind.AwaitBlock;
      readonly expression: Expression;
      readonly value: Pattern | null;
      readonly error: Pattern | null;
      readonly pending: u32 | null;
      readonly then: u32 | null;
      readonly catch_: u32 | null;
    }
  | { readonly kind: SvelteAstKindKind.KeyBlock; readonly expression: Expression; readonly fragment: u32 }
  | { readonly kind: SvelteAstKindKind.SnippetBlock; readonly expression: Span; readonly endOfParameters: u32; readonly body: u32 }
  | { readonly kind: SvelteAstKindKind.Script; readonly isModule: boolean; readonly attributes: Pinned<Vec<u32>>; readonly content: Span }
  | { readonly kind: SvelteAstKindKind.StyleSheet; readonly attributes: Pinned<Vec<u32>>; readonly content: Span };

export class Node implements Value {
  constructor(
    public kind: SvelteAstKind,
    public start: u32,
    public end: u32,
  ) {}

  moved(): Node {
    return new Node(this.kind, this.start, this.end);
  }

  become(this: Pinned<Node>, other: Node): void {
    this.kind = other.kind;
    this.start = other.start;
    this.end = other.end;
  }
}

/** `//` or `/* * /` between attributes, or in an expression. */
export class Comment implements Value {
  constructor(
    readonly span: Span,
    readonly isBlock: boolean,
  ) {}
}

export class Tree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Records<Node>>>,
    readonly fragments: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    /** `root.fragment` */
    readonly fragment: u32,
    /** `<svelte:options>`, which isn't in the fragment. */
    public options: u32 | null,
    public module: u32 | null,
    public instance: u32 | null,
    public css: u32 | null,
    /** Only the comments between attributes. */
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    /** The plugin's `_svelte_ts` (a `<script>` or `<style>` has `lang="ts"`), or Svelte's `ts`. */
    public usesTypescript: boolean,
  ) {}

  moved(): Tree {
    return new Tree(
      this.nodes.moved(),
      this.fragments.moved(),
      this.fragment,
      this.options,
      this.module,
      this.instance,
      this.css,
      this.comments.moved(),
      this.usesTypescript,
    );
  }

  static default(): Tree {
    "use inline";
    return new Tree(
      /* nodes */ new Records<Node>(),
      /* fragments */ new Vec<Pinned<Vec<u32>>>(),
      /* fragment */ 0,
      /* options */ null,
      /* module */ null,
      /* instance */ null,
      /* css */ null,
      /* comments */ new Vec<Comment>(),
      /* usesTypescript */ false,
    );
  }

  add(this: Pinned<Tree>, kind: SvelteAstKind, start: usize, end: usize): u32 {
    "use inline";
    this.nodes.push(new Node(kind, start >>> 0, end >>> 0));
    return this.nodes.length - 1;
  }

  addFragment(this: Pinned<Tree>): u32 {
    "use inline";
    this.fragments.push(new Vec<u32>());
    return this.fragments.length - 1;
  }

  withFragment(this: Pinned<Tree>, id: u32): Lasting<u32[]> {
    "use inline";
    return id < this.fragments.length ? this.fragments.room[id].all() : [];
  }
}
