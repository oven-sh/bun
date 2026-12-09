import { bitsOf, u64 } from "dough";
import { EArray, EObject, EString, Expr, kindOf } from "../ast/expr.ts";
import { NOTHING, isSame, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { wyhash } from "../hash/wyhash.ts";
import type { Indent, Line, Pos } from "./positions.ts";
import { StringRange, YamlStringKind, copyYamlString } from "./strings.ts";
import type { YamlString } from "./strings.ts";

export const enum NodeTagKind {
  /** '' */
  None,
  /** '!' */
  NonSpecific,
  /** '!!bool' */
  Bool,
  /** '!!int' */
  Int,
  /** '!!float' */
  Float,
  /** '!!null' */
  Null,
  /** '!!str' */
  Str,
  /** '!<...>' */
  Verbatim,
  /** '!!unknown' */
  Unknown,
}
export type NodeTag =
  | { readonly kind: NodeTagKind.None }
  | { readonly kind: NodeTagKind.NonSpecific }
  | { readonly kind: NodeTagKind.Bool }
  | { readonly kind: NodeTagKind.Int }
  | { readonly kind: NodeTagKind.Float }
  | { readonly kind: NodeTagKind.Null }
  | { readonly kind: NodeTagKind.Str }
  | { readonly kind: NodeTagKind.Verbatim; readonly value: StringRange }
  | { readonly kind: NodeTagKind.Unknown; readonly value: StringRange };

export function nodeTagResolveNull(nodeTag: NodeTag, loc: i32): Expr {
  if (
    nodeTag.kind === NodeTagKind.None ||
    nodeTag.kind === NodeTagKind.Bool ||
    nodeTag.kind === NodeTagKind.Int ||
    nodeTag.kind === NodeTagKind.Float ||
    nodeTag.kind === NodeTagKind.Null ||
    nodeTag.kind === NodeTagKind.Verbatim ||
    nodeTag.kind === NodeTagKind.Unknown
  )
    return new Expr(null, loc);
  return new Expr(new EString(NOTHING), loc);
}

export const enum NodeScalarKind {
  Null,
  Boolean,
  Number,
  String,
}
export type NodeScalar =
  | { readonly kind: NodeScalarKind.Null }
  | { readonly kind: NodeScalarKind.Boolean; readonly value: boolean }
  | { readonly kind: NodeScalarKind.Number; value: number }
  | { readonly kind: NodeScalarKind.String; readonly value: YamlString };

function copyNodeScalar(x: NodeScalar): NodeScalar {
  switch (x.kind) {
    case NodeScalarKind.Null:
      return { kind: NodeScalarKind.Null };
    case NodeScalarKind.Boolean:
      return { kind: NodeScalarKind.Boolean, value: x.value };
    case NodeScalarKind.Number:
      return { kind: NodeScalarKind.Number, value: x.value };
    case NodeScalarKind.String:
      return { kind: NodeScalarKind.String, value: copyYamlString(x.value) };
  }
}

export function nodeScalarToExpr(nodeScalar: NodeScalar, pos: Pos, input: Bytes): Expr {
  switch (nodeScalar.kind) {
    case NodeScalarKind.Null:
      return new Expr(null, pos);
    case NodeScalarKind.Boolean: {
      const value = nodeScalar.value;
      return new Expr(value, pos);
    }
    case NodeScalarKind.Number: {
      const value = nodeScalar.value;
      return new Expr(value, pos);
    }
    case NodeScalarKind.String: {
      const value = nodeScalar.value;
      // For `Utf16` we route through `E::String::init_utf16`.
      //
      // LIFETIME: `YamlString::List` is a global-alloc `Vec` that is
      // dropped with the local `scalar` immediately after this
      // returns — the resulting `EString.data` would dangle. Dupe
      // the list bytes into the bump arena; `.range` already borrows
      // `input` (source text) which outlives the Expr → JS
      // conversion.
      const s = value.kind === YamlStringKind.Range ? value.value.sliceU8(input) : kept(value.value.view());
      const estring = new EString(s);
      return new Expr(estring, pos);
    }
  }
}

/**
 * Only `%YAML` is tracked (at most one per document); `%TAG` directives
 * register their handle as a side effect of parsing and reserved directives
 * are skipped, so neither needs a variant of its own.
 */
export const enum Directive {
  Yaml,
  Other,
}

export class Document implements Value {
  constructor(readonly root: Expr) {}
}

/**
 * Should only be used with expressions created with the YAML parser. It assumes
 * only null, boolean, number, string, array, object are possible. It also only
 * does pointer comparison with arrays and objects (so exponential merges are avoided).
 * Operates on already-built `Expr`s, so it is independent of the input encoding.
 */
export function yamlMergeKeyExprEql(l: Expr, r: Expr): boolean {
  if (kindOf(l.data) !== kindOf(r.data)) return false;
  const data = l.data;
  const data2 = r.data;
  if (data === null) return true;
  if (typeof data === "boolean" && typeof data2 === "boolean") return data === data2;
  if (typeof data === "number" && typeof data2 === "number") return data === data2;
  if (data instanceof EString && data2 instanceof EString) {
    return isSame(data.data, data2.data);
  }
  if (data instanceof EArray && data2 instanceof EArray) return data.id === data2.id;
  if (data instanceof EObject && data2 instanceof EObject) return data.id === data2.id;
  return false;
}

/** Encoding-independent companion to [`yaml_merge_key_expr_eql`]. */
export function yamlMergeKeyExprHash(key: Expr): u64 {
  const data = key.data;
  if (data === null) return 0n;
  if (typeof data === "boolean") return 1n + (data ? 1n : 0n);
  if (typeof data === "number") {
    const value = data === 0 ? 0 : data;
    return bitsOf(value);
  }
  if (data instanceof EString) return wyhash(0n, data.data);
  if (data instanceof EArray) return u64(data.id);
  if (data instanceof EObject) return u64(data.id);
  return 0xffffffffffffffffn;
}

export class Stream implements Value {
  constructor(readonly docs: Document[]) {}
}

export class TokenInit implements Value {
  constructor(
    readonly start: Pos,
    readonly indent: Indent,
    readonly line: Line,
  ) {}
}

export class Token implements Value {
  constructor(
    public start: Pos,
    public indent: Indent,
    readonly line: Line,
    public data: TokenData,
  ) {}

  static eof(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Eof });
  }

  static sequenceEntry(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.SequenceEntry });
  }

  static mappingKey(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.MappingKey });
  }

  static mappingValue(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.MappingValue });
  }

  static collectEntry(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.CollectEntry });
  }

  static sequenceStart(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.SequenceStart });
  }

  static sequenceEnd(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.SequenceEnd });
  }

  static mappingStart(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.MappingStart });
  }

  static mappingEnd(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.MappingEnd });
  }

  static anchor(init: AnchorInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Anchor, value: init.name });
  }

  static alias(init: AnchorInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Alias, value: init.name });
  }

  static tag(init: TagInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Tag, value: init.tag });
  }

  static directive(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Directive });
  }

  static reserved(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Reserved });
  }

  static documentStart(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.DocumentStart });
  }

  static documentEnd(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.DocumentEnd });
  }

  static scalar(init: Own<ScalarInit>): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Scalar, value: init.resolved });
  }

  copy(): Token {
    return new Token(this.start, this.indent, this.line, copyTokenData(this.data));
  }
}

export const enum TokenDataKind {
  Eof,
  /** `-` */
  SequenceEntry,
  /** `?` */
  MappingKey,
  /** `:` */
  MappingValue,
  /** `,` */
  CollectEntry,
  /** `[` */
  SequenceStart,
  /** `]` */
  SequenceEnd,
  /** `{` */
  MappingStart,
  /** `}` */
  MappingEnd,
  /** `&` */
  Anchor,
  /** `*` */
  Alias,
  /** `!` */
  Tag,
  /** `%` */
  Directive,
  /** `@` or `` ` `` */
  Reserved,
  /** `---` */
  DocumentStart,
  /** `...` */
  DocumentEnd,
  /**
   * might be single or double quoted, or unquoted.
   * might be a literal or folded literal ('|' or '>')
   */
  Scalar,
}
export type TokenData =
  | { readonly kind: TokenDataKind.Eof }
  | { readonly kind: TokenDataKind.SequenceEntry }
  | { readonly kind: TokenDataKind.MappingKey }
  | { readonly kind: TokenDataKind.MappingValue }
  | { readonly kind: TokenDataKind.CollectEntry }
  | { readonly kind: TokenDataKind.SequenceStart }
  | { readonly kind: TokenDataKind.SequenceEnd }
  | { readonly kind: TokenDataKind.MappingStart }
  | { readonly kind: TokenDataKind.MappingEnd }
  | { readonly kind: TokenDataKind.Anchor; readonly value: StringRange }
  | { readonly kind: TokenDataKind.Alias; readonly value: StringRange }
  | { readonly kind: TokenDataKind.Tag; value: NodeTag }
  | { readonly kind: TokenDataKind.Directive }
  | { readonly kind: TokenDataKind.Reserved }
  | { readonly kind: TokenDataKind.DocumentStart }
  | { readonly kind: TokenDataKind.DocumentEnd }
  | { readonly kind: TokenDataKind.Scalar; readonly value: TokenScalar };

function copyTokenData(x: TokenData): TokenData {
  switch (x.kind) {
    case TokenDataKind.Eof:
      return { kind: TokenDataKind.Eof };
    case TokenDataKind.SequenceEntry:
      return { kind: TokenDataKind.SequenceEntry };
    case TokenDataKind.MappingKey:
      return { kind: TokenDataKind.MappingKey };
    case TokenDataKind.MappingValue:
      return { kind: TokenDataKind.MappingValue };
    case TokenDataKind.CollectEntry:
      return { kind: TokenDataKind.CollectEntry };
    case TokenDataKind.SequenceStart:
      return { kind: TokenDataKind.SequenceStart };
    case TokenDataKind.SequenceEnd:
      return { kind: TokenDataKind.SequenceEnd };
    case TokenDataKind.MappingStart:
      return { kind: TokenDataKind.MappingStart };
    case TokenDataKind.MappingEnd:
      return { kind: TokenDataKind.MappingEnd };
    case TokenDataKind.Anchor:
      return { kind: TokenDataKind.Anchor, value: x.value };
    case TokenDataKind.Alias:
      return { kind: TokenDataKind.Alias, value: x.value };
    case TokenDataKind.Tag:
      return { kind: TokenDataKind.Tag, value: x.value };
    case TokenDataKind.Directive:
      return { kind: TokenDataKind.Directive };
    case TokenDataKind.Reserved:
      return { kind: TokenDataKind.Reserved };
    case TokenDataKind.DocumentStart:
      return { kind: TokenDataKind.DocumentStart };
    case TokenDataKind.DocumentEnd:
      return { kind: TokenDataKind.DocumentEnd };
    case TokenDataKind.Scalar:
      return { kind: TokenDataKind.Scalar, value: x.value.copy() };
  }
}

export class TokenScalar implements Value {
  constructor(
    public data: NodeScalar,
    readonly style: ScalarStyle,
  ) {}

  copy(): TokenScalar {
    return new TokenScalar(copyNodeScalar(this.data), this.style);
  }
}

/**
 * How a scalar token was written in the source. Only `Plain` carries
 * `multiline`: the sole reader (`parse_block_indented`'s tag-neutral
 * rewind) cares exclusively about plain single-line scalars, and the
 * value has no well-defined meaning for quoted or block styles.
 */
export const enum ScalarStyleKind {
  /**
   * [131] ns-plain. `multiline` = source text spans more than one line,
   * tracked by `ScalarResolverCtx::check_append`.
   */
  Plain,
  /** [170] `|` literal or [174] `>` folded. */
  Block,
  /** [120] single-quoted or [109] double-quoted. */
  Quoted,
}
export type ScalarStyle =
  | { readonly kind: ScalarStyleKind.Plain; readonly multiline: boolean }
  | { readonly kind: ScalarStyleKind.Block }
  | { readonly kind: ScalarStyleKind.Quoted };

export class AnchorInit implements Value {
  constructor(
    readonly start: Pos,
    readonly indent: Indent,
    readonly line: Line,
    readonly name: StringRange,
  ) {}
}

export class TagInit implements Value {
  constructor(
    readonly start: Pos,
    readonly indent: Indent,
    readonly line: Line,
    readonly tag: NodeTag,
  ) {}
}

export class ScalarInit implements Value {
  constructor(
    readonly start: Pos,
    readonly indent: Indent,
    readonly line: Line,
    readonly resolved: TokenScalar,
  ) {}
}
