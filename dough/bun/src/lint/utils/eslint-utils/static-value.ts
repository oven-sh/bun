"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiDigit, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { numberIsSignNegative } from "../../../../rust/formatting.ts";
import { i128OfFloat, orderOfFloats, toDigit, usizeOf } from "../../../../rust/integers.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { bitOf, ch, floatOf, int, letters, rawEquals, u64, wrapU64 } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { immutableLastIndexOfChar, orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { pushWtf8 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type BuiltinsBuiltin, builtinIsCallable, builtinIsPrototype, builtinName } from "./builtins.ts";
import { numberToString } from "../text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

function cloneStaticSymbol(staticSymbol: StaticSymbol): StaticSymbol {
  switch (staticSymbol.kind) {
    case StaticSymbolKind.WellKnown:
      return { kind: StaticSymbolKind.WellKnown, value: staticSymbol.value };
    case StaticSymbolKind.Registered: {
      const cow = staticSymbol.value;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      return { kind: StaticSymbolKind.Registered, value: cow2 };
    }
  }
}

export function cloneStaticValue(staticValue: StaticValue): StaticValue {
  switch (staticValue.kind) {
    case StaticValueKind.Undefined:
      return { kind: StaticValueKind.Undefined };
    case StaticValueKind.Null:
      return { kind: StaticValueKind.Null };
    case StaticValueKind.Bool:
      return { kind: StaticValueKind.Bool, value: staticValue.value };
    case StaticValueKind.Number:
      return { kind: StaticValueKind.Number, value: staticValue.value };
    case StaticValueKind.String: {
      const cow = staticValue.value;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      return { kind: StaticValueKind.String, value: cow2 };
    }
    case StaticValueKind.BigInt:
      return { kind: StaticValueKind.BigInt, value: staticValue.value };
    case StaticValueKind.Symbol:
      return { kind: StaticValueKind.Symbol, value: cloneStaticSymbol(staticValue.value) };
    case StaticValueKind.Regex: {
      const pattern = staticValue.pattern;
      const cow: Cow<Bytes, Pinned<Buf>> = pattern.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: pattern.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(pattern.value.bytes())) };
      const flags: Cow<Bytes, Pinned<Buf>> = staticValue.flags;
      const flagsCow: Cow<Bytes, Pinned<Buf>> = flags.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: flags.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(flags.value.bytes())) };
      return { kind: StaticValueKind.Regex, pattern: cow, flags: flagsCow };
    }
    case StaticValueKind.Array:
      return { kind: StaticValueKind.Array, value: pinned(vecOf(staticValue.value.all().map(x => cloneStaticValue(x)))) };
    case StaticValueKind.Hole:
      return { kind: StaticValueKind.Hole };
    case StaticValueKind.Object:
      return {
        kind: StaticValueKind.Object,
        value: pinned(vecOf(staticValue.value.all().map(x => [clonePropertyKey(x[0]), cloneStaticValue(x[1])]))),
      };
    case StaticValueKind.Map:
      return {
        kind: StaticValueKind.Map,
        value: pinned(vecOf(staticValue.value.all().map(x => [cloneStaticValue(x[0]), cloneStaticValue(x[1])]))),
      };
    case StaticValueKind.Set:
      return { kind: StaticValueKind.Set, value: pinned(vecOf(staticValue.value.all().map(x => cloneStaticValue(x)))) };
    case StaticValueKind.Iterator:
      return {
        kind: StaticValueKind.Iterator,
        first: staticValue.first,
        second: pinned(vecOf(staticValue.second.all().map(x => cloneStaticValue(x)))),
      };
    case StaticValueKind.Wrapper:
      return { kind: StaticValueKind.Wrapper, value: boxed<StaticValue>(cloneStaticValue(staticValue.value.value)) };
    case StaticValueKind.Builtin:
      return { kind: StaticValueKind.Builtin, value: staticValue.value };
  }
}

export function clonePropertyKey(propertyKey: PropertyKey): PropertyKey {
  switch (propertyKey.kind) {
    case PropertyKeyKind.String: {
      const cow = propertyKey.value;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      return { kind: PropertyKeyKind.String, value: cow2 };
    }
    case PropertyKeyKind.Symbol:
      return { kind: PropertyKeyKind.Symbol, value: cloneStaticSymbol(propertyKey.value) };
  }
}

function equalsStaticSymbol(staticSymbol: StaticSymbol, staticSymbol2: StaticSymbol): boolean {
  switch (staticSymbol.kind) {
    case StaticSymbolKind.WellKnown:
      return staticSymbol2.kind === StaticSymbolKind.WellKnown && staticSymbol.value === staticSymbol2.value;
    case StaticSymbolKind.Registered:
      return (
        staticSymbol2.kind === StaticSymbolKind.Registered && isSame(cowDeref_U8s(staticSymbol.value), cowDeref_U8s(staticSymbol2.value))
      );
  }
}

function equalsStaticValue(staticValue: StaticValue, staticValue2: StaticValue): boolean {
  switch (staticValue.kind) {
    case StaticValueKind.Undefined:
      return staticValue2.kind === StaticValueKind.Undefined;
    case StaticValueKind.Null:
      return staticValue2.kind === StaticValueKind.Null;
    case StaticValueKind.Bool:
      return staticValue2.kind === StaticValueKind.Bool && staticValue.value === staticValue2.value;
    case StaticValueKind.Number:
      return staticValue2.kind === StaticValueKind.Number && staticValue.value === staticValue2.value;
    case StaticValueKind.String:
      return staticValue2.kind === StaticValueKind.String && isSame(cowDeref_U8s(staticValue.value), cowDeref_U8s(staticValue2.value));
    case StaticValueKind.BigInt:
      return staticValue2.kind === StaticValueKind.BigInt && staticValue.value.equals(staticValue2.value);
    case StaticValueKind.Symbol:
      return staticValue2.kind === StaticValueKind.Symbol && equalsStaticSymbol(staticValue.value, staticValue2.value);
    case StaticValueKind.Regex:
      return (
        staticValue2.kind === StaticValueKind.Regex &&
        isSame(cowDeref_U8s(staticValue.pattern), cowDeref_U8s(staticValue2.pattern)) &&
        isSame(cowDeref_U8s(staticValue.flags), cowDeref_U8s(staticValue2.flags))
      );
    case StaticValueKind.Array:
      return (
        staticValue2.kind === StaticValueKind.Array &&
        isSameList(staticValue.value.all(), staticValue2.value.all(), (x, y) => equalsStaticValue(x, y))
      );
    case StaticValueKind.Hole:
      return staticValue2.kind === StaticValueKind.Hole;
    case StaticValueKind.Object:
      return (
        staticValue2.kind === StaticValueKind.Object &&
        isSameList(
          staticValue.value.all(),
          staticValue2.value.all(),
          (x, y) => equalsPropertyKey(x[0], y[0]) && equalsStaticValue(x[1], y[1]),
        )
      );
    case StaticValueKind.Map:
      return (
        staticValue2.kind === StaticValueKind.Map &&
        isSameList(
          staticValue.value.all(),
          staticValue2.value.all(),
          (x, y) => equalsStaticValue(x[0], y[0]) && equalsStaticValue(x[1], y[1]),
        )
      );
    case StaticValueKind.Set:
      return (
        staticValue2.kind === StaticValueKind.Set &&
        isSameList(staticValue.value.all(), staticValue2.value.all(), (x, y) => equalsStaticValue(x, y))
      );
    case StaticValueKind.Iterator:
      return (
        staticValue2.kind === StaticValueKind.Iterator &&
        staticValue.first === staticValue2.first &&
        isSameList(staticValue.second.all(), staticValue2.second.all(), (x, y) => equalsStaticValue(x, y))
      );
    case StaticValueKind.Wrapper:
      return staticValue2.kind === StaticValueKind.Wrapper && equalsStaticValue(staticValue.value.value, staticValue2.value.value);
    case StaticValueKind.Builtin:
      return staticValue2.kind === StaticValueKind.Builtin && staticValue.value === staticValue2.value;
  }
}

export function equalsPropertyKey(propertyKey: PropertyKey, propertyKey2: PropertyKey): boolean {
  switch (propertyKey.kind) {
    case PropertyKeyKind.String:
      return propertyKey2.kind === PropertyKeyKind.String && isSame(cowDeref_U8s(propertyKey.value), cowDeref_U8s(propertyKey2.value));
    case PropertyKeyKind.Symbol:
      return propertyKey2.kind === PropertyKeyKind.Symbol && equalsStaticSymbol(propertyKey.value, propertyKey2.value);
  }
}

function getValueOfStaticValue(staticValue: StaticValue): Wide {
  switch (staticValue.kind) {
    case StaticValueKind.BigInt:
      return staticValue.value;
    default:
      unreachable();
  }
}

function getValueOfStaticValue_2(staticValue: StaticValue): Cow<Bytes, Pinned<Buf>> {
  switch (staticValue.kind) {
    case StaticValueKind.String:
      return staticValue.value;
    default:
      unreachable();
  }
}

function getValueOfStaticValue_3(staticValue: StaticValue): number {
  switch (staticValue.kind) {
    case StaticValueKind.Number:
      return staticValue.value;
    default:
      unreachable();
  }
}

/** Why an expression has no static value. */
export const enum Stop {
  /** Upstream's `null`: this expression's value isn't known. */
  NotStatic,
  /**
   * Evaluating it throws, which upstream catches around the whole evaluation, or the value can't be computed or
   * represented here.
   */
  Abort,
}

/** JavaScript's maximum string length. Upstream computes with JavaScript, so it has no value where that throws. */
export const MAX_LEN: usize = 0x1fffffe8;

/** A symbol whose identity is known. */
export const enum StaticSymbolKind {
  /** `Symbol.iterator` is `WellKnown("iterator")`. */
  WellKnown,
  /** `Symbol.for(key)` */
  Registered,
}
export type StaticSymbol =
  | { readonly kind: StaticSymbolKind.WellKnown; readonly value: string }
  | { readonly kind: StaticSymbolKind.Registered; readonly value: Cow<Bytes, Pinned<Buf>> };

/** `symbol.description` */
export function staticSymbolDescription(self: StaticSymbol): Cow<Bytes, Pinned<Buf>> {
  if (self.kind === StaticSymbolKind.WellKnown) {
    const name = self.value;
    return { kind: CowKind.Owned, value: pinned(concat(letters("Symbol."), bytesNear(name))) };
  }
  const key = self.value;
  return { kind: CowKind.Borrowed, value: cowDeref_U8s(key) };
}

/** A property's name. */
export const enum PropertyKeyKind {
  String,
  Symbol,
}
export type PropertyKey =
  | { readonly kind: PropertyKeyKind.String; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: PropertyKeyKind.Symbol; readonly value: StaticSymbol };

export function propertyKeyAsStr(self: PropertyKey): Bytes | null {
  "use inline";
  if (self.kind === PropertyKeyKind.String) {
    const name = self.value;
    return cowDeref_U8s(name);
  }
  return null;
}

/** The index, if it's the name of an array element: `"0"`, `"1"`, .. */
export function propertyKeyAsIndex(self: PropertyKey): usize | null {
  const digits = propertyKeyAsStr(self);
  if (digits === null) return null;
  const isCanonical =
    ((digits.length === 1 && digits[0] === ch("0")) || (digits.length >= 1 && digits[0] >= ch("1") && digits[0] <= ch("9"))) &&
    digits.length <= 10;
  if (!isCanonical || !digits.every(x => isAsciiDigit(x))) return null;
  let sum: u64 = 0n;
  for (const digit of digits) sum = wrapU64(wrapU64(sum * 10n) + u64((digit - ch("0")) & 255));
  return sum < 0xffffffffn ? usizeOf(sum) : null;
}

/** The kind of collection an iterator comes from. */
export const enum IteratorKind {
  Array,
  Map,
  Set,
}

/**
 * eslint-utils' `StaticValue["value"]`: an expression's value that's known without running the program.
 *
 * `==` compares the structure and isn't JavaScript's `===`: two arrays with equal elements are equal, and `NaN` isn't
 * equal to itself.
 */
export const enum StaticValueKind {
  Undefined,
  Null,
  Bool,
  Number,
  /** UTF-8. A lone surrogate is encoded as the three bytes its code point would take. */
  String,
  /** A `bigint` that doesn't fit has no static value. */
  BigInt,
  Symbol,
  /**
   * `value instanceof RegExp`. `pattern` is `value.source`, and `flags` is `value.flags`, in that property's order:
   * `dgimsuvy`.
   */
  Regex,
  Array,
  /**
   * A missing element of a sparse array, like the first element of `[, 1]`. It only ever occurs as an element of an
   * `Array`, and it reads as `undefined`.
   */
  Hole,
  /** A plain object: its own properties, in the order of `Reflect.ownKeys`. */
  Object,
  Map,
  Set,
  /** `array.values()`, `map.entries()`, ..: the values it yields. */
  Iterator,
  /** A wrapper object around a primitive value: `new String("a")`, `new Number(1)`, `Object(1n)`. */
  Wrapper,
  /** A standard library function or object: `Math`, `Math.max`, `String`, `"".trim`. */
  Builtin,
}
export type StaticValue =
  | { readonly kind: StaticValueKind.Undefined }
  | { readonly kind: StaticValueKind.Null }
  | { readonly kind: StaticValueKind.Bool; readonly value: boolean }
  | { readonly kind: StaticValueKind.Number; readonly value: number }
  | { readonly kind: StaticValueKind.String; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: StaticValueKind.BigInt; readonly value: Wide }
  | { readonly kind: StaticValueKind.Symbol; readonly value: StaticSymbol }
  | { readonly kind: StaticValueKind.Regex; readonly pattern: Cow<Bytes, Pinned<Buf>>; readonly flags: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: StaticValueKind.Array; readonly value: Pinned<Vec<StaticValue>> }
  | { readonly kind: StaticValueKind.Hole }
  | { readonly kind: StaticValueKind.Object; readonly value: Pinned<Vec<[PropertyKey, StaticValue]>> }
  | { readonly kind: StaticValueKind.Map; readonly value: Pinned<Vec<[StaticValue, StaticValue]>> }
  | { readonly kind: StaticValueKind.Set; readonly value: Pinned<Vec<StaticValue>> }
  | { readonly kind: StaticValueKind.Iterator; readonly first: IteratorKind; readonly second: Pinned<Vec<StaticValue>> }
  | { readonly kind: StaticValueKind.Wrapper; readonly value: Gc<Ref<StaticValue>> }
  | { readonly kind: StaticValueKind.Builtin; readonly value: BuiltinsBuiltin };

function staticValueString_CowU8s(text: Cow<Bytes, Pinned<Buf>>): StaticValue {
  return { kind: StaticValueKind.String, value: text };
}

export function staticValueString_U8s(text: Bytes): StaticValue {
  "use inline";
  return { kind: StaticValueKind.String, value: { kind: CowKind.Borrowed, value: text } };
}

export function staticValueString(text: Pinned<Buf>): StaticValue {
  "use inline";
  return { kind: StaticValueKind.String, value: { kind: CowKind.Owned, value: text } };
}

/** The text, if `typeof value === "string"`. */
export function staticValueAsStr(self: StaticValue): Bytes | null {
  "use inline";
  if (self.kind === StaticValueKind.String) {
    const text = self.value;
    return cowDeref_U8s(text);
  }
  return null;
}

/** The number, if `typeof value === "number"`. */
export function staticValueAsNumber(self: StaticValue): number | null {
  "use inline";
  if (self.kind === StaticValueKind.Number) return self.value;
  return null;
}

/** `(value.source, value.flags)`, if `value instanceof RegExp`. */
export function staticValueAsRegex(self: StaticValue): [Bytes, Bytes] | null {
  "use inline";
  if (self.kind === StaticValueKind.Regex) {
    const { pattern, flags } = self;
    return [cowDeref_U8s(pattern), cowDeref_U8s(flags)];
  }
  return null;
}

/** The symbol, if `typeof value === "symbol"`. */
export function staticValueAsSymbol(self: StaticValue): StaticSymbol | null {
  "use inline";
  if (self.kind === StaticValueKind.Symbol) return self.value;
  return null;
}

/** `value == null` */
export function staticValueIsNullish(self: StaticValue): boolean {
  "use inline";
  if (self.kind === StaticValueKind.Undefined || self.kind === StaticValueKind.Null || self.kind === StaticValueKind.Hole) return true;
  return false;
}

/** `Boolean(value)` */
export function staticValueIsTruthy(self: StaticValue): boolean {
  switch (self.kind) {
    case StaticValueKind.Undefined:
    case StaticValueKind.Null:
    case StaticValueKind.Hole:
      return false;
    case StaticValueKind.Bool:
      return self.value;
    case StaticValueKind.Number: {
      const n = self.value;
      return n !== 0 && rawEquals(n, n);
    }
    case StaticValueKind.String: {
      const text = self.value;
      return cowDeref_U8s(text).length !== 0;
    }
    case StaticValueKind.BigInt:
      return !self.value.isZero();
    default:
      return true;
  }
}

/** `typeof value` */
export function staticValueTypeOf(self: StaticValue): string {
  switch (self.kind) {
    case StaticValueKind.Undefined:
    case StaticValueKind.Hole:
      return "undefined";
    case StaticValueKind.Bool:
      return "boolean";
    case StaticValueKind.Number:
      return "number";
    case StaticValueKind.String:
      return "string";
    case StaticValueKind.BigInt:
      return "bigint";
    case StaticValueKind.Symbol:
      return "symbol";
    case StaticValueKind.Builtin: {
      const builtin = self.value;
      if (builtinIsCallable(builtin)) return "function";
      break;
    }
  }
  return "object";
}

/** True if it's an object or a function, not a primitive value. */
export function staticValueIsObject(self: StaticValue): boolean {
  switch (self.kind) {
    case StaticValueKind.Regex:
    case StaticValueKind.Array:
    case StaticValueKind.Object:
    case StaticValueKind.Map:
    case StaticValueKind.Set:
    case StaticValueKind.Iterator:
    case StaticValueKind.Wrapper:
    case StaticValueKind.Builtin:
      return true;
    default:
      return false;
  }
}

/** `String(value)`. `null` if that throws. */
export function staticValueToJsString(self: StaticValue): Cow<Bytes, Pinned<Buf>> | null {
  if (self.kind === StaticValueKind.Symbol) {
    const symbol = self.value;
    return { kind: CowKind.Owned, value: pinned(concat(letters("Symbol("), cowDeref_U8s(staticSymbolDescription(symbol)), letters(")"))) };
  }
  const string2 = staticValueToString(self);
  if (string2 instanceof ThrownStaticValueStop) return null;
  return string2;
}

/** `Number(value)`. `null` if that throws. */
export function staticValueToJsNumber(self: StaticValue): number | null {
  const primitive2 = staticValueToPrimitive(self);
  const result = primitive2 instanceof ThrownStaticValueStop ? null : primitive2;
  if (result === null) return null;
  if (result.kind === StaticValueKind.BigInt) {
    const n = result.value;
    return n.signedNumber();
  }
  const primitive = result as StaticValue;
  const primitiveNumber = staticValueToNumber(primitive);
  if (primitiveNumber instanceof ThrownStaticValueStop) return null;
  return primitiveNumber;
}

/** `a === b`. `null` if that can't be determined, as for two objects with the same structure. */
export function staticValueJsStrictEquals(self: StaticValue, other: StaticValue): boolean | null {
  "use inline";
  const equals = staticValueStrictEquals(self, other);
  if (equals instanceof ThrownStaticValueStop) return null;
  return equals;
}

/** `a == b`. `null` if a conversion throws, or if it can't be determined. */
export function staticValueJsLooseEquals(self: StaticValue, other: StaticValue): boolean | null {
  "use inline";
  const equals = staticValueLooseEquals(self, other);
  if (equals instanceof ThrownStaticValueStop) return null;
  return equals;
}

/**
 * How `a` compares with `b` for `<`, `<=`, `>` and `>=`. `Some(None)` if one is `NaN`, which makes all four false.
 * `null` if a conversion throws.
 */
export function staticValueJsCompare(self: StaticValue, other: StaticValue): int | null | undefined {
  "use inline";
  const otherCompare = staticValueCompare(self, other);
  if (otherCompare instanceof ThrownStaticValueStop) return undefined;
  return otherCompare;
}

/** `ToPrimitive`. The objects here have no `valueOf` that returns a primitive value, so the hint doesn't matter. */
export function staticValueToPrimitive(self: StaticValue): StaticValue | ThrownStaticValueStop {
  let text: Bytes;
  matched: {
    switch (self.kind) {
      case StaticValueKind.Hole:
        return { kind: StaticValueKind.Undefined };
      case StaticValueKind.Wrapper: {
        const primitive = self.value;
        return cloneStaticValue(primitive.value);
      }
      case StaticValueKind.Array: {
        const text = join(self.value.all(), letters(","));
        if (text instanceof ThrownStaticValueStop) return text;
        return staticValueString_CowU8s(text);
      }
      case StaticValueKind.Regex: {
        const { pattern, flags } = self;
        return staticValueString(concat(letters("/"), cowDeref_U8s(pattern), letters("/"), cowDeref_U8s(flags)));
      }
      case StaticValueKind.Object: {
        const properties = self.value;
        const found = properties.all().some(([key]) => {
          const propertyKey = key;
          if (propertyKey.kind === PropertyKeyKind.String) {
            const name = propertyKey.value;
            const x = cowDeref_U8s(name);
            if (isText(x, "toString") || isText(x, "valueOf")) return true;
            return false;
          }
          const symbol = propertyKey.value;
          if (symbol.kind === StaticSymbolKind.WellKnown && (symbol.value === "toPrimitive" || symbol.value === "toStringTag")) return true;
          return false;
        });
        if (found) return new ThrownStaticValueStop(Stop.Abort);
        text = letters("[object Object]");
        break matched;
      }
      case StaticValueKind.Map:
        text = letters("[object Map]");
        break matched;
      case StaticValueKind.Set:
        text = letters("[object Set]");
        break matched;
      case StaticValueKind.Iterator:
        switch (self.first) {
          case IteratorKind.Array:
            text = letters("[object Array Iterator]");
            break matched;
          case IteratorKind.Map:
            text = letters("[object Map Iterator]");
            break matched;
          case IteratorKind.Set:
            text = letters("[object Set Iterator]");
            break matched;
        }
        break;
      case StaticValueKind.Builtin: {
        const builtin = self.value;
        if (builtinIsCallable(builtin)) {
          // The way V8 prints it.
          const name = bytesNear(builtinName(builtin));
          const lastIndex = immutableLastIndexOfChar(name, ch("."));
          const name2 = lastIndex !== null ? cut(name, lastIndex + 1) : name;
          return staticValueString(concat(letters("function "), name2, letters("() { [native code] }")));
        }
        const builtin2 = self.value;
        if (builtinIsPrototype(builtin2)) return new ThrownStaticValueStop(Stop.Abort);
        const builtin3 = self.value;
        return staticValueString(concat(letters("[object "), bytesNear(builtinName(builtin3)), letters("]")));
      }
    }
    return cloneStaticValue(self);
  }
  return staticValueString_U8s(text);
}

/** `ToString`, which throws for a symbol. */
export function staticValueToString(self: StaticValue): Cow<Bytes, Pinned<Buf>> | ThrownStaticValueStop {
  let text: Bytes;
  matched: {
    switch (self.kind) {
      case StaticValueKind.Undefined:
      case StaticValueKind.Hole:
        text = letters("undefined");
        break matched;
      case StaticValueKind.Null:
        text = letters("null");
        break matched;
      case StaticValueKind.Bool:
        if (self.value) {
          text = letters("true");
          break matched;
        }
        if (!(self.value as boolean)) {
          text = letters("false");
          break matched;
        }
        break;
      case StaticValueKind.Number: {
        const n = self.value;
        return { kind: CowKind.Owned, value: numberToString(n) };
      }
      case StaticValueKind.String: {
        const text = self.value;
        const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: text.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
        return cow;
      }
      case StaticValueKind.BigInt: {
        const n = self.value;
        return { kind: CowKind.Owned, value: Buf.ofText(n.signedText()) };
      }
      case StaticValueKind.Symbol:
        return new ThrownStaticValueStop(Stop.Abort);
    }
    const staticValue2 = staticValueToPrimitive(self);
    if (staticValue2 instanceof ThrownStaticValueStop) return staticValue2;
    const string2 = staticValueToString(staticValue2);
    if (string2 instanceof ThrownStaticValueStop) return string2;
    return string2;
  }
  return { kind: CowKind.Borrowed, value: text };
}

/** `ToNumber`, which throws for a symbol and for a `bigint`. */
export function staticValueToNumber(self: StaticValue): number | ThrownStaticValueStop {
  switch (self.kind) {
    case StaticValueKind.Undefined:
    case StaticValueKind.Hole:
      return floatOf(0x7ff8000000000000n);
    case StaticValueKind.Null:
      return 0;
    case StaticValueKind.Bool:
      return bitOf(self.value) as number;
    case StaticValueKind.Number:
      return self.value;
    case StaticValueKind.String: {
      const text = self.value;
      return jsStringToNumber(cowDeref_U8s(text));
    }
    case StaticValueKind.BigInt:
    case StaticValueKind.Symbol:
      return new ThrownStaticValueStop(Stop.Abort);
    default: {
      const staticValue2 = staticValueToPrimitive(self);
      if (staticValue2 instanceof ThrownStaticValueStop) return staticValue2;
      const number2 = staticValueToNumber(staticValue2);
      if (number2 instanceof ThrownStaticValueStop) return number2;
      return number2;
    }
  }
}

/** `ToIntegerOrInfinity` */
export function staticValueToInteger(self: StaticValue): number | ThrownStaticValueStop {
  "use inline";
  const n = staticValueToNumber(self);
  if (n instanceof ThrownStaticValueStop) return n;
  return !rawEquals(n, n) ? 0 : Math.trunc(+n) + 0;
}

/** `ToPropertyKey` */
export function staticValueToPropertyKey(self: StaticValue): PropertyKey | ThrownStaticValueStop {
  const primitive = staticValueToPrimitive(self);
  if (primitive instanceof ThrownStaticValueStop) return primitive;
  if (primitive.kind === StaticValueKind.Symbol) {
    const symbol = primitive.value;
    return { kind: PropertyKeyKind.Symbol, value: symbol };
  }
  const primitiveString = staticValueToString(primitive);
  if (primitiveString instanceof ThrownStaticValueStop) return primitiveString;
  return { kind: PropertyKeyKind.String, value: primitiveString };
}

/** `a === b` */
export function staticValueStrictEquals(self: StaticValue, other: StaticValue): boolean | ThrownStaticValueStop {
  switch (self.kind) {
    case StaticValueKind.Undefined:
    case StaticValueKind.Hole:
      if (other.kind === StaticValueKind.Undefined || other.kind === StaticValueKind.Hole) return true;
      break;
    case StaticValueKind.Null:
      if (other.kind === StaticValueKind.Null) return true;
      break;
    case StaticValueKind.Bool:
      if (other.kind === StaticValueKind.Bool) return self.value === other.value;
      break;
    case StaticValueKind.Number:
      if (other.kind === StaticValueKind.Number) return self.value === other.value;
      break;
    case StaticValueKind.String:
      if (other.kind === StaticValueKind.String) {
        const a = self.value;
        const b = other.value;
        return isSame(cowDeref_U8s(a), cowDeref_U8s(b));
      }
      break;
    case StaticValueKind.BigInt:
      if (other.kind === StaticValueKind.BigInt) return self.value.equals(other.value);
      break;
    case StaticValueKind.Symbol:
      if (other.kind === StaticValueKind.Symbol) return equalsStaticSymbol(self.value, other.value);
      break;
    case StaticValueKind.Builtin:
      if (other.kind === StaticValueKind.Builtin) {
        // Both may come from the same literal, which is one object.
        return self.value === other.value;
      }
      break;
    case StaticValueKind.Regex:
      if (other.kind === StaticValueKind.Regex && equalsStaticValue(self, other)) return new ThrownStaticValueStop(Stop.Abort);
      break;
  }
  // Any other object is created again each time its expression is evaluated.
  return false;
}

/** `SameValueZero` */
export function staticValueSameValueZero(self: StaticValue, other: StaticValue): boolean | ThrownStaticValueStop {
  if (self.kind === StaticValueKind.Number && other.kind === StaticValueKind.Number) {
    const a = self.value;
    const b = other.value;
    if (!rawEquals(a, a) && !rawEquals(b, b)) return true;
  }
  const result = staticValueStrictEquals(self, other);
  if (result instanceof ThrownStaticValueStop) return result;
  return result;
}

/** `Object.is(a, b)` */
export function staticValueSameValue(self: StaticValue, other: StaticValue): boolean | ThrownStaticValueStop {
  if (self.kind === StaticValueKind.Number && other.kind === StaticValueKind.Number) {
    const a = self.value;
    const b = other.value;
    if (a === 0 && b === 0) return numberIsSignNegative(+a) === numberIsSignNegative(+b);
  }
  const result = staticValueSameValueZero(self, other);
  if (result instanceof ThrownStaticValueStop) return result;
  return result;
}

/** `a == b` */
export function staticValueLooseEquals(self: StaticValue, other: StaticValue): boolean | ThrownStaticValueStop {
  if (staticValueIsNullish(self) || staticValueIsNullish(other)) return staticValueIsNullish(self) && staticValueIsNullish(other);
  if (self.kind === StaticValueKind.Number && other.kind === StaticValueKind.String) {
    const a = self.value;
    const result = staticValueToNumber(other);
    if (result instanceof ThrownStaticValueStop) return result;
    return a === result;
  }
  if (self.kind === StaticValueKind.String && other.kind === StaticValueKind.Number) {
    const b = other.value;
    const result = staticValueToNumber(self);
    if (result instanceof ThrownStaticValueStop) return result;
    return result === b;
  }
  if (
    (self.kind === StaticValueKind.BigInt && other.kind === StaticValueKind.String) ||
    (self.kind === StaticValueKind.String && other.kind === StaticValueKind.BigInt)
  ) {
    const a =
      self.kind === StaticValueKind.BigInt && other.kind === StaticValueKind.String
        ? getValueOfStaticValue(self)
        : self.kind === StaticValueKind.String && other.kind === StaticValueKind.BigInt
          ? getValueOfStaticValue(other)
          : unreachable();
    const b =
      self.kind === StaticValueKind.BigInt && other.kind === StaticValueKind.String
        ? getValueOfStaticValue_2(other)
        : self.kind === StaticValueKind.String && other.kind === StaticValueKind.BigInt
          ? getValueOfStaticValue_2(self)
          : unreachable();
    const result = stringToBigint(cowDeref_U8s(b));
    if (result instanceof ThrownStaticValueStop) return result;
    return result !== null && result.equals(a);
  }
  if (self.kind === StaticValueKind.Bool) {
    const result = staticValueToNumber(self);
    if (result instanceof ThrownStaticValueStop) return result;
    const equals = staticValueLooseEquals({ kind: StaticValueKind.Number, value: result }, other);
    if (equals instanceof ThrownStaticValueStop) return equals;
    return equals;
  }
  if (other.kind === StaticValueKind.Bool) {
    const result = staticValueToNumber(other);
    if (result instanceof ThrownStaticValueStop) return result;
    const equals = staticValueLooseEquals(self, { kind: StaticValueKind.Number, value: result });
    if (equals instanceof ThrownStaticValueStop) return equals;
    return equals;
  }
  if (
    (self.kind === StaticValueKind.BigInt && other.kind === StaticValueKind.Number) ||
    (self.kind === StaticValueKind.Number && other.kind === StaticValueKind.BigInt)
  ) {
    const a =
      self.kind === StaticValueKind.BigInt && other.kind === StaticValueKind.Number
        ? getValueOfStaticValue(self)
        : self.kind === StaticValueKind.Number && other.kind === StaticValueKind.BigInt
          ? getValueOfStaticValue(other)
          : unreachable();
    const b =
      self.kind === StaticValueKind.BigInt && other.kind === StaticValueKind.Number
        ? getValueOfStaticValue_3(other)
        : self.kind === StaticValueKind.Number && other.kind === StaticValueKind.BigInt
          ? getValueOfStaticValue_3(self)
          : unreachable();
    return compareBigintWithNumber(a, b) === 0;
  }
  if (staticValueIsObject(self) && !staticValueIsObject(other)) {
    const staticValue2 = staticValueToPrimitive(self);
    if (staticValue2 instanceof ThrownStaticValueStop) return staticValue2;
    const equals = staticValueLooseEquals(staticValue2, other);
    if (equals instanceof ThrownStaticValueStop) return equals;
    return equals;
  }
  if (!staticValueIsObject(self) && staticValueIsObject(other)) {
    const result = staticValueToPrimitive(other);
    if (result instanceof ThrownStaticValueStop) return result;
    const equals = staticValueLooseEquals(self, result);
    if (equals instanceof ThrownStaticValueStop) return equals;
    return equals;
  }
  const result = staticValueStrictEquals(self, other);
  if (result instanceof ThrownStaticValueStop) return result;
  return result;
}

/**
 * `IsLessThan` in both directions at once: how `a` compares with `b`. `null` if one is `NaN`, which makes `<`,
 * `<=`, `>` and `>=` all false.
 */
export function staticValueCompare(self: StaticValue, other: StaticValue): int | null | ThrownStaticValueStop {
  const a = staticValueToPrimitive(self);
  if (a instanceof ThrownStaticValueStop) return a;
  const b = staticValueToPrimitive(other);
  if (b instanceof ThrownStaticValueStop) return b;
  if (a.kind === StaticValueKind.String && b.kind === StaticValueKind.String) {
    const a2 = a.value;
    const b2 = b.value;
    return orderUtf16(cowDeref_U8s(a2), cowDeref_U8s(b2));
  }
  if (a.kind === StaticValueKind.BigInt && b.kind === StaticValueKind.String) {
    const a2 = a.value;
    const b2 = b.value;
    const stringToBigint2 = stringToBigint(cowDeref_U8s(b2));
    if (stringToBigint2 instanceof ThrownStaticValueStop) return stringToBigint2;
    return stringToBigint2 !== null ? (a2.isLess(stringToBigint2) ? -1 : bitOf(stringToBigint2.isLess(a2))) : null;
  }
  if (a.kind === StaticValueKind.String && b.kind === StaticValueKind.BigInt) {
    const a2 = a.value;
    const b2 = b.value;
    const stringToBigint2 = stringToBigint(cowDeref_U8s(a2));
    if (stringToBigint2 instanceof ThrownStaticValueStop) return stringToBigint2;
    return stringToBigint2 !== null ? (stringToBigint2.isLess(b2) ? -1 : bitOf(b2.isLess(stringToBigint2))) : null;
  }
  if (a.kind === StaticValueKind.BigInt && b.kind === StaticValueKind.BigInt) {
    const a2 = a.value;
    const b2 = b.value;
    return a2.isLess(b2) ? -1 : bitOf(b2.isLess(a2));
  }
  if (a.kind === StaticValueKind.BigInt) {
    const a2 = a.value;
    const number2 = staticValueToNumber(b);
    if (number2 instanceof ThrownStaticValueStop) return number2;
    return compareBigintWithNumber(a2, number2);
  }
  if (b.kind === StaticValueKind.BigInt) {
    const b2 = b.value;
    const number2 = staticValueToNumber(a);
    if (number2 instanceof ThrownStaticValueStop) return number2;
    const compareBigint = compareBigintWithNumber(b2, number2);
    return compareBigint !== null ? 0 - compareBigint : null;
  }
  const number2 = staticValueToNumber(a);
  if (number2 instanceof ThrownStaticValueStop) return number2;
  const number3 = staticValueToNumber(b);
  if (number3 instanceof ThrownStaticValueStop) return number3;
  return orderOfFloats(number2, number3);
}

/** How the mathematical values of `a` and `b` compare. */
function compareBigintWithNumber(a: Wide, b: number): int | null {
  if (!rawEquals(b, b)) return null;
  // Every `i128` is between these bounds.
  if (b >= 1.8e38) return -1;
  if (b <= -1.8e38) return 1;
  const floor: number = Math.floor(+b);
  const i128OfFloat2 = i128OfFloat(floor);
  const order = a.isLess(i128OfFloat2) ? -1 : bitOf(i128OfFloat2.isLess(a));
  return order !== 0 ? order : b > floor ? -1 : 0;
}

/**
 * The value of the digits of a `bigint` literal, or of the argument of `BigInt(text)`, without a sign. `Ok(None)` if
 * they aren't digits.
 */
export function parseBigintDigits(text: Bytes): Wide | null | ThrownStaticValueStop {
  let radix: u32;
  let digits: Bytes;
  if (text.length >= 2 && text[0] === ch("0") && (text[1] === ch("x") || text[1] === ch("X"))) {
    const digits2 = cut(text, 2);
    radix = 16;
    digits = digits2;
  } else if (text.length >= 2 && text[0] === ch("0") && (text[1] === ch("o") || text[1] === ch("O"))) {
    const digits2 = cut(text, 2);
    radix = 8;
    digits = digits2;
  } else if (text.length >= 2 && text[0] === ch("0") && (text[1] === ch("b") || text[1] === ch("B"))) {
    const digits2 = cut(text, 2);
    radix = 2;
    digits = digits2;
  } else {
    radix = 10;
    digits = text;
  }
  if (digits.length === 0) return null;
  let value: Wide = new Wide(0n, 0n);
  for (const digit of digits) {
    const digit2 = toDigit(digit, radix);
    if (digit2 === null) return null;
    const checkedMul = value.checkedMul(new Wide(u64(radix), 0n));
    const wide = checkedMul !== null ? checkedMul.checkedAdd(new Wide(u64(digit2), 0n)) : null;
    if (wide === null) return new ThrownStaticValueStop(Stop.Abort);
    value = wide;
  }
  return value;
}

/** `StringToBigInt`. `Ok(None)` is its `undefined`. */
export function stringToBigint(text: Bytes): Wide | null | ThrownStaticValueStop {
  const digits = trimJsWhitespace(text);
  if (digits.length === 0) return new Wide(0n, 0n);
  if (digits.length >= 1 && digits[0] === ch("-")) {
    const digits2 = cut(digits, 1);
    if (digits2.length > 0 && isAsciiDigit(digits2[0]) && !isPrefixed(digits2)) {
      const result = parseBigintDigits(digits2);
      if (result instanceof ThrownStaticValueStop) return result;
      return result !== null ? result.neg() : null;
    }
  }
  if (digits.length >= 1 && digits[0] === ch("+")) {
    const digits2 = cut(digits, 1);
    if (!isPrefixed(digits2)) {
      const result = parseBigintDigits(digits2);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
  }
  const result = parseBigintDigits(digits);
  if (result instanceof ThrownStaticValueStop) return result;
  return result;
}

/** `0x..`, `0o..`, `0b..`, which can't have a sign. */
function isPrefixed(digits: Bytes): boolean {
  if (
    digits.length >= 2 &&
    digits[0] === ch("0") &&
    (digits[1] === ch("x") ||
      digits[1] === ch("X") ||
      digits[1] === ch("o") ||
      digits[1] === ch("O") ||
      digits[1] === ch("b") ||
      digits[1] === ch("B"))
  )
    return true;
  return false;
}

/** `items.join(separator)` */
export function join(items: Lasting<StaticValue[]>, separator: Bytes): Cow<Bytes, Pinned<Buf>> | ThrownStaticValueStop {
  if (items.length === 1) {
    const staticValue2 = items[0];
    if (staticValueIsNullish(staticValue2)) return { kind: CowKind.Borrowed, value: NOTHING };
    const result = staticValueToString(staticValue2);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  const text = pinned(new Buf());
  for (let i = 0; i < items.length; i++) {
    const staticValue2 = items[i];
    if (i > 0) pushWtf8(text, separator);
    if (!staticValueIsNullish(staticValue2)) {
      const cow = staticValueToString(staticValue2);
      if (cow instanceof ThrownStaticValueStop) return cow;
      pushWtf8(text, cowDeref_U8s(cow));
    }
    if (text.length > MAX_LEN) return new ThrownStaticValueStop(Stop.Abort);
  }
  return { kind: CowKind.Owned, value: text };
}

export class ThrownStaticValueStop implements Value {
  constructor(readonly error: Stop) {}
}
