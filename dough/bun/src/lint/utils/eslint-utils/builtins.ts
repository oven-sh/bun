"use on demand";
"use among threads";
import { Buf, chars, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, endsWith, isAsciiUpper, isText, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { stripPrefixOfText, stripSuffixOfText } from "../../../../rust/formatting.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { ch, floatOf } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../../../bun-core/string/immutable/unicode.ts";
import { wtf16ToWtf8, wtf8ToUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import {
  type PropertyKey,
  PropertyKeyKind,
  StaticSymbolKind,
  type StaticValue,
  StaticValueKind,
  Stop,
  ThrownStaticValueStop,
  cloneStaticValue,
  equalsPropertyKey,
  propertyKeyAsIndex,
  propertyKeyAsStr,
  staticSymbolDescription,
  staticValueAsSymbol,
  staticValueIsObject,
  staticValueString,
  staticValueString_U8s,
} from "./static-value.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

export const enum MemberKind {
  /** A function in upstream's `callAllowed`. */
  Call,
  /** A function in upstream's `callPassThrough`: a call returns its first argument. */
  PassThrough,
  /** Any other function. Calling it has no static value. */
  Function,
  /** An object that isn't a function. */
  Namespace,
  /** A constructor's `prototype`. */
  Prototype,
  /** The same function as the member with that owner and name. */
  Alias,
  /** A number. */
  Constant,
  /** A well-known symbol. */
  Symbol,
  /** An accessor property that isn't in upstream's `getterAllowed`. */
  Getter,
  /** It exists, but its value isn't represented here. */
  Opaque,
}
export type Member =
  | { readonly kind: MemberKind.Call }
  | { readonly kind: MemberKind.PassThrough }
  | { readonly kind: MemberKind.Function }
  | { readonly kind: MemberKind.Namespace }
  | { readonly kind: MemberKind.Prototype }
  | { readonly kind: MemberKind.Alias; readonly value: [string, string] }
  | { readonly kind: MemberKind.Constant; readonly value: number }
  | { readonly kind: MemberKind.Symbol }
  | { readonly kind: MemberKind.Getter }
  | { readonly kind: MemberKind.Opaque };

class Entry implements Value {
  constructor(
    /** `owner.name`. A global variable's owner is `""`. */
    readonly path: string,
    readonly ownerLen: u8,
    readonly member: Member,
  ) {}

  getName(): string {
    return this.path.slice(this.ownerLen + 1);
  }
}

/**
 * The global variables in upstream's `builtinNames`, except `undefined`, `NaN` and `Infinity`, and all the properties
 * of the ones whose properties can be read.
 */
const ENTRIES: Lasting<Entry[]> = [
  new Entry(".BigInt", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".Boolean", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".Date", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".decodeURI", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".decodeURIComponent", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".encodeURI", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".encodeURIComponent", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".escape", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".isFinite", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".isNaN", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".isPrototypeOf", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".Map", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".Number", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".Object", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".parseFloat", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".parseInt", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".RegExp", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".Set", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".String", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".unescape", "".length & 255, { kind: MemberKind.Call }),
  new Entry(".Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".ArrayBuffer", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".BigInt64Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".BigUint64Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".DataView", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Float32Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Float64Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Function", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Int16Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Int32Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Int8Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Promise", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Proxy", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Symbol", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Uint16Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Uint32Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Uint8Array", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".Uint8ClampedArray", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".WeakMap", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".WeakSet", "".length & 255, { kind: MemberKind.Function }),
  new Entry(".JSON", "".length & 255, { kind: MemberKind.Namespace }),
  new Entry(".Math", "".length & 255, { kind: MemberKind.Namespace }),
  new Entry(".Reflect", "".length & 255, { kind: MemberKind.Namespace }),
  new Entry("Array.isArray", "Array".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.of", "Array".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.from", "Array".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.fromAsync", "Array".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype", "Array".length & 255, { kind: MemberKind.Prototype }),
  new Entry("Array.prototype.at", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.concat", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.entries", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.every", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.filter", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.find", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.findIndex", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.flat", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.includes", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.indexOf", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.join", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.keys", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.lastIndexOf", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.slice", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.some", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.toString", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.values", "Array.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Array.prototype.copyWithin", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.fill", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.findLast", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.findLastIndex", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.flatMap", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.forEach", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.map", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.pop", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.push", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.reduce", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.reduceRight", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.reverse", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.shift", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.sort", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.splice", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.toLocaleString", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.toReversed", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.toSorted", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.toSpliced", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.unshift", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Array.prototype.with", "Array.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("ArrayBuffer.isView", "ArrayBuffer".length & 255, { kind: MemberKind.Function }),
  new Entry("BigInt.asIntN", "BigInt".length & 255, { kind: MemberKind.Function }),
  new Entry("BigInt.asUintN", "BigInt".length & 255, { kind: MemberKind.Function }),
  new Entry("BigInt.prototype", "BigInt".length & 255, { kind: MemberKind.Prototype }),
  new Entry("BigInt.prototype.toLocaleString", "BigInt.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("BigInt.prototype.toString", "BigInt.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("BigInt.prototype.valueOf", "BigInt.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Boolean.prototype", "Boolean".length & 255, { kind: MemberKind.Prototype }),
  new Entry("Boolean.prototype.toString", "Boolean.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Boolean.prototype.valueOf", "Boolean.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Date.parse", "Date".length & 255, { kind: MemberKind.Call }),
  new Entry("Date.now", "Date".length & 255, { kind: MemberKind.Function }),
  new Entry("Date.UTC", "Date".length & 255, { kind: MemberKind.Function }),
  new Entry("Function.prototype.apply", "Function.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Function.prototype.bind", "Function.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Function.prototype.call", "Function.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Function.prototype.toString", "Function.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Function.prototype.arguments", "Function.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("Function.prototype.caller", "Function.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("Function.prototype.length", "Function.prototype".length & 255, { kind: MemberKind.Opaque }),
  new Entry("Function.prototype.name", "Function.prototype".length & 255, { kind: MemberKind.Opaque }),
  new Entry("Function.prototype.prototype", "Function.prototype".length & 255, { kind: MemberKind.Opaque }),
  new Entry("JSON.isRawJSON", "JSON".length & 255, { kind: MemberKind.Function }),
  new Entry("JSON.parse", "JSON".length & 255, { kind: MemberKind.Function }),
  new Entry("JSON.rawJSON", "JSON".length & 255, { kind: MemberKind.Function }),
  new Entry("JSON.stringify", "JSON".length & 255, { kind: MemberKind.Function }),
  new Entry("Map.groupBy", "Map".length & 255, { kind: MemberKind.Function }),
  new Entry("Map.prototype", "Map".length & 255, { kind: MemberKind.Prototype }),
  new Entry("Map.prototype.entries", "Map.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Map.prototype.get", "Map.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Map.prototype.has", "Map.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Map.prototype.keys", "Map.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Map.prototype.values", "Map.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Map.prototype.clear", "Map.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Map.prototype.delete", "Map.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Map.prototype.forEach", "Map.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Map.prototype.getOrInsert", "Map.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Map.prototype.getOrInsertComputed", "Map.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Map.prototype.set", "Map.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Map.prototype.size", "Map.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("Math.abs", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.acos", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.acosh", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.asin", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.asinh", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.atan", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.atan2", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.atanh", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.cbrt", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.ceil", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.clz32", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.cos", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.cosh", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.exp", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.expm1", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.f16round", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.floor", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.fround", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.hypot", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.imul", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.log", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.log10", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.log1p", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.log2", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.max", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.min", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.pow", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.round", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.sign", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.sin", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.sinh", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.sqrt", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.tan", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.tanh", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.trunc", "Math".length & 255, { kind: MemberKind.Call }),
  new Entry("Math.random", "Math".length & 255, { kind: MemberKind.Function }),
  new Entry("Math.E", "Math".length & 255, { kind: MemberKind.Constant, value: floatOf(0x4005bf0a8b145769n) }),
  new Entry("Math.LN10", "Math".length & 255, { kind: MemberKind.Constant, value: floatOf(0x40026bb1bbb55516n) }),
  new Entry("Math.LN2", "Math".length & 255, { kind: MemberKind.Constant, value: floatOf(0x3fe62e42fefa39efn) }),
  new Entry("Math.LOG10E", "Math".length & 255, { kind: MemberKind.Constant, value: floatOf(0x3fdbcb7b1526e50en) }),
  new Entry("Math.LOG2E", "Math".length & 255, { kind: MemberKind.Constant, value: floatOf(0x3ff71547652b82fen) }),
  new Entry("Math.PI", "Math".length & 255, { kind: MemberKind.Constant, value: floatOf(0x400921fb54442d18n) }),
  new Entry("Math.SQRT1_2", "Math".length & 255, { kind: MemberKind.Constant, value: floatOf(0x3fe6a09e667f3bcdn) }),
  new Entry("Math.SQRT2", "Math".length & 255, { kind: MemberKind.Constant, value: floatOf(0x3ff6a09e667f3bcdn) }),
  new Entry("Number.isFinite", "Number".length & 255, { kind: MemberKind.Call }),
  new Entry("Number.isNaN", "Number".length & 255, { kind: MemberKind.Call }),
  new Entry("Number.parseFloat", "Number".length & 255, { kind: MemberKind.Alias, value: ["", "parseFloat"] }),
  new Entry("Number.parseInt", "Number".length & 255, { kind: MemberKind.Alias, value: ["", "parseInt"] }),
  new Entry("Number.isInteger", "Number".length & 255, { kind: MemberKind.Function }),
  new Entry("Number.isSafeInteger", "Number".length & 255, { kind: MemberKind.Function }),
  new Entry("Number.EPSILON", "Number".length & 255, { kind: MemberKind.Constant, value: floatOf(0x3cb0000000000000n) }),
  new Entry("Number.MAX_SAFE_INTEGER", "Number".length & 255, { kind: MemberKind.Constant, value: 9007199254740991 }),
  new Entry("Number.MAX_VALUE", "Number".length & 255, { kind: MemberKind.Constant, value: floatOf(0x7fefffffffffffffn) }),
  new Entry("Number.MIN_SAFE_INTEGER", "Number".length & 255, { kind: MemberKind.Constant, value: -9007199254740991 }),
  new Entry("Number.MIN_VALUE", "Number".length & 255, { kind: MemberKind.Constant, value: 5e-324 }),
  new Entry("Number.NaN", "Number".length & 255, { kind: MemberKind.Constant, value: floatOf(0x7ff8000000000000n) }),
  new Entry("Number.NEGATIVE_INFINITY", "Number".length & 255, { kind: MemberKind.Constant, value: floatOf(0xfff0000000000000n) }),
  new Entry("Number.POSITIVE_INFINITY", "Number".length & 255, { kind: MemberKind.Constant, value: floatOf(0x7ff0000000000000n) }),
  new Entry("Number.prototype", "Number".length & 255, { kind: MemberKind.Prototype }),
  new Entry("Number.prototype.toExponential", "Number.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Number.prototype.toFixed", "Number.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Number.prototype.toPrecision", "Number.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Number.prototype.toString", "Number.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Number.prototype.toLocaleString", "Number.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Number.prototype.valueOf", "Number.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.entries", "Object".length & 255, { kind: MemberKind.Call }),
  new Entry("Object.is", "Object".length & 255, { kind: MemberKind.Call }),
  new Entry("Object.isExtensible", "Object".length & 255, { kind: MemberKind.Call }),
  new Entry("Object.isFrozen", "Object".length & 255, { kind: MemberKind.Call }),
  new Entry("Object.isSealed", "Object".length & 255, { kind: MemberKind.Call }),
  new Entry("Object.keys", "Object".length & 255, { kind: MemberKind.Call }),
  new Entry("Object.values", "Object".length & 255, { kind: MemberKind.Call }),
  new Entry("Object.freeze", "Object".length & 255, { kind: MemberKind.PassThrough }),
  new Entry("Object.preventExtensions", "Object".length & 255, { kind: MemberKind.PassThrough }),
  new Entry("Object.seal", "Object".length & 255, { kind: MemberKind.PassThrough }),
  new Entry("Object.assign", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.create", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.defineProperties", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.defineProperty", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.fromEntries", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.getOwnPropertyDescriptor", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.getOwnPropertyDescriptors", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.getOwnPropertyNames", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.getOwnPropertySymbols", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.getPrototypeOf", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.groupBy", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.hasOwn", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.setPrototypeOf", "Object".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype", "Object".length & 255, { kind: MemberKind.Prototype }),
  new Entry("Object.prototype.isPrototypeOf", "Object.prototype".length & 255, { kind: MemberKind.Alias, value: ["", "isPrototypeOf"] }),
  new Entry("Object.prototype.__defineGetter__", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.__defineSetter__", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.__lookupGetter__", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.__lookupSetter__", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.hasOwnProperty", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.propertyIsEnumerable", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.toLocaleString", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.toString", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.valueOf", "Object.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Object.prototype.__proto__", "Object.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("Promise.all", "Promise".length & 255, { kind: MemberKind.Function }),
  new Entry("Promise.allSettled", "Promise".length & 255, { kind: MemberKind.Function }),
  new Entry("Promise.any", "Promise".length & 255, { kind: MemberKind.Function }),
  new Entry("Promise.race", "Promise".length & 255, { kind: MemberKind.Function }),
  new Entry("Promise.reject", "Promise".length & 255, { kind: MemberKind.Function }),
  new Entry("Promise.resolve", "Promise".length & 255, { kind: MemberKind.Function }),
  new Entry("Promise.try", "Promise".length & 255, { kind: MemberKind.Function }),
  new Entry("Promise.withResolvers", "Promise".length & 255, { kind: MemberKind.Function }),
  new Entry("Proxy.revocable", "Proxy".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.apply", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.construct", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.defineProperty", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.deleteProperty", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.get", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.getOwnPropertyDescriptor", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.getPrototypeOf", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.has", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.isExtensible", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.ownKeys", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.preventExtensions", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.set", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("Reflect.setPrototypeOf", "Reflect".length & 255, { kind: MemberKind.Function }),
  new Entry("RegExp.escape", "RegExp".length & 255, { kind: MemberKind.Function }),
  new Entry("RegExp.input", "RegExp".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.lastMatch", "RegExp".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.lastParen", "RegExp".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.leftContext", "RegExp".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.rightContext", "RegExp".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype", "RegExp".length & 255, { kind: MemberKind.Prototype }),
  new Entry("RegExp.prototype.compile", "RegExp.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("RegExp.prototype.exec", "RegExp.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("RegExp.prototype.test", "RegExp.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("RegExp.prototype.toString", "RegExp.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("RegExp.prototype.dotAll", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.flags", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.global", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.hasIndices", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.ignoreCase", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.multiline", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.source", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.sticky", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.unicode", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("RegExp.prototype.unicodeSets", "RegExp.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("Set.prototype", "Set".length & 255, { kind: MemberKind.Prototype }),
  new Entry("Set.prototype.entries", "Set.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Set.prototype.has", "Set.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Set.prototype.values", "Set.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("Set.prototype.keys", "Set.prototype".length & 255, { kind: MemberKind.Alias, value: ["Set.prototype", "values"] }),
  new Entry("Set.prototype.add", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.clear", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.delete", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.difference", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.forEach", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.intersection", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.isDisjointFrom", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.isSubsetOf", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.isSupersetOf", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.symmetricDifference", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.union", "Set.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Set.prototype.size", "Set.prototype".length & 255, { kind: MemberKind.Getter }),
  new Entry("String.fromCharCode", "String".length & 255, { kind: MemberKind.Call }),
  new Entry("String.fromCodePoint", "String".length & 255, { kind: MemberKind.Call }),
  new Entry("String.raw", "String".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype", "String".length & 255, { kind: MemberKind.Prototype }),
  new Entry("String.prototype.at", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.charAt", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.charCodeAt", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.codePointAt", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.concat", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.endsWith", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.includes", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.indexOf", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.lastIndexOf", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.normalize", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.padEnd", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.padStart", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.slice", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.startsWith", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.substr", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.substring", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.toLowerCase", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.toString", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.toUpperCase", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.trim", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.trimEnd", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.trimStart", "String.prototype".length & 255, { kind: MemberKind.Call }),
  new Entry("String.prototype.trimLeft", "String.prototype".length & 255, {
    kind: MemberKind.Alias,
    value: ["String.prototype", "trimStart"],
  }),
  new Entry("String.prototype.trimRight", "String.prototype".length & 255, {
    kind: MemberKind.Alias,
    value: ["String.prototype", "trimEnd"],
  }),
  new Entry("String.prototype.anchor", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.big", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.blink", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.bold", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.fixed", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.fontcolor", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.fontsize", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.isWellFormed", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.italics", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.link", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.localeCompare", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.match", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.matchAll", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.repeat", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.replace", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.replaceAll", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.search", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.small", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.split", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.strike", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.sub", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.sup", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.toLocaleLowerCase", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.toLocaleUpperCase", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.toWellFormed", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("String.prototype.valueOf", "String.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Symbol.for", "Symbol".length & 255, { kind: MemberKind.Call }),
  new Entry("Symbol.keyFor", "Symbol".length & 255, { kind: MemberKind.Call }),
  new Entry("Symbol.asyncDispose", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.asyncIterator", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.dispose", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.hasInstance", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.isConcatSpreadable", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.iterator", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.match", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.matchAll", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.replace", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.search", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.species", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.split", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.toPrimitive", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.toStringTag", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.unscopables", "Symbol".length & 255, { kind: MemberKind.Symbol }),
  new Entry("Symbol.prototype", "Symbol".length & 255, { kind: MemberKind.Prototype }),
  new Entry("Symbol.prototype.toString", "Symbol.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Symbol.prototype.valueOf", "Symbol.prototype".length & 255, { kind: MemberKind.Function }),
  new Entry("Symbol.prototype.description", "Symbol.prototype".length & 255, { kind: MemberKind.Getter }),
];

function find(owner: string, name: Bytes): usize | null {
  return positionFrom(0, ENTRIES.length, i => {
    const entry = ENTRIES[i];
    const path = bytesNear(entry.path);
    return (
      entry.ownerLen === owner.length &&
      path.length === owner.length + 1 + name.length &&
      endsWith(path, name) &&
      startsWithText(path, owner)
    );
  });
}

/** A standard library function or object. */
export type BuiltinsBuiltin = u16;

function builtinEntry_236(self: BuiltinsBuiltin): Entry | null {
  return self < ENTRIES.length ? ENTRIES[self] : null;
}

/** Its access path: `"Math"`, `"Math.max"`, `"String.prototype.trim"`. */
export function builtinName(self: BuiltinsBuiltin): string {
  "use inline";
  const entry2 = builtinEntry_236(self);
  const path = entry2 !== null ? entry2.path : "";
  return stripPrefixOfText(path, utf8Of(ch("."))) ?? path;
}

/** `typeof value === "function"` */
export function builtinIsCallable(self: BuiltinsBuiltin): boolean {
  const member2 = builtinMember(self);
  return !(member2.kind === MemberKind.Namespace || member2.kind === MemberKind.Prototype);
}

/** `Array.prototype` and the like. Each is itself a value of the kind it's the prototype of: an array, a string, .. */
export function builtinIsPrototype(self: BuiltinsBuiltin): boolean {
  return builtinMember(self).kind === MemberKind.Prototype;
}

export function builtinMember(self: BuiltinsBuiltin): Member {
  "use inline";
  const entry2 = builtinEntry_236(self);
  return entry2 !== null ? entry2.member : { kind: MemberKind.Opaque };
}

/** The global variable `name`'s value, if it's in upstream's `builtinNames`. */
export function globalValue(name: Bytes): StaticValue | null {
  if (isText(name, "undefined")) return { kind: StaticValueKind.Undefined };
  if (isText(name, "NaN")) return { kind: StaticValueKind.Number, value: floatOf(0x7ff8000000000000n) };
  if (isText(name, "Infinity")) return { kind: StaticValueKind.Number, value: floatOf(0x7ff0000000000000n) };
  const x = find("", name);
  if (x === null) return null;
  return { kind: StaticValueKind.Builtin, value: x & 0xffff };
}

function valueOf(at: usize): StaticValue | ThrownStaticValueStop {
  if (at >= ENTRIES.length) return new ThrownStaticValueStop(Stop.Abort);
  const entry = ENTRIES[at];
  const member = entry.member;
  switch (member.kind) {
    case MemberKind.Call:
    case MemberKind.PassThrough:
    case MemberKind.Function:
    case MemberKind.Namespace:
    case MemberKind.Prototype:
      return { kind: StaticValueKind.Builtin, value: at & 0xffff };
    case MemberKind.Alias: {
      const owner = member.value[0];
      const name = member.value[1];
      const at = find(owner, bytesNear(name));
      if (at === null) return new ThrownStaticValueStop(Stop.Abort);
      const result = valueOf(at);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case MemberKind.Constant:
      return { kind: StaticValueKind.Number, value: member.value };
    case MemberKind.Symbol:
      return { kind: StaticValueKind.Symbol, value: { kind: StaticSymbolKind.WellKnown, value: entry.getName() } };
    case MemberKind.Getter:
      return new ThrownStaticValueStop(Stop.NotStatic);
    case MemberKind.Opaque:
      return new ThrownStaticValueStop(Stop.Abort);
  }
}

/**
 * The property `name` of an object that has no own property with that name, whose prototype is
 * `constructor.prototype`, whose prototype in turn is `Object.prototype`.
 */
function inherited(constructor_: string, prototype: string, name: Bytes): StaticValue | ThrownStaticValueStop {
  if (isText(name, "constructor")) {
    const at = find("", bytesNear(constructor_));
    if (at === null) return new ThrownStaticValueStop(Stop.Abort);
    const result = valueOf(at);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  const at = find(prototype, name) ?? find("Object.prototype", name);
  if (at !== null) {
    const result = valueOf(at);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  return { kind: StaticValueKind.Undefined };
}

/** `object[key]`, where upstream allows it. A getter that isn't in `getterAllowed` isn't run. */
export function getMember(object: StaticValue, key: PropertyKey): StaticValue | ThrownStaticValueStop {
  if (key.kind !== PropertyKeyKind.String) {
    const symbol = key.value;
    switch (object.kind) {
      case StaticValueKind.Undefined:
      case StaticValueKind.Null:
      case StaticValueKind.Hole:
        return new ThrownStaticValueStop(Stop.Abort);
      case StaticValueKind.Object: {
        const properties = object.value;
        return ownProperty(properties.all(), key) ?? { kind: StaticValueKind.Undefined };
      }
      case StaticValueKind.Wrapper: {
        const primitive = object.value;
        const result = getMember(primitive.value, key);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
    }
    if (symbol.kind === StaticSymbolKind.Registered) return { kind: StaticValueKind.Undefined };
    if (symbol.kind === StaticSymbolKind.WellKnown) return new ThrownStaticValueStop(Stop.Abort);
    unreachable();
  }
  const keyName = key.value;
  const name = cowDeref_U8s(keyName);
  switch (object.kind) {
    case StaticValueKind.Undefined:
    case StaticValueKind.Null:
    case StaticValueKind.Hole:
    case StaticValueKind.Iterator:
      // The prototypes and constructors have properties keyed by these.
      // On a wrapper object, upstream sees that it's a getter.
      return new ThrownStaticValueStop(Stop.Abort);
    case StaticValueKind.Wrapper: {
      const primitive = object.value;
      if (isText(name, "description") && staticValueAsSymbol(primitive.value) !== null) return new ThrownStaticValueStop(Stop.NotStatic);
      const objectPrimitive = object.value;
      const result = getMember(objectPrimitive.value, key);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Bool: {
      const result = inherited("Boolean", "Boolean.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Number: {
      const result = inherited("Number", "Number.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.BigInt: {
      const result = inherited("BigInt", "BigInt.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Symbol: {
      const symbol = object.value;
      if (isText(name, "description")) {
        const cow = staticSymbolDescription(symbol);
        const text: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
        return staticValueString(text);
      }
      const result = inherited("Symbol", "Symbol.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.String: {
      const text = object.value;
      if (isText(name, "length")) return { kind: StaticValueKind.Number, value: elementLengthUtf8IntoUtf16(cowDeref_U8s(text)) };
      const index = propertyKeyAsIndex(key);
      if (index !== null) {
        const list = pinned(wtf8ToUtf16(cowDeref_U8s(text)));
        if (index < list.length) {
          const unit = list.room[index];
          return staticValueString(wtf16ToWtf8([unit]));
        }
        return { kind: StaticValueKind.Undefined };
      }
      const result = inherited("String", "String.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Array: {
      const items = object.value;
      if (isText(name, "length")) return { kind: StaticValueKind.Number, value: items.length };
      const index = propertyKeyAsIndex(key);
      if (index !== null) {
        const staticValue: StaticValue =
          index >= items.length || (index < items.length && items.room[index].kind === StaticValueKind.Hole)
            ? { kind: StaticValueKind.Undefined }
            : cloneStaticValue(items.room[index]);
        return staticValue;
      }
      const result = inherited("Array", "Array.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Object: {
      const properties = object.value;
      const value = ownProperty(properties.all(), key);
      if (value !== null) return value;
      const result = inherited("Object", "Object.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Regex: {
      const { pattern, flags } = object;
      if (isText(name, "source")) {
        const cow: Cow<Bytes, Pinned<Buf>> = pattern.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: pattern.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(pattern.value.bytes())) };
        return { kind: StaticValueKind.String, value: cow };
      }
      if (isText(name, "flags")) {
        const cow: Cow<Bytes, Pinned<Buf>> = flags.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: flags.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(flags.value.bytes())) };
        return { kind: StaticValueKind.String, value: cow };
      }
      if (isText(name, "dotAll")) return { kind: StaticValueKind.Bool, value: containsChar(cowDeref_U8s(flags), ch("s")) };
      if (isText(name, "global")) return { kind: StaticValueKind.Bool, value: containsChar(cowDeref_U8s(flags), ch("g")) };
      if (isText(name, "hasIndices")) return { kind: StaticValueKind.Bool, value: containsChar(cowDeref_U8s(flags), ch("d")) };
      if (isText(name, "ignoreCase")) return { kind: StaticValueKind.Bool, value: containsChar(cowDeref_U8s(flags), ch("i")) };
      if (isText(name, "multiline")) return { kind: StaticValueKind.Bool, value: containsChar(cowDeref_U8s(flags), ch("m")) };
      if (isText(name, "sticky")) return { kind: StaticValueKind.Bool, value: containsChar(cowDeref_U8s(flags), ch("y")) };
      if (isText(name, "unicode")) return { kind: StaticValueKind.Bool, value: containsChar(cowDeref_U8s(flags), ch("u")) };
      if (isText(name, "lastIndex")) return { kind: StaticValueKind.Number, value: 0 };
      const result = inherited("RegExp", "RegExp.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Map: {
      const entries = object.value;
      if (isText(name, "size")) return { kind: StaticValueKind.Number, value: entries.length };
      const result = inherited("Map", "Map.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Set: {
      const items = object.value;
      if (isText(name, "size")) return { kind: StaticValueKind.Number, value: items.length };
      const result = inherited("Set", "Set.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Builtin: {
      const builtin = object.value;
      const path = builtinName(builtin);
      const at = find(path, name);
      if (at !== null) {
        const result = valueOf(at);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      if (path === "RegExp" && startsWithText(name, "$")) return new ThrownStaticValueStop(Stop.NotStatic);
      if (isText(name, "name") && builtinIsCallable(builtin)) {
        const builtinEntry = builtinEntry_236(builtin);
        return staticValueString_U8s(bytesNear(builtinEntry !== null ? builtinEntry.getName() : ""));
      }
      // Only constructors have a `prototype`.
      const isConstructor =
        path !== "Proxy" &&
        !containsChar(bytesNear(path), ch(".")) &&
        chars(path.slice(0, 4))
          .slice(0, 1)
          .some(c => isAsciiUpper(c));
      if (isText(name, "prototype") && builtinIsCallable(builtin) && !isConstructor) return { kind: StaticValueKind.Undefined };
      if (builtinMember(builtin).kind === MemberKind.Prototype) {
        const constructor_ = stripSuffixOfText(path, ".prototype") ?? path;
        if (isText(name, "length") && (constructor_ === "Array" || constructor_ === "String")) {
          // `Array.prototype` is an empty array and `String.prototype` is an empty string.
          return { kind: StaticValueKind.Number, value: 0 };
        }
        const result = inherited(constructor_, "Object.prototype", name);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      // True if all of this builtin's properties are listed.
      const isKnown =
        !isConstructor ||
        builtinMember(builtin).kind !== MemberKind.Function ||
        path === "Array" ||
        path === "ArrayBuffer" ||
        path === "DataView" ||
        path === "Function" ||
        path === "Promise" ||
        path === "Symbol" ||
        path === "WeakMap" ||
        path === "WeakSet";
      const callable = builtinIsCallable(builtin);
      if (!isKnown) return new ThrownStaticValueStop(Stop.Abort);
      if (isKnown && callable) {
        const result = inherited("Function", "Function.prototype", name);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      const result = inherited("Object", "Object.prototype", name);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
  }
}

function ownProperty(properties: Lasting<[PropertyKey, StaticValue][]>, key: PropertyKey): StaticValue | null {
  const result = properties.find(item => equalsPropertyKey(item[0], key)) ?? null;
  return result !== null ? cloneStaticValue(result[1]) : null;
}

/** `object[key] = value` on a plain object. */
export function setProperty(
  properties: Pinned<Vec<[PropertyKey, StaticValue]>>,
  key: PropertyKey,
  value: StaticValue,
): true | ThrownStaticValueStop {
  // This sets the prototype, to an object or to `null`.
  const str = propertyKeyAsStr(key);
  if (str !== null && isText(str, "__proto__")) {
    if (staticValueIsObject(value) || value.kind === StaticValueKind.Null) return new ThrownStaticValueStop(Stop.Abort);
    return true;
  }
  const all = properties.all();
  let found: One<[PropertyKey, StaticValue]> | null = null;
  for (let i = 0; i < all.length; i++) {
    if (equalsPropertyKey(all[i][0], key)) {
      found = oneOf(all, i);
      break;
    }
  }
  const property = found;
  if (property !== null) {
    property[0] = [property[0][0], value];
    // Indices come first in ascending order, then strings, then symbols, each in insertion order.
    return true;
  }
  const at = partitionPoint(properties.room, 0, properties.length, ([propertyKey]) => {
    const index = propertyKeyAsIndex(propertyKey);
    const x: [i32, usize] = index !== null ? [0, index] : index === null && propertyKey.kind === PropertyKeyKind.String ? [1, 0] : [2, 0];
    const keyIndex = propertyKeyAsIndex(key);
    const pair: [i32, usize] =
      keyIndex !== null ? [0, keyIndex] : keyIndex === null && key.kind === PropertyKeyKind.String ? [1, 0] : [2, 0];
    const x2 = x[0];
    const pairX = pair[0];
    const x3 = x[1];
    const x4 = pair[1];
    return (orderOf(x2, pairX) || orderOf(x3, x4)) <= 0;
  });
  properties.insert(at, [key, value]);
  return true;
}
