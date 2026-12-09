import { ch, int } from "dough";
import { unreachable } from "../rust/core.ts";

/**
 * Whether an alias may refer to an anchored collection that encloses it
 * (`&a [*a]`, `&a { key: *a }`, ...).
 */
export const enum CyclicAliases {
  /**
   * The returned `Expr` graph may contain cycles: an `E::Array`/`E::Object`
   * reachable from its own items/properties. Only for consumers that walk
   * it with pointer-identity tracking (`Bun.YAML.parse`).
   */
  Allow,
  /**
   * Cyclic aliases are a syntax error, so the returned `Expr` is acyclic
   * (aliases still share nodes, so it is a DAG rather than a tree).
   */
  Reject,
}

/** A token of a stream, as a range of its text. What is between two tokens is white space. */
export class SourceToken implements Value {
  constructor(
    readonly kind: SourceTokenKind,
    readonly start: u32,
    readonly end: u32,
  ) {}
}

export const enum SourceTokenKind {
  Comment,
  /** The `%` of a directive. */
  Directive,
  DocumentStart,
  DocumentEnd,
  SequenceEntry,
  MappingKey,
  MappingValue,
  CollectEntry,
  SequenceStart,
  SequenceEnd,
  MappingStart,
  MappingEnd,
  Anchor,
  Alias,
  Tag,
  /** With its quotes. Of a block scalar: from its `|` or `>` to where the next token can start. */
  Scalar,
}

export const enum Context {
  BlockOut,
  BlockIn,
  FlowIn,
  FlowKey,
}

export const enum Chomp {
  /**
   * '-'
   * remove all trailing newlines
   */
  Strip,
  /**
   * ''
   * exclude the last trailing newline (default)
   */
  Clip,
  /**
   * '+'
   * include all trailing newlines
   */
  Keep,
}

export const CHOMP_DEFAULT: Chomp = Chomp.Clip;

export type Indent = usize;

export function indentCmp(indent: Indent, r: Indent): int {
  if (indent > r) return 1;
  if (indent < r) return -1;
  return 0;
}

export const enum IndentIndicator {
  /** trim leading indentation (spaces) (default) */
  Auto = 0,
  N1 = 1,
  N2 = 2,
  N3 = 3,
  N4 = 4,
  N5 = 5,
  N6 = 6,
  N7 = 7,
  N8 = 8,
  N9 = 9,
}

export const INDENT_INDICATOR_DEFAULT: IndentIndicator = IndentIndicator.Auto;

export function indentIndicatorGet(indentIndicator: IndentIndicator): u8 {
  return indentIndicator;
}

export function indentIndicatorFromRaw(n: u8): IndentIndicator {
  switch (n) {
    case 0:
      return IndentIndicator.Auto;
    case 1:
      return IndentIndicator.N1;
    case 2:
      return IndentIndicator.N2;
    case 3:
      return IndentIndicator.N3;
    case 4:
      return IndentIndicator.N4;
    case 5:
      return IndentIndicator.N5;
    case 6:
      return IndentIndicator.N6;
    case 7:
      return IndentIndicator.N7;
    case 8:
      return IndentIndicator.N8;
    case ch("\t"):
      return IndentIndicator.N9;
    default:
      unreachable();
  }
}

export type Pos = usize;

export type Line = usize;

export function bomLen(input: Uint8Array): usize {
  if (input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf) return 3;
  return 0;
}
