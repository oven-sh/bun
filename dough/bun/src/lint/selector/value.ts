"use on demand";
"use among threads";
import { Buf, concat, listed, oneByte, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { orderOfFloats } from "../../../rust/integers.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, int, letters, rawEquals } from "dough";
import { jsStringToNumber } from "../../bun-core/fmt.ts";
import { containsChar, orderUtf16 } from "../../bun-core/string/immutable.ts";
import {
  type Wtf8Codepoints,
  codepointLenUtf16,
  wtf8Codepoints,
  wtf8CodepointsNext,
  wtf8LenUtf16,
} from "../../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceUnstable_U8 } from "../../collections/index-sort.ts";
import { hasBom, slice } from "../ast/index.ts";
import { type Dialect, type FieldEntry, hasStartEnd, nodeTypeField } from "../estree/index.ts";
import { nodeTypeName } from "../estree/schema.ts";
import { type Nodes, ObjectKind, ValueKind, type ValueObject } from "../estree/value.ts";
import type { VNode } from "../estree/vnode.ts";
import type { File } from "../runner.ts";
import { type JsType, type Key, type Literal, NamesKind, PropertyKind, equalsNames } from "./program.ts";
import { position } from "../source.ts";
import { Span } from "../span.ts";
import { numberToString } from "../utils/text.ts";

const JS_TYPE_TABLE: Inline<Lasting<JsType[]>, 14> = [0, 1, 2, 3, 4, 4, 5, 1, 1, 1, 1, 1, 1, 1];

export function copyVal(val: Val): Val {
  switch (val.kind) {
    case ValKind.Undefined:
      return { kind: ValKind.Undefined };
    case ValKind.Null:
      return { kind: ValKind.Null };
    case ValKind.Bool:
      return { kind: ValKind.Bool, value: val.value };
    case ValKind.Number:
      return { kind: ValKind.Number, value: val.value };
    case ValKind.Str:
      return { kind: ValKind.Str, value: val.value };
    case ValKind.Short:
      return { kind: ValKind.Short, value: val.value.copy() };
    case ValKind.BigInt:
      return { kind: ValKind.BigInt, value: val.value };
    case ValKind.Regex:
      return { kind: ValKind.Regex, pattern: val.pattern, flags: val.flags };
    case ValKind.Object:
      return { kind: ValKind.Object, value: val.value };
    case ValKind.Node:
      return { kind: ValKind.Node, value: val.value };
    case ValKind.List:
      return { kind: ValKind.List, first: val.first, second: val.second };
    case ValKind.Range:
      return { kind: ValKind.Range, value: val.value };
    case ValKind.Loc:
      return { kind: ValKind.Loc, value: val.value };
    case ValKind.Position:
      return { kind: ValKind.Position, first: val.first, second: val.second };
  }
}

export const enum ValKind {
  Undefined,
  Null,
  Bool,
  Number,
  Str,
  /** A string that doesn't appear anywhere in the source. */
  Short,
  /** In decimal. */
  BigInt,
  Regex,
  Object,
  Node,
  /**
   * The list in this field of this node. It's recomputed each time it's needed, because a list
   * is several times the size of everything else here and few selectors look at one.
   */
  List,
  /** `node.range` */
  Range,
  /** `node.loc` */
  Loc,
  /** `node.loc.start`, `node.loc.end` */
  Position,
}
export type Val =
  | { readonly kind: ValKind.Undefined }
  | { readonly kind: ValKind.Null }
  | { readonly kind: ValKind.Bool; readonly value: boolean }
  | { readonly kind: ValKind.Number; readonly value: number }
  | { readonly kind: ValKind.Str; readonly value: Bytes }
  | { readonly kind: ValKind.Short; readonly value: Pinned<Short> }
  | { readonly kind: ValKind.BigInt; readonly value: Bytes }
  | { readonly kind: ValKind.Regex; readonly pattern: Bytes; readonly flags: Bytes }
  | { readonly kind: ValKind.Object; readonly value: ValueObject }
  | { readonly kind: ValKind.Node; readonly value: VNode }
  | { readonly kind: ValKind.List; readonly first: VNode; readonly second: FieldEntry }
  | { readonly kind: ValKind.Range; readonly value: VNode }
  | { readonly kind: ValKind.Loc; readonly value: VNode }
  | { readonly kind: ValKind.Position; readonly first: File; readonly second: u32 };

/** A string of at most eight bytes. */
class Short implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 8>,
    public len: u8,
  ) {}

  copy(): Short {
    return new Short(this.bytes.slice(), this.len);
  }

  static default(): Short {
    return new Short(new Uint8Array(8), 0);
  }

  static new(text: Bytes): Short {
    const short = pinned(Short.default());
    const all = short.bytes;
    const count = Math.min(8, text.length);
    for (let i = 0; i < count; i++) {
      const from = text[i];
      all[i] = from;
      short.len = (short.len + 1) & 255;
    }
    return short.copy();
  }

  asBytes(this: Pinned<Short>): Bytes {
    "use inline";
    return this.len <= 8 ? cut(this.bytes, 0, this.len) : NOTHING;
  }

  /** The UTF-16 code unit `unit`, in WTF-8. */
  static fromUnit(unit: u32): Short {
    if (unit < 128) return Short.new(oneByte(unit & 255));
    if (unit >= 128 && unit < 0x800) return Short.new(twoBytes(192 | ((unit >>> 6) & 255), 128 | (unit & 63)));
    return Short.new(listed([224 | ((unit >>> 12) & 15), 128 | ((unit >>> 6) & 63), 128 | (unit & 63)]));
  }

  /** `regex.flags`, which has them in alphabetical order. */
  static fromFlags(flags: Bytes): Short {
    "use inline";
    const short = pinned(Short.new(flags));
    sortSliceUnstable_U8(cut(short.bytes, 0, short.len));
    return short.copy();
  }
}

/** `offset` the way ESLint counts: in UTF-16 code units, not counting a byte order mark. */
function utf16Offset(file: File, offset: u32): number {
  const units = wtf8LenUtf16(slice(file, Span.new(0, offset)));
  return Math.max(units - bitOf(hasBom(file)), 0);
}

/** `text[index]` */
function unitAt(text: Bytes, index: u32): Pinned<Short> | null {
  let at: u32 = 0;
  let iterator = wtf8Codepoints(text);
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const c = result[1];
    const width = codepointLenUtf16(c);
    if (index < (at + width) >>> 0)
      return Short.fromUnit(width === 1 ? c : (index - at) >>> 0 === 0 ? 55296 + ((c - 0x10000) >>> 10) : 56320 + ((c - 0x10000) & 0x3ff));
    at = (at + width) >>> 0;
  }
  return null;
}

/** The value of `entry`'s field in `node`. `node` must be of the type that `entry` belongs to. */
export function valFromField(node: VNode, entry: FieldEntry, dialect: Dialect): Val {
  if (!entry.isIn(dialect)) return { kind: ValKind.Undefined };
  const value = entry.get(node);
  switch (value.kind) {
    case ValueKind.Undefined:
      return { kind: ValKind.Undefined };
    case ValueKind.Null:
      return { kind: ValKind.Null };
    case ValueKind.Bool:
      return { kind: ValKind.Bool, value: value.value };
    case ValueKind.Number:
      return { kind: ValKind.Number, value: value.value };
    case ValueKind.Str:
      return { kind: ValKind.Str, value: value.value };
    case ValueKind.Regex: {
      const pattern = value.pattern;
      const flags = value.flags;
      return { kind: ValKind.Regex, pattern, flags };
    }
    case ValueKind.BigInt: {
      const digits = value.value;
      return { kind: ValKind.BigInt, value: digits };
    }
    case ValueKind.Object: {
      const object = value.value;
      return { kind: ValKind.Object, value: object };
    }
    case ValueKind.Node: {
      const node = value.value;
      return { kind: ValKind.Node, value: node };
    }
    case ValueKind.Nodes:
      return { kind: ValKind.List, first: node, second: entry };
  }
}

/** The elements, if it's a list. */
export function valElements(self: Val): Pinned<Nodes> | null {
  if (self.kind === ValKind.List) {
    const { first: node, second: entry } = self;
    const value = entry.get(node);
    if (value.kind === ValueKind.Nodes) {
      const nodes = pinned(value.value.copy());
      return nodes.copy();
    }
    return null;
  }
  return null;
}

/** `value == null` */
export function valIsNullish(self: Val): boolean {
  "use inline";
  if (self.kind === ValKind.Undefined || self.kind === ValKind.Null) return true;
  return false;
}

/** `typeof value` */
export function valJsType(self: Val): JsType {
  return JS_TYPE_TABLE[self.kind];
}

/** `value[key]`, for a value that isn't nullish. */
export function valGet(self: Val, key: Key, dialect: Dialect): Val {
  const property = key.property;
  switch (self.kind) {
    case ValKind.Node: {
      if (property.kind === PropertyKind.Type) {
        const node = self.value;
        return { kind: ValKind.Str, value: bytesNear(nodeTypeName(node.nodeType())) };
      }
      if (property.kind === PropertyKind.Parent) {
        const node = self.value;
        const parent = node.parent();
        return parent !== null ? { kind: ValKind.Node, value: parent } : { kind: ValKind.Null };
      }
      if (property.kind === PropertyKind.Range) {
        const node = self.value;
        return { kind: ValKind.Range, value: node };
      }
      if (property.kind === PropertyKind.Loc) {
        const node = self.value;
        return { kind: ValKind.Loc, value: node };
      }
      if (property.kind === PropertyKind.Start) {
        const node = self.value;
        if (hasStartEnd(node.file())) return { kind: ValKind.Number, value: utf16Offset(node.file(), node.span().start) };
      }
      if (property.kind === PropertyKind.End) {
        const node = self.value;
        if (hasStartEnd(node.file())) return { kind: ValKind.Number, value: utf16Offset(node.file(), node.span().end) };
      }
      const node = self.value;
      const keyField = key.field;
      const entry = keyField !== null ? nodeTypeField(node.nodeType(), keyField) : null;
      return entry !== null ? valFromField(node, entry, dialect) : { kind: ValKind.Undefined };
    }
    case ValKind.List:
      if (property.kind === PropertyKind.Length) {
        const nodes = valElements(self);
        return { kind: ValKind.Number, value: nodes !== null ? nodes.len() : 0 };
      }
      if (property.kind === PropertyKind.Index) {
        const index = property.value;
        const nodes = valElements(self);
        const node = nodes !== null ? nodes.get(index) : undefined;
        if (node !== undefined && node !== null) return { kind: ValKind.Node, value: node };
        if (node !== undefined && node === null) return { kind: ValKind.Null };
        return { kind: ValKind.Undefined };
      }
      break;
    case ValKind.Str: {
      const text = self.value;
      const property = key.property;
      if (property.kind === PropertyKind.Length) return { kind: ValKind.Number, value: wtf8LenUtf16(text) };
      if (property.kind === PropertyKind.Index) {
        const index = property.value;
        const unit = unitAt(text, index);
        return unit !== null ? { kind: ValKind.Short, value: unit } : { kind: ValKind.Undefined };
      }
      return { kind: ValKind.Undefined };
    }
    case ValKind.Short: {
      const text = pinned(self.value.copy());
      const text2 = text.asBytes();
      const property = key.property;
      if (property.kind === PropertyKind.Length) return { kind: ValKind.Number, value: wtf8LenUtf16(text2) };
      if (property.kind === PropertyKind.Index) {
        const index = property.value;
        const unit = unitAt(text2, index);
        return unit !== null ? { kind: ValKind.Short, value: unit } : { kind: ValKind.Undefined };
      }
      return { kind: ValKind.Undefined };
    }
    case ValKind.Object: {
      const x = self.value;
      switch (x.kind) {
        case ObjectKind.Template:
          if (property.kind === PropertyKind.Cooked) {
            const cooked = x.cooked;
            return cooked !== null ? { kind: ValKind.Str, value: cooked } : { kind: ValKind.Null };
          }
          if (property.kind === PropertyKind.Raw) return { kind: ValKind.Str, value: x.raw };
          break;
        case ObjectKind.Regex:
          if (property.kind === PropertyKind.Pattern) return { kind: ValKind.Str, value: x.pattern };
          if (property.kind === PropertyKind.Flags) return { kind: ValKind.Str, value: x.flags };
          break;
      }
      break;
    }
    case ValKind.Regex:
      if (property.kind === PropertyKind.Source) return { kind: ValKind.Str, value: self.pattern };
      if (property.kind === PropertyKind.Flags) return { kind: ValKind.Short, value: Short.fromFlags(self.flags) };
      if (property.kind === PropertyKind.HasFlag) {
        const flags = self.flags;
        const flag = property.value;
        return { kind: ValKind.Bool, value: containsChar(flags, flag) };
      }
      if (property.kind === PropertyKind.LastIndex) return { kind: ValKind.Number, value: 0 };
      break;
    case ValKind.Range:
      if (property.kind === PropertyKind.Index && property.value === 0) {
        const node = self.value;
        return { kind: ValKind.Number, value: utf16Offset(node.file(), node.span().start) };
      }
      if (property.kind === PropertyKind.Index && property.value === 1) {
        const node = self.value;
        return { kind: ValKind.Number, value: utf16Offset(node.file(), node.span().end) };
      }
      if (property.kind === PropertyKind.Length) return { kind: ValKind.Number, value: 2 };
      break;
    case ValKind.Loc:
      if (property.kind === PropertyKind.Start) {
        const node = self.value;
        return { kind: ValKind.Position, first: node.file(), second: node.span().start };
      }
      if (property.kind === PropertyKind.End) {
        const node = self.value;
        return { kind: ValKind.Position, first: node.file(), second: node.span().end };
      }
      break;
    case ValKind.Position:
      if (property.kind === PropertyKind.Line) {
        const { first: file, second: offset } = self;
        return { kind: ValKind.Number, value: position(file, offset).line };
      }
      if (property.kind === PropertyKind.Column) {
        const { first: file, second: offset } = self;
        return { kind: ValKind.Number, value: position(file, offset).column };
      }
      break;
  }
  return { kind: ValKind.Undefined };
}

/** Calls `then` with `String(value)`. */
export function valWithString<R>(self: Val, then: (a: Bytes) => R): R {
  switch (self.kind) {
    case ValKind.Undefined:
      return then(letters("undefined"));
    case ValKind.Null:
      return then(letters("null"));
    case ValKind.Bool:
      if (self.value) return then(letters("true"));
      if (!(self.value as boolean)) return then(letters("false"));
      unreachable();
    case ValKind.Number:
      return then(numberToString(self.value).bytes());
    case ValKind.Str: {
      const text = self.value;
      return then(text);
    }
    case ValKind.BigInt: {
      const text = self.value;
      return then(text);
    }
    case ValKind.Short: {
      const text = pinned(self.value.copy());
      return then(text.asBytes());
    }
    case ValKind.Object:
    case ValKind.Node:
    case ValKind.Loc:
    case ValKind.Position:
      return then(letters("[object Object]"));
    case ValKind.Regex: {
      const { pattern, flags } = self;
      return then(concat(letters("/"), pattern, letters("/"), Short.fromFlags(flags).asBytes()).bytes());
    }
    case ValKind.List:
    case ValKind.Range:
      return then(valJoined(self).bytes());
  }
}

/** `String(value)` for an array. */
function valJoined(self: Val): Buf {
  if (self.kind === ValKind.Range) {
    const node = self.value;
    const file = node.file();
    const span = node.span();
    const joined2 = pinned(numberToString(utf16Offset(file, span.start)));
    joined2.push(ch(","));
    joined2.add(numberToString(utf16Offset(file, span.end)).bytes());
    return joined2.moved();
  }
  const joined2 = pinned(new Buf());
  const nodes = valElements(self);
  const all: Lasting<Pinned<Nodes>[]> = nodes !== null ? [nodes] : [];
  let count = 0;
  for (const part of all) {
    const iterator = pinned(part.copy());
    for (let node = iterator.next(); node !== undefined; node = iterator.next()) {
      const i = count++;
      if (i > 0) joined2.push(ch(","));
      if (node !== null) joined2.addText("[object Object]");
    }
  }
  return joined2.moved();
}

/** `String(value) === String(literal)` */
export function valEquals(self: Val, literal: Literal): boolean {
  let text: Bytes;
  switch (self.kind) {
    case ValKind.Str:
      text = self.value;
      break;
    case ValKind.BigInt:
      text = self.value;
      break;
    case ValKind.Undefined:
      return literal.names.kind === NamesKind.Undefined;
    case ValKind.Null:
      return literal.names.kind === NamesKind.Null;
    case ValKind.Bool: {
      const value = self.value;
      return equalsNames(literal.names, { kind: NamesKind.Bool, value });
    }
    case ValKind.Number: {
      const value = self.value;
      return (
        literal.names.kind === NamesKind.Number &&
        (value === literal.number || (!rawEquals(value, value) && !rawEquals(literal.number, literal.number)))
      );
    }
    case ValKind.Object:
    case ValKind.Node:
    case ValKind.Loc:
    case ValKind.Position:
      return literal.names.kind === NamesKind.Object;
    case ValKind.Short:
    case ValKind.Regex:
    case ValKind.List:
    case ValKind.Range:
      return valWithString<boolean>(self, text => isSame(text, literal.text));
  }
  return isSame(text, literal.text);
}

/** How `value` compares to `literal` for `<` and the like. `null` if one of them is `NaN`. */
export function valCompare(self: Val, literal: Literal): int | null {
  let number: number;
  matched: {
    switch (self.kind) {
      case ValKind.Undefined:
        number = floatOf(0x7ff8000000000000n);
        break matched;
      case ValKind.Null:
        number = 0;
        break matched;
      case ValKind.Bool:
        number = bitOf(self.value);
        break matched;
      case ValKind.Number:
        number = self.value;
        break matched;
      case ValKind.BigInt: {
        const digits = self.value;
        number = jsStringToNumber(digits);
        break matched;
      }
    }
    if (literal.isNumber) {
      // Objects are converted to strings first.
      number = valWithString(self, jsStringToNumber);
      break matched;
    }
    return valWithString<int>(self, text => orderUtf16(text, literal.text));
  }
  return orderOfFloats(number, literal.number);
}
