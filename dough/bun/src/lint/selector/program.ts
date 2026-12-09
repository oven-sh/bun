"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { type SliceOf, Vec, pinned } from "../../../rust/vec.ts";
import { ch, subarray, u64, wrapU64 } from "dough";
import { jsArrayIndex, jsStringToNumber } from "../../bun-core/fmt.ts";
import { type Field, fieldFromName } from "../estree/field.ts";
import type { FieldEntry } from "../estree/index.ts";
import { NODE_TYPE_ALL, type NodeType } from "../estree/schema.ts";
import { copied3U64 } from "../members.ts";
import type { Regex } from "../regex/index.ts";
import { numberToString } from "../utils/text.ts";

export function copyOp(op: Op): Op {
  switch (op.kind) {
    case OpKind.Wildcard:
      return { kind: OpKind.Wildcard };
    case OpKind.Identifier:
      return { kind: OpKind.Identifier, nodeType: op.nodeType, isExact: op.isExact };
    case OpKind.Class:
      return {
        kind: OpKind.Class,
        types: op.types.slice(),
        excludesNamesOfMetaProperties: op.excludesNamesOfMetaProperties,
        isFunctionClass: op.isFunctionClass,
      };
    case OpKind.UnknownClass:
      return { kind: OpKind.UnknownClass, value: op.value };
    case OpKind.ExactNode:
      return { kind: OpKind.ExactNode };
    case OpKind.Field:
      return { kind: OpKind.Field, value: op.value };
    case OpKind.Any:
      return { kind: OpKind.Any, value: op.value };
    case OpKind.All:
      return { kind: OpKind.All, value: op.value };
    case OpKind.NotAny:
      return { kind: OpKind.NotAny, value: op.value };
    case OpKind.Has:
      return { kind: OpKind.Has, selectors: op.selectors, isAboutChildren: op.isAboutChildren };
    case OpKind.Child:
      return { kind: OpKind.Child, first: op.first, second: op.second };
    case OpKind.Descendant:
      return { kind: OpKind.Descendant, first: op.first, second: op.second };
    case OpKind.Sibling:
      return { kind: OpKind.Sibling, left: op.left, right: op.right, leftIsSubject: op.leftIsSubject };
    case OpKind.Adjacent:
      return { kind: OpKind.Adjacent, left: op.left, right: op.right, rightIsSubject: op.rightIsSubject };
    case OpKind.Attribute:
      return { kind: OpKind.Attribute, path: op.path, test: op.test, first: op.first };
    case OpKind.NthChild:
      return { kind: OpKind.NthChild, value: op.value };
  }
}

export function equalsNames(names: Names, names2: Names): boolean {
  switch (names.kind) {
    case NamesKind.Nothing:
      return names2.kind === NamesKind.Nothing;
    case NamesKind.Undefined:
      return names2.kind === NamesKind.Undefined;
    case NamesKind.Null:
      return names2.kind === NamesKind.Null;
    case NamesKind.Bool:
      return names2.kind === NamesKind.Bool && names.value === names2.value;
    case NamesKind.Number:
      return names2.kind === NamesKind.Number;
    case NamesKind.Object:
      return names2.kind === NamesKind.Object;
  }
}

export function withFirstOfOp(op: Op, value: Bound): Op {
  switch (op.kind) {
    case OpKind.Attribute:
      return { kind: OpKind.Attribute, path: op.path, test: op.test, first: value };
    default:
      unreachable();
  }
}

/** A range of consecutive elements in one of a `Program`'s vectors. */
export class Run implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  /** From `start` to the end of `all`. */
  static toEndOf<U extends SliceOf<unknown>>(all: U, start: usize): Run {
    "use inline";
    return new Run(start >>> 0, Math.max(all.length - start, 0) >>> 0);
  }

  of<T>(all: Lasting<T[]>): Lasting<T[]> {
    "use inline";
    const to = (this.start + this.len) >>> 0;
    return this.start <= to && to <= all.length ? subarray(all, this.start, to) : [];
  }

  ofU8(all: Bytes): Bytes {
    "use inline";
    const to = (this.start + this.len) >>> 0;
    return this.start <= to && to <= all.length ? cut(all, this.start, to) : NOTHING;
  }

  ofMut(all: Lasting<u32[]>): Lasting<u32[]> {
    "use inline";
    const to = (this.start + this.len) >>> 0;
    return this.start <= to && to <= all.length ? subarray(all, this.start, to) : [];
  }
}

export function typeSetOf(types: Lasting<NodeType[]>): Lasting<u64[]> {
  "use inline";
  return typeSetWhere(it => types.includes(it));
}

/** The types for which `predicate` returns true. */
export function typeSetWhere(predicate: (a: NodeType) => boolean): Lasting<u64[]> {
  const set: Lasting<u64[]> = [0n, 0n, 0n];
  for (const nodeType of NODE_TYPE_ALL) {
    if (!predicate(nodeType)) continue;
    set[Math.trunc(nodeType / 64)] |= wrapU64(1n << u64(nodeType % 64));
  }
  return copied3U64(set);
}

export function typeSetContains(self: Lasting<u64[]>, nodeType: NodeType): boolean {
  "use inline";
  return (self[Math.trunc(nodeType / 64)] & wrapU64(1n << u64(nodeType % 64))) !== 0n;
}

export function typeSetUnion(self: Lasting<u64[]>, other: Lasting<u64[]>): Lasting<u64[]> {
  const i = 0 as usize;
  const x: u64 = self[i] | other[i];
  const i2 = 1 as usize;
  const x2: u64 = self[i2] | other[i2];
  const i3 = 2 as usize;
  return [x, x2, self[i3] | other[i3]];
}

export function typeSetIntersection(self: Lasting<u64[]>, other: Lasting<u64[]>): Lasting<u64[]> {
  const i = 0 as usize;
  const x: u64 = self[i] & other[i];
  const i2 = 1 as usize;
  const x2: u64 = self[i2] & other[i2];
  const i3 = 2 as usize;
  return [x, x2, self[i3] & other[i3]];
}

export const enum OpKind {
  /** `*` */
  Wildcard,
  /** `Name`, `#Name` */
  Identifier,
  /** `:statement`, `:expression`, .. */
  Class,
  /** In `Program.bytes`. */
  UnknownClass,
  /** The node that a `:has()` is being tested on. */
  ExactNode,
  /** `.a.b`, in `Program.keys`. */
  Field,
  /** `:matches()`, `:is()`, `a, b`. These four are in `Program.lists`. */
  Any,
  /** `a[b].c` */
  All,
  /** `:not()` */
  NotAny,
  /** `:has()` */
  Has,
  /** `left > right` */
  Child,
  /** `left right` */
  Descendant,
  /** `left ~ right` */
  Sibling,
  /** `left + right` */
  Adjacent,
  /** `[a.b]`, `[a.b=c]` */
  Attribute,
  /** `:nth-child()`. Negative for `:nth-last-child()`. */
  NthChild,
}
export type Op =
  | { readonly kind: OpKind.Wildcard }
  | { readonly kind: OpKind.Identifier; readonly nodeType: u8; readonly isExact: boolean }
  | {
      readonly kind: OpKind.Class;
      readonly types: Lasting<u64[]>;
      readonly excludesNamesOfMetaProperties: boolean;
      readonly isFunctionClass: boolean;
    }
  | { readonly kind: OpKind.UnknownClass; readonly value: Run }
  | { readonly kind: OpKind.ExactNode }
  | { readonly kind: OpKind.Field; readonly value: Run }
  | { readonly kind: OpKind.Any; readonly value: Run }
  | { readonly kind: OpKind.All; readonly value: Run }
  | { readonly kind: OpKind.NotAny; readonly value: Run }
  | { readonly kind: OpKind.Has; readonly selectors: Run; readonly isAboutChildren: boolean }
  | { readonly kind: OpKind.Child; readonly first: u32; readonly second: u32 }
  | { readonly kind: OpKind.Descendant; readonly first: u32; readonly second: u32 }
  | { readonly kind: OpKind.Sibling; readonly left: u32; readonly right: u32; readonly leftIsSubject: boolean }
  | { readonly kind: OpKind.Adjacent; readonly left: u32; readonly right: u32; readonly rightIsSubject: boolean }
  | { readonly kind: OpKind.Attribute; readonly path: Run; readonly test: u32; readonly first: Bound }
  | { readonly kind: OpKind.NthChild; readonly value: i32 };

/**
 * Information about the first key in an attribute's path, derived from a type name next to the
 * attribute: in `CallExpression[callee.name="a"]` the `callee` is a `CallExpression`'s.
 */
export const enum BoundKind {
  /** It's a property that nodes have besides their fields. */
  No,
  /** It's this field, whatever the node's type is. */
  Field,
  Entry,
  /** No node, or none of that type, has such a field. */
  Missing,
}
export type Bound =
  | { readonly kind: BoundKind.No }
  | { readonly kind: BoundKind.Field; readonly value: Field }
  | { readonly kind: BoundKind.Entry; readonly value: FieldEntry }
  | { readonly kind: BoundKind.Missing };

/** A name in a path. */
export class Key implements Value {
  constructor(
    /** The node field with this name. */
    readonly field: Field | null,
    /** Anything else with this name. */
    readonly property: Property,
  ) {}

  static named(name: Bytes): Key {
    let property: Property;
    if (isText(name, "type")) {
      property = { kind: PropertyKind.Type };
    } else if (isText(name, "parent")) {
      property = { kind: PropertyKind.Parent };
    } else if (isText(name, "range")) {
      property = { kind: PropertyKind.Range };
    } else if (isText(name, "loc")) {
      property = { kind: PropertyKind.Loc };
    } else if (isText(name, "start")) {
      property = { kind: PropertyKind.Start };
    } else if (isText(name, "end")) {
      property = { kind: PropertyKind.End };
    } else if (isText(name, "line")) {
      property = { kind: PropertyKind.Line };
    } else if (isText(name, "column")) {
      property = { kind: PropertyKind.Column };
    } else if (isText(name, "length")) {
      property = { kind: PropertyKind.Length };
    } else if (isText(name, "cooked")) {
      property = { kind: PropertyKind.Cooked };
    } else if (isText(name, "raw")) {
      property = { kind: PropertyKind.Raw };
    } else if (isText(name, "pattern")) {
      property = { kind: PropertyKind.Pattern };
    } else if (isText(name, "flags")) {
      property = { kind: PropertyKind.Flags };
    } else if (isText(name, "source")) {
      property = { kind: PropertyKind.Source };
    } else if (isText(name, "lastIndex")) {
      property = { kind: PropertyKind.LastIndex };
    } else if (isText(name, "hasIndices")) {
      property = { kind: PropertyKind.HasFlag, value: ch("d") };
    } else if (isText(name, "global")) {
      property = { kind: PropertyKind.HasFlag, value: ch("g") };
    } else if (isText(name, "ignoreCase")) {
      property = { kind: PropertyKind.HasFlag, value: ch("i") };
    } else if (isText(name, "multiline")) {
      property = { kind: PropertyKind.HasFlag, value: ch("m") };
    } else if (isText(name, "dotAll")) {
      property = { kind: PropertyKind.HasFlag, value: ch("s") };
    } else if (isText(name, "unicode")) {
      property = { kind: PropertyKind.HasFlag, value: ch("u") };
    } else if (isText(name, "unicodeSets")) {
      property = { kind: PropertyKind.HasFlag, value: ch("v") };
    } else if (isText(name, "sticky")) {
      property = { kind: PropertyKind.HasFlag, value: ch("y") };
    } else {
      const arrayIndex = jsArrayIndex(name);
      property = arrayIndex !== null ? { kind: PropertyKind.Index, value: arrayIndex } : { kind: PropertyKind.None };
    }
    return new Key(fieldFromName(name), property);
  }
}

/** A property of a node that isn't a field, or of a value that isn't a node. */
export const enum PropertyKind {
  None,
  Type,
  Parent,
  Range,
  Loc,
  /** On a `loc`, and on an espree node. */
  Start,
  End,
  Line,
  Column,
  Length,
  Index,
  /** On a `TemplateElement`'s `value`. */
  Cooked,
  Raw,
  /** On a `Literal`'s `regex`. */
  Pattern,
  /** Same, and on a `RegExp`. */
  Flags,
  Source,
  LastIndex,
  /** `global`, `ignoreCase`, ..: true if a `RegExp` has this flag. */
  HasFlag,
}
export type Property =
  | { readonly kind: PropertyKind.None }
  | { readonly kind: PropertyKind.Type }
  | { readonly kind: PropertyKind.Parent }
  | { readonly kind: PropertyKind.Range }
  | { readonly kind: PropertyKind.Loc }
  | { readonly kind: PropertyKind.Start }
  | { readonly kind: PropertyKind.End }
  | { readonly kind: PropertyKind.Line }
  | { readonly kind: PropertyKind.Column }
  | { readonly kind: PropertyKind.Length }
  | { readonly kind: PropertyKind.Index; readonly value: u32 }
  | { readonly kind: PropertyKind.Cooked }
  | { readonly kind: PropertyKind.Raw }
  | { readonly kind: PropertyKind.Pattern }
  | { readonly kind: PropertyKind.Flags }
  | { readonly kind: PropertyKind.Source }
  | { readonly kind: PropertyKind.LastIndex }
  | { readonly kind: PropertyKind.HasFlag; readonly value: u8 };

/** True if nodes have it, besides their fields. */
export function propertyIsNodeProperty(self: Property): boolean {
  "use inline";
  switch (self.kind) {
    case PropertyKind.Type:
    case PropertyKind.Parent:
    case PropertyKind.Range:
    case PropertyKind.Loc:
    case PropertyKind.Start:
    case PropertyKind.End:
      return true;
    default:
      return false;
  }
}

/** The result of `typeof`. */
export const enum JsType {
  Undefined,
  Object,
  Boolean,
  Number,
  String,
  BigInt,
}

/** `null` if no value in an ESTree has that type. */
export function jsTypeNamed(name: Bytes): JsType | null {
  if (isText(name, "undefined")) return JsType.Undefined;
  if (isText(name, "object")) return JsType.Object;
  if (isText(name, "boolean")) return JsType.Boolean;
  if (isText(name, "number")) return JsType.Number;
  if (isText(name, "string")) return JsType.String;
  if (isText(name, "bigint")) return JsType.BigInt;
  return null;
}

export const enum Relation {
  Less,
  LessOrEqual,
  Greater,
  GreaterOrEqual,
}

/** The test applied to the value at the end of an attribute's path. */
export const enum TestKind {
  /** `[a]` */
  Exists,
  /** `[a=/b/]`, `[a!=/b/]` */
  Regex,
  /** `[a=type(b)]`, `[a!=type(b)]` */
  Type,
  /** `[a=b]`, `[a!=b]` */
  Equals,
  /** `[a<b]`, .. */
  Compare,
}
export type Test =
  | { readonly kind: TestKind.Exists }
  | { readonly kind: TestKind.Regex; readonly regex: Pinned<Regex>; readonly isNegated: boolean }
  | { readonly kind: TestKind.Type; readonly jsType: JsType | null; readonly isNegated: boolean }
  | { readonly kind: TestKind.Equals; readonly literal: Literal; readonly isNegated: boolean }
  | { readonly kind: TestKind.Compare; readonly literal: Literal; readonly relation: Relation };

/** `"a"`, `'a'`, `1`, `a` */
export class Literal implements Value {
  constructor(
    /** `String(value)` */
    readonly text: Bytes,
    /** True if it's written as a number. */
    readonly isNumber: boolean,
    /** `Number(value)` */
    readonly number: number,
    /** The non-string value whose `String(value)` is `text`. */
    readonly names: Names,
  ) {}

  static new(text: Bytes, isNumber: boolean): Literal {
    const number = jsStringToNumber(text);
    let names: Names;
    if (isText(text, "undefined")) {
      names = { kind: NamesKind.Undefined };
    } else if (isText(text, "null")) {
      names = { kind: NamesKind.Null };
    } else if (isText(text, "true")) {
      names = { kind: NamesKind.Bool, value: true };
    } else if (isText(text, "false")) {
      names = { kind: NamesKind.Bool, value: false };
    } else if (isText(text, "[object Object]")) {
      names = { kind: NamesKind.Object };
    } else {
      const buffer = pinned(numberToString(number));
      if (isSame(buffer.bytes(), text)) names = { kind: NamesKind.Number };
      else names = { kind: NamesKind.Nothing };
    }
    return new Literal(text, isNumber, number, names);
  }
}

/** See `Literal.names`. */
export const enum NamesKind {
  Nothing,
  Undefined,
  Null,
  Bool,
  /** `Literal.number` */
  Number,
  /** `[object Object]` */
  Object,
}
export type Names =
  | { readonly kind: NamesKind.Nothing }
  | { readonly kind: NamesKind.Undefined }
  | { readonly kind: NamesKind.Null }
  | { readonly kind: NamesKind.Bool; readonly value: boolean }
  | { readonly kind: NamesKind.Number }
  | { readonly kind: NamesKind.Object };

export class Program implements Value {
  constructor(
    readonly ops: Inline<Pinned<Vec<Op>>>,
    readonly lists: Inline<Pinned<Vec<u32>>>,
    readonly keys: Inline<Pinned<Vec<Key>>>,
    readonly tests: Inline<Pinned<Vec<Test>>>,
    readonly bytes: Inline<Pinned<Buf>>,
  ) {}

  moved(): Program {
    return new Program(this.ops.moved(), this.lists.moved(), this.keys.moved(), this.tests.moved(), this.bytes.moved());
  }

  become(this: Pinned<Program>, other: Program): void {
    this.ops.become(other.ops);
    this.lists.become(other.lists);
    this.keys.become(other.keys);
    this.tests.become(other.tests);
    this.bytes.become(other.bytes);
  }

  static default(): Program {
    "use inline";
    return new Program(
      /* ops */ new Vec<Op>(),
      /* lists */ new Vec<u32>(),
      /* keys */ new Vec<Key>(),
      /* tests */ new Vec<Test>(),
      /* bytes */ new Buf(),
    );
  }
}
