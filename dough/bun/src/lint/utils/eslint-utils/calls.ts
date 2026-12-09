"use on demand";
"use among threads";
import { Buf, bytesOf16, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isAsciiAlphanumeric, isSame, isText } from "../../../../rust/bytes.ts";
import { failsWith } from "../../../../rust/core.ts";
import {
  numberAbs,
  numberAcosh,
  numberAsinh,
  numberAtanh,
  numberClamp,
  numberCopysign,
  numberCosh,
  numberExpM1,
  numberFract,
  numberIsFinite,
  numberIsInfinite,
  numberIsSignNegative,
  numberLn,
  numberLn1p,
  numberMax,
  numberMin,
  numberPowf,
  numberPowi,
  numberRoundTiesEven,
  numberSinh,
  numberTanh,
  reversed,
  stripPrefixOfText,
  u32OfFloat,
  usizeOfFloat,
} from "../../../../rust/formatting.ts";
import { fromU32, i128OfFloat, toDigit } from "../../../../rust/integers.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, isSameList, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, bitsOf, ch, floatOf, int, letters, rawEquals, subarray, u64 } from "dough";
import { FormatDouble, hexByteUpper } from "../../../bun-core/fmt.ts";
import { decodeWtf16Raw } from "../../../bun-core/index.ts";
import { containsChar, firstNonAscii, splitOnce } from "../../../bun-core/string/immutable.ts";
import { pushCodepointWtf8 } from "../../../bun-core/string/immutable/unicode.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { pushWtf8, wtf16ToWtf8, wtf8ToUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { ValidatorIgnoreAsHandler } from "../../behind.ts";
import { escapeSource } from "../../regex/index.ts";
import { Mode, Options, ThrownValidatorSyntaxError, validatePattern } from "../../regex/validator.ts";
import {
  type BuiltinsBuiltin,
  MemberKind,
  builtinIsCallable,
  builtinIsPrototype,
  builtinMember,
  builtinName,
  getMember,
  setProperty,
} from "./builtins.ts";
import { parseFloat, parseInt, toInt32, toRadixString, toUint32 } from "./js-number.ts";
import { indexOf, jsStringConcat, lastIndexOf } from "./js-string.ts";
import {
  IteratorKind,
  MAX_LEN,
  type PropertyKey,
  PropertyKeyKind,
  StaticSymbolKind,
  type StaticValue,
  StaticValueKind,
  Stop,
  ThrownStaticValueStop,
  clonePropertyKey,
  cloneStaticValue,
  join,
  propertyKeyAsStr,
  staticValueAsNumber,
  staticValueIsNullish,
  staticValueIsObject,
  staticValueIsTruthy,
  staticValueSameValue,
  staticValueSameValueZero,
  staticValueStrictEquals,
  staticValueString,
  staticValueString_U8s,
  staticValueToInteger,
  staticValueToJsNumber,
  staticValueToJsString,
  staticValueToNumber,
  staticValueToPrimitive,
  staticValueToString,
  stringToBigint,
} from "./static-value.ts";
import { decodeUri as utilsTextDecodeUri, numberToString, toLowerCase, toUpperCase } from "../text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

const THU_JAN_GMT: Bytes = letters("Thu Jan 01 1970 00:00:00 GMT+0000 (Coordinated Universal Time)");

function arg(args: Lasting<StaticValue[]>, i: usize): StaticValue {
  return i < args.length ? args[i] : { kind: StaticValueKind.Undefined };
}

function callsNumber(n: number): StaticValue | ThrownStaticValueStop {
  return { kind: StaticValueKind.Number, value: n };
}

function callsBoolean(b: boolean): StaticValue | ThrownStaticValueStop {
  return { kind: StaticValueKind.Bool, value: b };
}

function indexOrMinusOne(index: usize | null): StaticValue | ThrownStaticValueStop {
  "use inline";
  const result = callsNumber(index !== null ? (index as number) : -1);
  if (result instanceof ThrownStaticValueStop) return result;
  return result;
}

function callsTextOfUnits(units: Lasting<u16[]>): StaticValue | ThrownStaticValueStop {
  return staticValueString(wtf16ToWtf8(units));
}

/** Clamps an index to `0..=len`. A negative index counts from the end. */
function relativeIndex(index: number, len: usize): usize {
  "use inline";
  if (index < 0) return usizeOfFloat(numberMax(+(len + index), +0));
  return usizeOfFloat(numberMin(+index, +len));
}

/** `relativeIndex` of an argument, or `default` if it's `undefined`. */
function relativeArg(value: StaticValue, len: usize, default_: usize): usize | ThrownStaticValueStop {
  if (value.kind === StaticValueKind.Undefined) return default_;
  const index = staticValueToInteger(value);
  if (index instanceof ThrownStaticValueStop) return index;
  return relativeIndex(index, len);
}

/** An index clamped to `0..=len`. */
function clampedIndex(value: StaticValue, len: usize): usize | ThrownStaticValueStop {
  const result = staticValueToInteger(value);
  if (result instanceof ThrownStaticValueStop) return result;
  return usizeOfFloat(numberClamp(+result, +0, +len));
}

/** The index that `at(index)` reads. */
function atIndex(index: StaticValue, len: usize): usize | null | ThrownStaticValueStop {
  const index2 = staticValueToInteger(index);
  if (index2 instanceof ThrownStaticValueStop) return index2;
  const index3: number = index2 < 0 ? len + index2 : index2;
  return index3 >= 0 && index3 < len ? usizeOfFloat(index3) : null;
}

/** Reads an array element. A hole reads as `undefined`. */
function element(staticValue: StaticValue): StaticValue {
  "use inline";
  if (staticValue.kind === StaticValueKind.Hole) return { kind: StaticValueKind.Undefined };
  return cloneStaticValue(staticValue);
}

function pair(a: StaticValue, b: StaticValue): StaticValue {
  "use inline";
  return { kind: StaticValueKind.Array, value: pinned(vecOf([a, b])) };
}

/** The elements of `[...value]`. */
export function iterate(value: StaticValue): Pinned<Vec<StaticValue>> | ThrownStaticValueStop {
  switch (value.kind) {
    case StaticValueKind.Array:
      return mappedList<StaticValue, StaticValue>(value.value.all(), item => element(item));
    case StaticValueKind.Set:
      return vecOf<StaticValue>(value.value.all().map(x => cloneStaticValue(x)));
    case StaticValueKind.Iterator:
      return vecOf<StaticValue>(value.second.all().map(x => cloneStaticValue(x)));
    case StaticValueKind.Wrapper: {
      const primitive = value.value;
      const result = iterate(primitive.value);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.Map: {
      const entries = value.value;
      const all = entries.all();
      const vec = pinned(new Vec<StaticValue>());
      vec.reserve(all.length);
      for (const [key, value] of all) vec.push(pair(cloneStaticValue(key), cloneStaticValue(value)));
      return vec;
    }
    case StaticValueKind.String: {
      const text = value.value;
      const all = pinned(wtf8ToUtf16(cowDeref_U8s(text)));
      let at: usize = 0;
      const next = (): u32 | null => {
        if (!(at <= all.length && at !== all.length)) return null;
        const [c, len]: [u32, u8] = decodeWtf16Raw(subarray(all.room, at, all.length));
        at += len;
        return c;
      };
      const vec = pinned(new Vec<StaticValue>());
      for (let c = next(); c !== null; c = next()) {
        const text = pinned(new Buf(4));
        pushCodepointWtf8(text, c);
        vec.push(staticValueString(text));
      }
      return vec;
    }
    default:
      return new ThrownStaticValueStop(Stop.Abort);
  }
}

/** The own enumerable string-keyed properties of `ToObject(value)`. */
function ownEnumerable(value: StaticValue): Pinned<Vec<[Cow<Bytes, Pinned<Buf>>, StaticValue]>> | ThrownStaticValueStop {
  switch (value.kind) {
    case StaticValueKind.Undefined:
    case StaticValueKind.Null:
    case StaticValueKind.Hole:
      return new ThrownStaticValueStop(Stop.Abort);
    case StaticValueKind.Wrapper: {
      const primitive = value.value;
      const result = ownEnumerable(primitive.value);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    case StaticValueKind.String: {
      const text = value.value;
      const all = wtf8ToUtf16(cowDeref_U8s(text)).all();
      const vec = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, StaticValue]>());
      vec.reserve(all.length);
      for (let i = 0; i < all.length; i++) {
        vec.push([{ kind: CowKind.Owned, value: Buf.ofText(String(i)) }, staticValueString(wtf16ToWtf8([all[i]]))]);
      }
      return vec;
    }
    case StaticValueKind.Array: {
      const all = value.value.all();
      const vec = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, StaticValue]>());
      for (let item = 0; item < all.length; item++) {
        const allItem = all[item];
        if (allItem.kind === StaticValueKind.Hole) continue;
        vec.push([{ kind: CowKind.Owned, value: Buf.ofText(String(item)) }, cloneStaticValue(allItem)]);
      }
      return vec;
    }
    case StaticValueKind.Object: {
      const properties = value.value;
      const all = properties.all();
      const vec = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, StaticValue]>());
      for (const [key, value] of all) {
        if (key.kind !== PropertyKeyKind.String) continue;
        const name = key.value;
        const cow: Cow<Bytes, Pinned<Buf>> = name.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: name.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(name.value.bytes())) };
        const cow2: [Cow<Bytes, Pinned<Buf>>, StaticValue] | null = [cow, cloneStaticValue(value)];
        if (cow2 === null) continue;
        vec.push(cow2);
      }
      return vec;
    }
    default:
      return new Vec<[Cow<Bytes, Pinned<Buf>>, StaticValue]>();
  }
}

/** `String.raw({ raw }, ...substitutions)` */
export function stringRaw(
  raw: Lasting<Cow<Bytes, Pinned<Buf>>[]>,
  substitutions: Lasting<StaticValue[]>,
): StaticValue | ThrownStaticValueStop {
  const text = pinned(new Buf());
  for (let i = 0; i < raw.length; i++) {
    const piece = raw[i];
    pushWtf8(text, cowDeref_U8s(piece));
    if (i + 1 < raw.length && i < substitutions.length) {
      const substitution = substitutions[i];
      const cow = staticValueToString(substitution);
      if (cow instanceof ThrownStaticValueStop) return cow;
      pushWtf8(text, cowDeref_U8s(cow));
    }
    if (text.length > MAX_LEN) return new ThrownStaticValueStop(Stop.Abort);
  }
  return staticValueString(text);
}

/**
 * `function.call(this, ...args)` for any value of `function`, the way the standard library calls a
 * callback.
 */
function callValue(function_: StaticValue, this_: StaticValue, args: Lasting<StaticValue[]>): StaticValue | ThrownStaticValueStop {
  if (function_.kind === StaticValueKind.Builtin) {
    const builtin = function_.value;
    if (builtinMember(builtin).kind === MemberKind.Call) {
      const result = call(builtin, this_, args);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
  }
  if (function_.kind === StaticValueKind.Builtin) {
    const builtin = function_.value;
    if (builtinMember(builtin).kind === MemberKind.PassThrough) return cloneStaticValue(arg(args, 0));
  }
  return new ThrownStaticValueStop(Stop.Abort);
}

/**
 * True if one of `values`, or an element of one that's an array, is `Array.prototype` or the like.
 * Functions treat those as the array, string wrapper, .. that they are, which isn't modeled.
 */
function hasPrototype(values: Lasting<StaticValue[]>): boolean {
  const found = values.some(item => {
    const holds =
      item.kind === StaticValueKind.Builtin
        ? builtinIsPrototype(item.value)
        : item.kind === StaticValueKind.Array
          ? hasPrototype(item.value.all())
          : false;
    return holds;
  });
  return found;
}

/** `function.call(this, ...args)` for a function in `callAllowed`. */
export function call(function_: BuiltinsBuiltin, this_: StaticValue, args: Lasting<StaticValue[]>): StaticValue | ThrownStaticValueStop {
  if (hasPrototype(args) || hasPrototype([this_])) return new ThrownStaticValueStop(Stop.Abort);
  const path = builtinName(function_);
  const name = stripPrefixOfText(path, "Math.");
  if (name !== null) {
    const result = math(name, args);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  const parts = splitOnce(bytesNear(path), letters(".prototype."));
  if (parts !== null) {
    const [owner, partsName] = parts;
    const this2 = this_.kind === StaticValueKind.Wrapper ? this_.value.value : this_;
    switch (this2.kind) {
      case StaticValueKind.String:
        if (isText(owner, "String")) {
          const text = this2.value;
          const result = stringMethod(partsName, text, args);
          if (result instanceof ThrownStaticValueStop) return result;
          return result;
        }
        break;
    }
    if (isText(owner, "String") && !staticValueIsNullish(this2) && !isText(partsName, "toString")) {
      const text = staticValueToString(this2);
      if (text instanceof ThrownStaticValueStop) return text;
      const method = stringMethod(partsName, text, args);
      if (method instanceof ThrownStaticValueStop) return method;
      return method;
    }
    switch (this2.kind) {
      case StaticValueKind.Number:
        if (isText(owner, "Number")) {
          const result = numberMethod(partsName, this2.value, args);
          if (result instanceof ThrownStaticValueStop) return result;
          return result;
        }
        break;
      case StaticValueKind.Array:
        if (isText(owner, "Array")) {
          const result = arrayMethod(partsName, this2.value.all(), args);
          if (result instanceof ThrownStaticValueStop) return result;
          return result;
        }
        break;
      case StaticValueKind.Map:
        if (isText(owner, "Map")) {
          const entries = this2.value;
          const result = mapMethod(partsName, entries.all(), args);
          if (result instanceof ThrownStaticValueStop) return result;
          return result;
        }
        break;
      case StaticValueKind.Set:
        if (isText(owner, "Set")) {
          const result = setMethod(partsName, this2.value.all(), args);
          if (result instanceof ThrownStaticValueStop) return result;
          return result;
        }
        break;
    }
    return new ThrownStaticValueStop(Stop.Abort);
  }
  const first = arg(args, 0);
  if (path === "Array.isArray") {
    const result = callsBoolean(first.kind === StaticValueKind.Array);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Array.of") return { kind: StaticValueKind.Array, value: pinned(vecOf(args.map(x => cloneStaticValue(x)))) };
  if (path === "BigInt") {
    const result = toBigint(first);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Boolean") {
    const result = callsBoolean(staticValueIsTruthy(first));
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Number" && args.length === 0) {
    const result = callsNumber(0);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Number") {
    const jsNumber = staticValueToJsNumber(first);
    if (jsNumber === null) return new ThrownStaticValueStop(Stop.Abort);
    const result = callsNumber(jsNumber);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Number.isFinite") {
    const firstNumber = staticValueAsNumber(first);
    const result = callsBoolean(firstNumber !== null && numberIsFinite(+firstNumber));
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Number.isNaN") {
    const firstNumber = staticValueAsNumber(first);
    const result = callsBoolean(firstNumber !== null && !rawEquals(firstNumber, firstNumber));
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Object") {
    const result = construct(function_, args);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Object.entries") {
    const result = ownEnumerable(first);
    if (result instanceof ThrownStaticValueStop) return result;
    const all = result.all();
    const vec = pinned(new Vec<StaticValue>());
    vec.reserve(all.length);
    for (const item of all) vec.push(pair({ kind: StaticValueKind.String, value: item[0] }, item[1]));
    return { kind: StaticValueKind.Array, value: vec };
  }
  if (path === "Object.keys") {
    const result = ownEnumerable(first);
    if (result instanceof ThrownStaticValueStop) return result;
    const all = result.all();
    const vec = pinned(new Vec<StaticValue>());
    vec.reserve(all.length);
    for (const item of all) vec.push({ kind: StaticValueKind.String, value: item[0] });
    return { kind: StaticValueKind.Array, value: vec };
  }
  if (path === "Object.values") {
    const result = ownEnumerable(first);
    if (result instanceof ThrownStaticValueStop) return result;
    const all = result.all();
    const vec = pinned(new Vec<StaticValue>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item[1]);
    return { kind: StaticValueKind.Array, value: vec };
  }
  if (path === "Object.is") {
    const result = staticValueSameValue(first, arg(args, 1));
    if (result instanceof ThrownStaticValueStop) return result;
    const boolean2 = callsBoolean(result);
    if (boolean2 instanceof ThrownStaticValueStop) return boolean2;
    return boolean2;
  }
  if (path === "Object.isExtensible") {
    // Nothing here is frozen, because `Object.freeze(a)` evaluates to `a`.
    const result = callsBoolean(staticValueIsObject(first));
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Object.isFrozen" || path === "Object.isSealed") {
    const result = callsBoolean(!staticValueIsObject(first));
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "RegExp") {
    const result = construct(function_, args);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "String") {
    if (args.length === 0) return staticValueString_U8s(NOTHING);
    const jsString = staticValueToJsString(first);
    if (jsString === null) return new ThrownStaticValueStop(Stop.Abort);
    return { kind: StaticValueKind.String, value: jsString };
  }
  if (path === "String.fromCharCode") {
    let e: ThrownStaticValueStop;
    let units: Pinned<Vec<u16>> | ThrownStaticValueStop;
    tried: {
      failed: {
        const all = pinned(new Vec<u16>());
        all.reserve(args.length);
        for (const arg2 of args) {
          const number2 = staticValueToNumber(arg2);
          if (number2 instanceof ThrownStaticValueStop) {
            e = number2;
            break failed;
          }
          all.push(toUint32(number2) & 0xffff);
        }
        units = all;
        break tried;
      }
      units = e;
    }
    if (units instanceof ThrownStaticValueStop) return units;
    const text = callsTextOfUnits(units.all());
    if (text instanceof ThrownStaticValueStop) return text;
    return text;
  }
  if (path === "String.fromCodePoint") {
    const text = pinned(new Buf());
    for (const codePoint of args) {
      const c = staticValueToNumber(codePoint);
      if (c instanceof ThrownStaticValueStop) return c;
      if (numberFract(+c) !== 0 || !(c >= 0 && c <= 1114111)) return new ThrownStaticValueStop(Stop.Abort);
      const one = pinned(new Buf(4));
      pushCodepointWtf8(one, u32OfFloat(c));
      pushWtf8(text, one.bytes());
    }
    return staticValueString(text);
  }
  if (path === "String.raw") {
    const raw = getMember(first, { kind: PropertyKeyKind.String, value: { kind: CowKind.Borrowed, value: letters("raw") } });
    if (raw instanceof ThrownStaticValueStop) return raw;
    let pieces: Pinned<Vec<Cow<Bytes, Pinned<Buf>>>> | ThrownStaticValueStop;
    if (raw.kind === StaticValueKind.Array) {
      const items = raw.value;
      let e: ThrownStaticValueStop;
      tried: {
        failed: {
          const all = items.all();
          const vec = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
          vec.reserve(all.length);
          for (const item of all) {
            const string2 = staticValueToString(item);
            if (string2 instanceof ThrownStaticValueStop) {
              e = string2;
              break failed;
            }
            vec.push(string2);
          }
          pieces = vec;
          break tried;
        }
        pieces = e;
      }
    } else if (raw.kind === StaticValueKind.String) {
      const text = raw.value;
      const list = pinned(wtf8ToUtf16(cowDeref_U8s(text)));
      pieces = mappedList<u16, Cow<Bytes, Pinned<Buf>>>(list.all(), item => ({
        kind: CowKind.Owned,
        value: wtf16ToWtf8([item]),
      }));
    } else {
      return new ThrownStaticValueStop(Stop.Abort);
    }
    if (pieces instanceof ThrownStaticValueStop) return pieces;
    const result = stringRaw(pieces.all(), 1 <= args.length ? subarray(args, 1) : []);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (path === "Symbol.for") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    return { kind: StaticValueKind.Symbol, value: { kind: StaticSymbolKind.Registered, value: text } };
  }
  if (path === "Symbol.keyFor") {
    if (first.kind === StaticValueKind.Symbol && first.value.kind === StaticSymbolKind.Registered) {
      const key = first.value.value;
      const cow: Cow<Bytes, Pinned<Buf>> = key.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: key.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(key.value.bytes())) };
      return { kind: StaticValueKind.String, value: cow };
    }
    if (first.kind === StaticValueKind.Symbol && first.value.kind === StaticSymbolKind.WellKnown) {
      return { kind: StaticValueKind.Undefined };
    }
    return new ThrownStaticValueStop(Stop.Abort);
  }
  if (path === "decodeURI") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    const uri = decodeUri(cowDeref_U8s(text), letters(";/?:@&=+$,#"));
    if (uri instanceof ThrownStaticValueStop) return uri;
    return uri;
  }
  if (path === "decodeURIComponent") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    const uri = decodeUri(cowDeref_U8s(text), NOTHING);
    if (uri instanceof ThrownStaticValueStop) return uri;
    return uri;
  }
  if (path === "encodeURI") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    const uri = encodeUri(cowDeref_U8s(text), letters(";/?:@&=+$,#-_.!~*'()"));
    if (uri instanceof ThrownStaticValueStop) return uri;
    return uri;
  }
  if (path === "encodeURIComponent") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    const uri = encodeUri(cowDeref_U8s(text), letters("-_.!~*'()"));
    if (uri instanceof ThrownStaticValueStop) return uri;
    return uri;
  }
  if (path === "escape") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    return escape(cowDeref_U8s(text));
  }
  if (path === "unescape") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    const textOfUnits2 = callsTextOfUnits(unescape(wtf8ToUtf16(cowDeref_U8s(text)).all()).all());
    if (textOfUnits2 instanceof ThrownStaticValueStop) return textOfUnits2;
    return textOfUnits2;
  }
  if (path === "isFinite") {
    const firstNumber = staticValueToNumber(first);
    if (firstNumber instanceof ThrownStaticValueStop) return firstNumber;
    const boolean2 = callsBoolean(numberIsFinite(+firstNumber));
    if (boolean2 instanceof ThrownStaticValueStop) return boolean2;
    return boolean2;
  }
  if (path === "isNaN") {
    const firstNumber = staticValueToNumber(first);
    if (firstNumber instanceof ThrownStaticValueStop) return firstNumber;
    const boolean2 = callsBoolean(!rawEquals(firstNumber, firstNumber));
    if (boolean2 instanceof ThrownStaticValueStop) return boolean2;
    return boolean2;
  }
  if (path === "isPrototypeOf") {
    if (!staticValueIsObject(first) || (staticValueIsObject(this_) && this_.kind !== StaticValueKind.Builtin)) {
      // Nothing created by evaluating an expression is anything's prototype.
      const falseBoolean = callsBoolean(false);
      if (falseBoolean instanceof ThrownStaticValueStop) return falseBoolean;
      return falseBoolean;
    }
  }
  if (path === "parseFloat") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    const number2 = callsNumber(parseFloat(cowDeref_U8s(text)));
    if (number2 instanceof ThrownStaticValueStop) return number2;
    return number2;
  }
  if (path === "parseInt") {
    const text = staticValueToString(first);
    if (text instanceof ThrownStaticValueStop) return text;
    // A string, regardless of the arguments. Its content depends on the time and the time zone.
    const bytes = cowDeref_U8s(text);
    const number2 = staticValueToNumber(arg(args, 1));
    if (number2 instanceof ThrownStaticValueStop) return number2;
    const x = parseInt(bytes, toInt32(number2));
    if (x === null) return new ThrownStaticValueStop(Stop.Abort);
    const number3 = callsNumber(x);
    if (number3 instanceof ThrownStaticValueStop) return number3;
    return number3;
  }
  if (path === "Date") return staticValueString_U8s(THU_JAN_GMT);
  // `Date.parse`, whose result depends on the time zone, and anything that throws without
  // `new`.
  return new ThrownStaticValueStop(Stop.Abort);
}

/** `new function(...args)` for a function in `callAllowed`. */
export function construct(function_: BuiltinsBuiltin, args: Lasting<StaticValue[]>): StaticValue | ThrownStaticValueStop {
  if (hasPrototype(args)) return new ThrownStaticValueStop(Stop.Abort);
  const first = arg(args, 0);
  const name2 = builtinName(function_);
  if (name2 === "Map") {
    const entries = pinned(new Vec<[StaticValue, StaticValue]>());
    if (staticValueIsNullish(first)) return { kind: StaticValueKind.Map, value: entries };
    const result = iterate(first);
    if (result instanceof ThrownStaticValueStop) return result;
    for (const entry of result.all()) {
      if (!staticValueIsObject(entry)) return new ThrownStaticValueStop(Stop.Abort);
      const member = getMember(entry, { kind: PropertyKeyKind.String, value: { kind: CowKind.Borrowed, value: letters("0") } });
      if (member instanceof ThrownStaticValueStop) return member;
      const key = withoutNegativeZero(member);
      const value = getMember(entry, { kind: PropertyKeyKind.String, value: { kind: CowKind.Borrowed, value: letters("1") } });
      if (value instanceof ThrownStaticValueStop) return value;
      const staticValues = entries.all();
      const vec = pinned(new Vec<StaticValue>());
      vec.reserve(staticValues.length);
      for (const staticValue of staticValues) vec.push(staticValue[0]);
      const at = findSame_MapIterStaticValueAndStaticValueFn(vec.all(), key);
      if (at instanceof ThrownStaticValueStop) return at;
      if (at !== null) entries.room[at] = [entries.room[at][0], value];
      else entries.push([key, value]);
    }
    return { kind: StaticValueKind.Map, value: entries };
  }
  if (name2 === "Set") {
    const items = pinned(new Vec<StaticValue>());
    if (staticValueIsNullish(first)) return { kind: StaticValueKind.Set, value: items };
    const result = iterate(first);
    if (result instanceof ThrownStaticValueStop) return result;
    for (const item of result.all()) {
      const same = findSame(items.all(), item);
      if (same instanceof ThrownStaticValueStop) return same;
      if (same === null) items.push(withoutNegativeZero(item));
    }
    return { kind: StaticValueKind.Set, value: items };
  }
  if (name2 === "Object") {
    if (staticValueIsNullish(first)) return { kind: StaticValueKind.Object, value: new Vec<[PropertyKey, StaticValue]>() };
    if (staticValueIsObject(first)) return cloneStaticValue(first);
    return { kind: StaticValueKind.Wrapper, value: boxed<StaticValue>(cloneStaticValue(first)) };
  }
  if (name2 === "Boolean" || name2 === "Number") {
    const result = call(function_, { kind: StaticValueKind.Undefined }, args);
    if (result instanceof ThrownStaticValueStop) return result;
    return { kind: StaticValueKind.Wrapper, value: boxed<StaticValue>(result) };
  }
  if (name2 === "String") {
    const x = args.length === 0;
    let cow: Cow<Bytes, Pinned<Buf>>;
    if (x) {
      cow = { kind: CowKind.Borrowed, value: NOTHING };
    } else {
      const result = staticValueToString(first);
      if (result instanceof ThrownStaticValueStop) return result;
      cow = result;
    }
    return { kind: StaticValueKind.Wrapper, value: boxed<StaticValue>({ kind: StaticValueKind.String, value: cow }) };
  }
  if (name2 === "RegExp") {
    const flags = arg(args, 1);
    if (first.kind === StaticValueKind.Regex && flags.kind === StaticValueKind.Undefined) return cloneStaticValue(first);
    let pattern: Cow<Bytes, Pinned<Buf>>;
    let flags2: Cow<Bytes, Pinned<Buf>>;
    if (first.kind === StaticValueKind.Regex) {
      const firstPattern = first.pattern;
      const cow: Cow<Bytes, Pinned<Buf>> = firstPattern.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: firstPattern.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(firstPattern.value.bytes())) };
      const result = staticValueToString(flags);
      if (result instanceof ThrownStaticValueStop) return result;
      pattern = cow;
      flags2 = result;
    } else {
      let cow: Cow<Bytes, Pinned<Buf>>;
      if (first.kind === StaticValueKind.Undefined) {
        cow = { kind: CowKind.Borrowed, value: NOTHING };
      } else {
        const result = staticValueToString(first);
        if (result instanceof ThrownStaticValueStop) return result;
        cow = result;
      }
      let cow2: Cow<Bytes, Pinned<Buf>>;
      if (flags.kind === StaticValueKind.Undefined) {
        cow2 = { kind: CowKind.Borrowed, value: NOTHING };
      } else {
        const result = staticValueToString(flags);
        if (result instanceof ThrownStaticValueStop) return result;
        cow2 = result;
      }
      pattern = cow;
      flags2 = cow2;
    }
    const regex = newRegex(pattern, cowDeref_U8s(flags2));
    if (regex === null) return new ThrownStaticValueStop(Stop.Abort);
    return regex;
  }
  // `Date`, and anything that isn't a constructor.
  return new ThrownStaticValueStop(Stop.Abort);
}

/** `regex.flags` for a regular expression created with `flags`. `null` if they aren't valid. */
export function sortedFlags(flags: Bytes): Cow<Bytes, Pinned<Buf>> | null {
  const sorted = pinned(new Buf());
  for (const item of ORDER) {
    if (!containsChar(flags, item)) continue;
    sorted.push(item);
  }
  if (sorted.length !== flags.length || (containsChar(flags, ch("u")) && containsChar(flags, ch("v")))) return null;
  return isSame(sorted.bytes(), flags) ? { kind: CowKind.Borrowed, value: flags } : { kind: CowKind.Owned, value: sorted };
}

const ORDER: Bytes = bytesOf("dgimsuvy");

/** `new RegExp(pattern, flags)`. `null` if that throws. */
function newRegex(pattern: Cow<Bytes, Pinned<Buf>>, flags: Bytes): StaticValue | null {
  const cow = sortedFlags(flags);
  if (cow === null) return null;
  const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
  const flags2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: buf };
  if (
    failsWith(
      () => validatePattern(cowDeref_U8s(pattern), Mode.fromFlags(cowDeref_U8s(flags2)), Options.default(), new ValidatorIgnoreAsHandler()),
      ThrownValidatorSyntaxError,
    )
  )
    return null;
  return { kind: StaticValueKind.Regex, pattern: escapeSource(pattern), flags: flags2 };
}

/** `Map` keys and `Set` elements never hold `-0`. */
function withoutNegativeZero(value: StaticValue): StaticValue {
  "use inline";
  if (value.kind === StaticValueKind.Number) {
    // `-0.0 + 0.0` is `0.0`.
    return { kind: StaticValueKind.Number, value: value.value + 0 };
  }
  return value;
}

/** The index in `items` of the element that's `SameValueZero`-equal to `value`. */
function findSame(items: Lasting<StaticValue[]>, value: StaticValue): usize | null | ThrownStaticValueStop {
  "use inline";
  for (let i = 0; i < items.length; i++) {
    const result = staticValueSameValueZero(items[i], value);
    if (result instanceof ThrownStaticValueStop) return result;
    if (result) return i;
  }
  return null;
}

/** The index in `items` of the element that's `SameValueZero`-equal to `value`. */
function findSame_MapIterStaticValueAndStaticValueFn(
  items: Lasting<StaticValue[]>,
  value: StaticValue,
): usize | null | ThrownStaticValueStop {
  "use inline";
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const result = staticValueSameValueZero(item, value);
    if (result instanceof ThrownStaticValueStop) return result;
    if (result) return i;
  }
  return null;
}

/** `BigInt(value)` */
function toBigint(value: StaticValue): StaticValue | ThrownStaticValueStop {
  const result = staticValueToPrimitive(value);
  if (result instanceof ThrownStaticValueStop) return result;
  let wide: Wide;
  matched: {
    switch (result.kind) {
      case StaticValueKind.BigInt:
        wide = result.value;
        break matched;
      case StaticValueKind.Bool:
        wide = new Wide(u64(bitOf(result.value)), 0n);
        break matched;
      case StaticValueKind.Number: {
        const n = result.value;
        if (numberFract(+n) === 0 && numberAbs(+n) < 1.7e38) {
          wide = i128OfFloat(n);
          break matched;
        }
        break;
      }
      case StaticValueKind.String: {
        const text = result.value;
        const stringToBigint2 = stringToBigint(cowDeref_U8s(text));
        if (stringToBigint2 instanceof ThrownStaticValueStop) return stringToBigint2;
        if (stringToBigint2 === null) return new ThrownStaticValueStop(Stop.Abort);
        wide = stringToBigint2;
        break matched;
      }
    }
    return new ThrownStaticValueStop(Stop.Abort);
  }
  return { kind: StaticValueKind.BigInt, value: wide };
}

function stringMethod(name: Bytes, text: Cow<Bytes, Pinned<Buf>>, args: Lasting<StaticValue[]>): StaticValue | ThrownStaticValueStop {
  const first = arg(args, 0);
  const second = arg(args, 1);
  if (isText(name, "toString")) {
    const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: text.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
    return { kind: StaticValueKind.String, value: cow };
  }
  if (isText(name, "trim")) {
    let cow: Cow<Bytes, Pinned<Buf>>;
    if (text.kind === CowKind.Borrowed) {
      const text2 = text.value;
      // The part of `text` that `part` returns.
      cow = { kind: CowKind.Borrowed, value: trimJsWhitespace(text2) };
    } else {
      const text2 = text.value;
      cow = { kind: CowKind.Owned, value: pinned(Buf.of(trimJsWhitespace(text2.bytes()))) };
    }
    return { kind: StaticValueKind.String, value: cow };
  }
  if (isText(name, "trimStart")) {
    const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: trimJsWhitespaceStart(text.value) }
      : { kind: CowKind.Owned, value: pinned(Buf.of(trimJsWhitespaceStart(text.value.bytes()))) };
    return { kind: StaticValueKind.String, value: cow };
  }
  if (isText(name, "trimEnd")) {
    const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: trimJsWhitespaceEnd(text.value) }
      : { kind: CowKind.Owned, value: pinned(Buf.of(trimJsWhitespaceEnd(text.value.bytes()))) };
    return { kind: StaticValueKind.String, value: cow };
  }
  if (isText(name, "toLowerCase")) {
    const lowerCase = toLowerCase(cowDeref_U8s(text));
    let cow: Cow<Bytes, Pinned<Buf>>;
    if (lowerCase.kind === CowKind.Borrowed) {
      const textCow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: text.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
      cow = textCow;
    } else {
      const mapped = lowerCase.value;
      cow = { kind: CowKind.Owned, value: mapped };
    }
    return { kind: StaticValueKind.String, value: cow };
  }
  if (isText(name, "toUpperCase")) {
    const upperCase = toUpperCase(cowDeref_U8s(text));
    let cow: Cow<Bytes, Pinned<Buf>>;
    if (upperCase.kind === CowKind.Borrowed) {
      const textCow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: text.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
      cow = textCow;
    } else {
      const mapped = upperCase.value;
      cow = { kind: CowKind.Owned, value: mapped };
    }
    return { kind: StaticValueKind.String, value: cow };
  }
  if (isText(name, "concat")) {
    const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: text.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
    let all: Cow<Bytes, Pinned<Buf>> = cow;
    for (const more of args) {
      const result = staticValueToString(more);
      if (result instanceof ThrownStaticValueStop) return result;
      all = jsStringConcat(all, result);
      if (cowDeref_U8s(all).length > MAX_LEN) return new ThrownStaticValueStop(Stop.Abort);
    }
    return { kind: StaticValueKind.String, value: all };
  }
  if (isText(name, "normalize")) {
    let isForm: boolean;
    if (first.kind === StaticValueKind.Undefined) {
      isForm = true;
    } else {
      const cow = staticValueToString(first);
      if (cow instanceof ThrownStaticValueStop) return cow;
      const x = cowDeref_U8s(cow);
      if (isText(x, "NFC") || isText(x, "NFD") || isText(x, "NFKC") || isText(x, "NFKD")) isForm = true;
      else isForm = false;
    }
    if (isForm && firstNonAscii(cowDeref_U8s(text)) === null) {
      const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: text.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
      return { kind: StaticValueKind.String, value: cow };
    }
    return new ThrownStaticValueStop(Stop.Abort);
  }
  const units = pinned(wtf8ToUtf16(cowDeref_U8s(text)));
  const len = units.length;
  if (isText(name, "at")) {
    const index = atIndex(first, len);
    if (index instanceof ThrownStaticValueStop) return index;
    if (index !== null) {
      const result = callsTextOfUnits(subarray(units.room, index, index + 1));
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    return { kind: StaticValueKind.Undefined };
  }
  if (isText(name, "charAt")) {
    const index = staticValueToInteger(first);
    if (index instanceof ThrownStaticValueStop) return index;
    if (index >= 0 && index < len) {
      const result = callsTextOfUnits(subarray(units.room, usizeOfFloat(index), usizeOfFloat(index) + 1));
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    const text = callsTextOfUnits([]);
    if (text instanceof ThrownStaticValueStop) return text;
    return text;
  }
  if (isText(name, "charCodeAt")) {
    const index = staticValueToInteger(first);
    if (index instanceof ThrownStaticValueStop) return index;
    let x: number;
    if (index >= 0) {
      const at = usizeOfFloat(index);
      x = at < units.length ? units.room[at] : floatOf(0x7ff8000000000000n);
    } else {
      x = floatOf(0x7ff8000000000000n);
    }
    const number2 = callsNumber(x);
    if (number2 instanceof ThrownStaticValueStop) return number2;
    return number2;
  }
  if (isText(name, "codePointAt")) {
    const index = staticValueToInteger(first);
    if (index instanceof ThrownStaticValueStop) return index;
    let rest: Lasting<u16[]>;
    if (index >= 0) {
      const from = usizeOfFloat(index);
      rest = from <= units.length ? subarray(units.room, from, units.length) : [];
    } else {
      rest = [];
    }
    const rest2 = rest;
    let at: usize = 0;
    const next = (): u32 | null => {
      if (!(at <= rest2.length && at !== rest2.length)) return null;
      const [c, len]: [u32, u8] = decodeWtf16Raw(subarray(rest2, at));
      at += len;
      return c;
    };
    let at2: usize = 0;
    const next2 = (): u32 | null => {
      if (!(at2 <= rest2.length && at2 !== rest2.length)) return null;
      const [c, len]: [u32, u8] = decodeWtf16Raw(subarray(rest2, at2));
      at2 += len;
      return c;
    };
    let found: u32 | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      found = item;
      break;
    }
    return found !== null ? { kind: StaticValueKind.Number, value: found } : { kind: StaticValueKind.Undefined };
  }
  if (isText(name, "endsWith")) {
    if (first.kind === StaticValueKind.Regex) return new ThrownStaticValueStop(Stop.Abort);
    const cow = staticValueToString(first);
    if (cow instanceof ThrownStaticValueStop) return cow;
    const search = pinned(wtf8ToUtf16(cowDeref_U8s(cow)));
    let end: usize;
    if (second.kind === StaticValueKind.Undefined) {
      end = len;
    } else {
      const index = clampedIndex(second, len);
      if (index instanceof ThrownStaticValueStop) return index;
      end = index;
    }
    const result = callsBoolean(
      end >= search.length && isSameList(subarray(units.room, end - search.length, end), search.all(), (x, y) => x === y),
    );
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (isText(name, "startsWith")) {
    if (first.kind === StaticValueKind.Regex) return new ThrownStaticValueStop(Stop.Abort);
    const cow = staticValueToString(first);
    if (cow instanceof ThrownStaticValueStop) return cow;
    const search = pinned(wtf8ToUtf16(cowDeref_U8s(cow)));
    const index = clampedIndex(second, len);
    if (index instanceof ThrownStaticValueStop) return index;
    const result = callsBoolean(
      units.length - index >= search.length &&
        isSameList(subarray(units.room, index, index + search.length), search.all(), (x, y) => x === y),
    );
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (isText(name, "includes")) {
    if (first.kind === StaticValueKind.Regex) return new ThrownStaticValueStop(Stop.Abort);
    const cow = staticValueToString(first);
    if (cow instanceof ThrownStaticValueStop) return cow;
    const search = pinned(wtf8ToUtf16(cowDeref_U8s(cow)));
    const index = clampedIndex(second, len);
    if (index instanceof ThrownStaticValueStop) return index;
    const boolean2 = callsBoolean(indexOf(units.all(), search.all(), index) !== null);
    if (boolean2 instanceof ThrownStaticValueStop) return boolean2;
    return boolean2;
  }
  if (isText(name, "indexOf")) {
    const cow = staticValueToString(first);
    if (cow instanceof ThrownStaticValueStop) return cow;
    const search = pinned(wtf8ToUtf16(cowDeref_U8s(cow)));
    const index = clampedIndex(second, len);
    if (index instanceof ThrownStaticValueStop) return index;
    const indexOrMinusOne2 = indexOrMinusOne(indexOf(units.all(), search.all(), index));
    if (indexOrMinusOne2 instanceof ThrownStaticValueStop) return indexOrMinusOne2;
    return indexOrMinusOne2;
  }
  if (isText(name, "lastIndexOf")) {
    const cow = staticValueToString(first);
    if (cow instanceof ThrownStaticValueStop) return cow;
    const search = pinned(wtf8ToUtf16(cowDeref_U8s(cow)));
    const position = staticValueToNumber(second);
    if (position instanceof ThrownStaticValueStop) return position;
    const from = !rawEquals(position, position) ? len : usizeOfFloat(numberClamp(+Math.trunc(+position), +0, +len));
    const indexOrMinusOne2 = indexOrMinusOne(lastIndexOf(units.all(), search.all(), from));
    if (indexOrMinusOne2 instanceof ThrownStaticValueStop) return indexOrMinusOne2;
    return indexOrMinusOne2;
  }
  if (isText(name, "padEnd") || isText(name, "padStart")) {
    const index = staticValueToInteger(first);
    if (index instanceof ThrownStaticValueStop) return index;
    const target = numberMax(+index, +0);
    let filler: Pinned<Vec<u16>>;
    if (second.kind === StaticValueKind.Undefined) {
      filler = vecOf([32]);
    } else {
      const cow = staticValueToString(second);
      if (cow instanceof ThrownStaticValueStop) return cow;
      filler = wtf8ToUtf16(cowDeref_U8s(cow));
    }
    if (target <= len || filler.length === 0) {
      const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: text.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
      return { kind: StaticValueKind.String, value: cow };
    }
    if (target > MAX_LEN) return new ThrownStaticValueStop(Stop.Abort);
    const all = filler.all();
    const count = all.length;
    const count2 = usizeOfFloat(target) - len;
    let padded: Pinned<Vec<u16>>;
    if (isText(name, "padEnd")) {
      const unitsAll = units.all();
      const vec = pinned(new Vec<u16>());
      vec.add(unitsAll);
      for (let i = 0; i < count2; i++) vec.push(all[i % count]);
      padded = vec;
    } else {
      const unitsAll = units.all();
      const vec = pinned(new Vec<u16>());
      for (let i = 0; i < count2; i++) vec.push(all[i % count]);
      vec.add(unitsAll);
      padded = vec;
    }
    const textOfUnits2 = callsTextOfUnits(padded.all());
    if (textOfUnits2 instanceof ThrownStaticValueStop) return textOfUnits2;
    return textOfUnits2;
  }
  if (isText(name, "slice")) {
    const fromRelativeArg = relativeArg(first, len, 0);
    if (fromRelativeArg instanceof ThrownStaticValueStop) return fromRelativeArg;
    const to = relativeArg(second, len, len);
    if (to instanceof ThrownStaticValueStop) return to;
    const result = callsTextOfUnits(fromRelativeArg <= to && to <= units.length ? subarray(units.room, fromRelativeArg, to) : []);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (isText(name, "substr")) {
    const fromRelativeArg = relativeArg(first, len, 0);
    if (fromRelativeArg instanceof ThrownStaticValueStop) return fromRelativeArg;
    let count: number;
    if (second.kind === StaticValueKind.Undefined) {
      count = len;
    } else {
      const integer = staticValueToInteger(second);
      if (integer instanceof ThrownStaticValueStop) return integer;
      count = integer;
    }
    const to = usizeOfFloat(numberClamp(+(fromRelativeArg + count), +0, +len));
    const result = callsTextOfUnits(fromRelativeArg <= to && to <= units.length ? subarray(units.room, fromRelativeArg, to) : []);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (isText(name, "substring")) {
    const fromClampedIndex = clampedIndex(first, len);
    if (fromClampedIndex instanceof ThrownStaticValueStop) return fromClampedIndex;
    let to: usize;
    if (second.kind === StaticValueKind.Undefined) {
      to = len;
    } else {
      const index = clampedIndex(second, len);
      if (index instanceof ThrownStaticValueStop) return index;
      to = index;
    }
    const text = callsTextOfUnits(subarray(units.room, Math.min(fromClampedIndex, to), Math.max(fromClampedIndex, to)));
    if (text instanceof ThrownStaticValueStop) return text;
    return text;
  }
  // The argument of the methods that throw when they're passed a regular expression.
  return new ThrownStaticValueStop(Stop.Abort);
}

function numberMethod(name: Bytes, n: number, args: Lasting<StaticValue[]>): StaticValue | ThrownStaticValueStop {
  const first = arg(args, 0);
  const digits = staticValueToInteger(first);
  if (digits instanceof ThrownStaticValueStop) return digits;
  const isGiven = first.kind !== StaticValueKind.Undefined;
  let text: Pinned<Buf>;
  if (isText(name, "toExponential") && !numberIsFinite(+n)) {
    text = numberToString(n);
  } else if (isText(name, "toExponential") && digits >= 0 && digits <= 100) {
    text = Buf.of(FormatDouble.toExponential(zeros(124), n, isGiven ? u32OfFloat(digits) : null));
  } else if (isText(name, "toFixed") && digits >= 0 && digits <= 100) {
    text = Buf.of(FormatDouble.toFixed(zeros(124), n, u32OfFloat(digits)));
  } else if (isText(name, "toPrecision") && (!isGiven || !numberIsFinite(+n))) {
    text = numberToString(n);
  } else if (isText(name, "toPrecision") && digits >= 1 && digits <= 100) {
    text = Buf.of(FormatDouble.toPrecision(zeros(124), n, u32OfFloat(digits)));
  } else if (isText(name, "toString") && !isGiven) {
    text = numberToString(n);
  } else if (isText(name, "toString") && digits >= 2 && digits <= 36) {
    text = toRadixString(n, u32OfFloat(digits));
  } else {
    return new ThrownStaticValueStop(Stop.Abort);
  }
  return staticValueString(text);
}

function arrayMethod(name: Bytes, items: Lasting<StaticValue[]>, args: Lasting<StaticValue[]>): StaticValue | ThrownStaticValueStop {
  const first = arg(args, 0);
  const second = arg(args, 1);
  const len = items.length;
  const test = (i: usize, staticValue: StaticValue): boolean | ThrownStaticValueStop => {
    // True if the callback accepts the element at `i`.
    const args = element(staticValue);
    const args2: StaticValue = { kind: StaticValueKind.Number, value: i as number };
    const args3: StaticValue = {
      kind: StaticValueKind.Array,
      value: pinned(vecOf(items.map(x => cloneStaticValue(x)))),
    };
    const staticValue2 = callValue(first, second, [args, args2, args3]);
    if (staticValue2 instanceof ThrownStaticValueStop) return staticValue2;
    return staticValueIsTruthy(staticValue2);
  };
  // Even an empty array requires a function.
  const holds =
    (isText(name, "every") || isText(name, "some") || isText(name, "filter") || isText(name, "find") || isText(name, "findIndex")) &&
    !(first.kind === StaticValueKind.Builtin && builtinIsCallable(first.value));
  if (holds) return new ThrownStaticValueStop(Stop.Abort);
  if (isText(name, "at")) {
    const result = atIndex(first, len);
    if (result instanceof ThrownStaticValueStop) return result;
    return result !== null ? element(items[result]) : { kind: StaticValueKind.Undefined };
  }
  if (isText(name, "concat")) {
    const all = pinned(vecOf(items.map(x => cloneStaticValue(x))));
    for (const more of args) {
      if (more.kind === StaticValueKind.Array) {
        const more2 = more.value;
        for (const item of more2.all()) all.push(cloneStaticValue(item));
      } else {
        if (more.kind === StaticValueKind.Object) {
          const properties = more.value;
          if (properties.all().some(x => propertyKeyAsStr(x[0]) === null)) return new ThrownStaticValueStop(Stop.Abort);
        }
        all.push(cloneStaticValue(more));
      }
    }
    return { kind: StaticValueKind.Array, value: all };
  }
  if (isText(name, "entries")) {
    const all = pinned(new Vec<StaticValue>());
    all.reserve(items.length);
    for (let i = 0; i < items.length; i++) all.push(pair({ kind: StaticValueKind.Number, value: i as number }, element(items[i])));
    return { kind: StaticValueKind.Iterator, first: IteratorKind.Array, second: all };
  }
  if (isText(name, "keys")) {
    const all = pinned(new Vec<StaticValue>());
    all.reserve(len);
    for (let i = 0; i < len; i++) all.push({ kind: StaticValueKind.Number, value: i as number });
    return { kind: StaticValueKind.Iterator, first: IteratorKind.Array, second: all };
  }
  if (isText(name, "values")) {
    return {
      kind: StaticValueKind.Iterator,
      first: IteratorKind.Array,
      second: mappedList<StaticValue, StaticValue>(items, item => element(item)),
    };
  }
  if (isText(name, "every")) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === StaticValueKind.Hole) continue;
      const result = test(i, item);
      if (result instanceof ThrownStaticValueStop) return result;
      if (!result) {
        const falseBoolean = callsBoolean(false);
        if (falseBoolean instanceof ThrownStaticValueStop) return falseBoolean;
        return falseBoolean;
      }
    }
    const result = callsBoolean(true);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (isText(name, "some")) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if ((item as StaticValue).kind === StaticValueKind.Hole) continue;
      const result = test(i, item);
      if (result instanceof ThrownStaticValueStop) return result;
      if (result) {
        const trueBoolean = callsBoolean(true);
        if (trueBoolean instanceof ThrownStaticValueStop) return trueBoolean;
        return trueBoolean;
      }
    }
    const result = callsBoolean(false);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (isText(name, "filter")) {
    const filtered = pinned(new Vec<StaticValue>());
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if ((item as StaticValue).kind === StaticValueKind.Hole) continue;
      const result = test(i, item);
      if (result instanceof ThrownStaticValueStop) return result;
      if (result) filtered.push(cloneStaticValue(item));
    }
    return { kind: StaticValueKind.Array, value: filtered };
  }
  if (isText(name, "find") || isText(name, "findIndex")) {
    for (let i = 0; i < items.length; i++) {
      const item2 = items[i];
      const result = test(i, item2);
      if (result instanceof ThrownStaticValueStop) return result;
      if (result) {
        if (isText(name, "find")) return element(item2);
        const number2 = callsNumber(i as number);
        if (number2 instanceof ThrownStaticValueStop) return number2;
        return number2;
      }
    }
    if (isText(name, "find")) return { kind: StaticValueKind.Undefined };
    const result = callsNumber(-1);
    if (result instanceof ThrownStaticValueStop) return result;
    return result;
  }
  if (isText(name, "flat")) {
    let depth: number;
    if (first.kind === StaticValueKind.Undefined) {
      depth = 1;
    } else {
      const result = staticValueToInteger(first);
      if (result instanceof ThrownStaticValueStop) return result;
      depth = result;
    }
    const flat = pinned(new Vec<StaticValue>());
    flatten(items, depth, flat);
    return { kind: StaticValueKind.Array, value: flat };
  }
  if (isText(name, "includes")) {
    const fromRelativeArg = relativeArg(second, len, 0);
    if (fromRelativeArg instanceof ThrownStaticValueStop) return fromRelativeArg;
    const same = findSame(subarray(items, fromRelativeArg), first);
    if (same instanceof ThrownStaticValueStop) return same;
    const boolean2 = callsBoolean(same !== null);
    if (boolean2 instanceof ThrownStaticValueStop) return boolean2;
    return boolean2;
  }
  if (isText(name, "indexOf")) {
    const fromRelativeArg = relativeArg(second, len, 0);
    if (fromRelativeArg instanceof ThrownStaticValueStop) return fromRelativeArg;
    let skips = true;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if ((item as StaticValue).kind === StaticValueKind.Hole) continue;
      if (skips && i < fromRelativeArg) continue;
      skips = false;
      const equals = staticValueStrictEquals(item, first);
      if (equals instanceof ThrownStaticValueStop) return equals;
      if (equals) {
        const number2 = callsNumber(i as number);
        if (number2 instanceof ThrownStaticValueStop) return number2;
        return number2;
      }
    }
    const number2 = callsNumber(-1);
    if (number2 instanceof ThrownStaticValueStop) return number2;
    return number2;
  }
  if (isText(name, "lastIndexOf")) {
    let from: number;
    if (args.length === 0 || args.length === 1) {
      from = (len as number) - 1;
    } else {
      const fromInteger = staticValueToInteger(second);
      if (fromInteger instanceof ThrownStaticValueStop) return fromInteger;
      if (fromInteger < 0) from = (len as number) + fromInteger;
      else from = numberMin(+fromInteger, +((len as number) - 1));
    }
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if ((item as StaticValue).kind === StaticValueKind.Hole) continue;
      if ((i as number) <= from) {
        const equals = staticValueStrictEquals(item, first) as boolean | ThrownStaticValueStop;
        if (equals instanceof ThrownStaticValueStop) return equals;
        if (equals) {
          const number2 = callsNumber(i as number) as StaticValue | ThrownStaticValueStop;
          if (number2 instanceof ThrownStaticValueStop) return number2;
          return number2;
        }
      }
    }
    const number2 = callsNumber(-1) as StaticValue | ThrownStaticValueStop;
    if (number2 instanceof ThrownStaticValueStop) return number2;
    return number2;
  }
  if (isText(name, "join")) {
    if (first.kind === StaticValueKind.Undefined) {
      const result = join(items, letters(",")) as Cow<Bytes, Pinned<Buf>> | ThrownStaticValueStop;
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.String, value: result };
    }
    const cow = staticValueToString(first) as Cow<Bytes, Pinned<Buf>> | ThrownStaticValueStop;
    if (cow instanceof ThrownStaticValueStop) return cow;
    const itemsJoin = join(items, cowDeref_U8s(cow));
    if (itemsJoin instanceof ThrownStaticValueStop) return itemsJoin;
    return { kind: StaticValueKind.String, value: itemsJoin };
  }
  if (isText(name, "toString")) {
    const result = join(items, letters(",")) as Cow<Bytes, Pinned<Buf>> | ThrownStaticValueStop;
    if (result instanceof ThrownStaticValueStop) return result;
    return { kind: StaticValueKind.String, value: result };
  }
  if (isText(name, "slice")) {
    const fromRelativeArg = relativeArg(first, len, 0) as usize | ThrownStaticValueStop;
    if (fromRelativeArg instanceof ThrownStaticValueStop) return fromRelativeArg;
    const to = relativeArg(second, len, len);
    if (to instanceof ThrownStaticValueStop) return to;
    return {
      kind: StaticValueKind.Array,
      value: pinned(
        vecOf((fromRelativeArg <= to && to <= items.length ? subarray(items, fromRelativeArg, to) : []).map(x => cloneStaticValue(x))),
      ),
    };
  }
  // It may have a `Symbol.isConcatSpreadable`.
  return new ThrownStaticValueStop(Stop.Abort);
}

function flatten(items: Lasting<StaticValue[]>, depth: number, into: Pinned<Vec<StaticValue>>): void {
  for (const item of items) {
    if (item.kind !== StaticValueKind.Hole) {
      if (item.kind === StaticValueKind.Array && depth >= 1) {
        const inner = item.value;
        flatten(inner.all(), depth - 1, into);
      } else {
        into.push(cloneStaticValue(item));
      }
    }
  }
}

function mapMethod(
  name: Bytes,
  entries: Lasting<[StaticValue, StaticValue][]>,
  args: Lasting<StaticValue[]>,
): StaticValue | ThrownStaticValueStop {
  if (isText(name, "get")) {
    const all = pinned(new Vec<StaticValue>());
    all.reserve(entries.length);
    for (const entry of entries) all.push(entry[0]);
    const result = findSame_MapIterStaticValueAndStaticValueFn(all.all(), arg(args, 0));
    if (result instanceof ThrownStaticValueStop) return result;
    return result !== null ? cloneStaticValue(entries[result][1]) : { kind: StaticValueKind.Undefined };
  }
  if (isText(name, "has")) {
    const all = pinned(new Vec<StaticValue>());
    all.reserve(entries.length);
    for (const entry of entries) all.push(entry[0]);
    const result = findSame_MapIterStaticValueAndStaticValueFn(all.all(), arg(args, 0));
    if (result instanceof ThrownStaticValueStop) return result;
    const boolean2 = callsBoolean(result !== null);
    if (boolean2 instanceof ThrownStaticValueStop) return boolean2;
    return boolean2;
  }
  if (isText(name, "entries")) {
    const all = pinned(new Vec<StaticValue>());
    all.reserve(entries.length);
    for (const [key, value] of entries) all.push(pair(cloneStaticValue(key), cloneStaticValue(value)));
    return { kind: StaticValueKind.Iterator, first: IteratorKind.Map, second: all };
  }
  if (isText(name, "keys")) {
    const all = pinned(new Vec<StaticValue>());
    all.reserve(entries.length);
    for (const entry of entries) all.push(cloneStaticValue(entry[0]));
    return { kind: StaticValueKind.Iterator, first: IteratorKind.Map, second: all };
  }
  if (isText(name, "values")) {
    const all = pinned(new Vec<StaticValue>());
    all.reserve(entries.length);
    for (const entry of entries) all.push(cloneStaticValue(entry[1]));
    return { kind: StaticValueKind.Iterator, first: IteratorKind.Map, second: all };
  }
  return new ThrownStaticValueStop(Stop.Abort);
}

function setMethod(name: Bytes, items: Lasting<StaticValue[]>, args: Lasting<StaticValue[]>): StaticValue | ThrownStaticValueStop {
  if (isText(name, "has")) {
    const result = findSame(items, arg(args, 0));
    if (result instanceof ThrownStaticValueStop) return result;
    const boolean2 = callsBoolean(result !== null);
    if (boolean2 instanceof ThrownStaticValueStop) return boolean2;
    return boolean2;
  }
  if (isText(name, "entries")) {
    return {
      kind: StaticValueKind.Iterator,
      first: IteratorKind.Set,
      second: mappedList<StaticValue, StaticValue>(items, item => pair(cloneStaticValue(item), cloneStaticValue(item))),
    };
  }
  if (isText(name, "values")) {
    return {
      kind: StaticValueKind.Iterator,
      first: IteratorKind.Set,
      second: pinned(vecOf(items.map(x => cloneStaticValue(x)))),
    };
  }
  return new ThrownStaticValueStop(Stop.Abort);
}

/** `base ** exponent` */
export function callsPow(base: number, exponent: number): number {
  "use inline";
  if (!rawEquals(exponent, exponent) || (numberAbs(+base) === 1 && numberIsInfinite(+exponent))) return floatOf(0x7ff8000000000000n);
  return numberPowf(+base, +exponent);
}

/** The nearest number with 11 significant bits and a 5-bit exponent. */
function roundToHalfPrecision(x: number): number {
  if (!numberIsFinite(+x) || x === 0) return x;
  const exponent = Math.max(int((bitsOf(x) >> 52n) & 0x7ffn) - 0x3ff, -14);
  const unit = numberPowi(+2, exponent - 10);
  const rounded: number = numberRoundTiesEven(+(x / unit)) * unit;
  if (numberAbs(+rounded) > 65504) return numberCopysign(+floatOf(0x7ff0000000000000n), +x);
  return rounded;
}

/**
 * `Math[name](...args)`. For functions that not every implementation rounds correctly, such as
 * `Math.sin`, the last digit can differ from a JavaScript engine's.
 */
function math(name: string, args: Lasting<StaticValue[]>): StaticValue | ThrownStaticValueStop {
  const numbers = pinned(new Vec<number>());
  numbers.reserve(args.length);
  for (const arg of args) {
    const result = staticValueToNumber(arg);
    if (result instanceof ThrownStaticValueStop) return result;
    numbers.push(result);
  }
  const base = numbers.length > 0 ? numbers.room[0] : floatOf(0x7ff8000000000000n);
  const exponent: number = 1 < numbers.length ? numbers.room[1] : floatOf(0x7ff8000000000000n);
  const hasNan = numbers.all().some(x => !rawEquals(x, x));
  let x: number;
  if (name === "abs") {
    x = numberAbs(+base);
  } else if (name === "acos") {
    x = Math.acos(+base);
  } else if (name === "acosh") {
    x = numberAcosh(+base);
  } else if (name === "asin") {
    x = Math.asin(+base);
  } else if (name === "asinh") {
    x = numberAsinh(+base);
  } else if (name === "atan") {
    x = Math.atan(+base);
  } else if (name === "atan2") {
    x = Math.atan2(+base, +exponent);
  } else if (name === "atanh") {
    x = numberAtanh(+base);
  } else if (name === "cbrt") {
    x = Math.cbrt(+base);
  } else if (name === "ceil") {
    x = Math.ceil(+base);
  } else if (name === "clz32") {
    x = Math.clz32(toUint32(base));
  } else if (name === "cos") {
    x = Math.cos(+base);
  } else if (name === "cosh") {
    x = numberCosh(+base);
  } else if (name === "exp") {
    x = Math.exp(+base);
  } else if (name === "expm1") {
    x = numberExpM1(+base);
  } else if (name === "floor") {
    x = Math.floor(+base);
  } else if (name === "f16round") {
    x = roundToHalfPrecision(base);
  } else if (name === "fround") {
    x = +Math.fround(base);
  } else if (name === "hypot") {
    const all = numbers.all();
    let sum: number = 0;
    for (const item of all) sum = numberMax(+sum, +numberAbs(+item));
    if (numberIsInfinite(+sum)) {
      x = floatOf(0x7ff0000000000000n);
    } else if (hasNan) {
      x = floatOf(0x7ff8000000000000n);
    } else if (sum === 0) {
      x = 0;
    } else {
      let sum2: number = 0;
      let compensation: number = 0;
      for (const n of numbers.all()) {
        const scaled: number = n / sum;
        const summand: number = scaled * scaled - compensation;
        const preliminary: number = sum2 + summand;
        compensation = preliminary - sum2 - summand;
        sum2 = preliminary;
      }
      x = Math.sqrt(+sum2) * sum;
    }
  } else if (name === "imul") {
    x = Math.imul(toInt32(base), toInt32(exponent)) | 0;
  } else if (name === "log") {
    x = numberLn(+base);
  } else if (name === "log10") {
    x = Math.log10(+base);
  } else if (name === "log1p") {
    x = numberLn1p(+base);
  } else if (name === "log2") {
    x = Math.log2(+base);
  } else if ((name === "max" || name === "min") && hasNan) {
    x = floatOf(0x7ff8000000000000n);
  } else if (name === "max") {
    // `0 > -0`
    const all = numbers.all();
    let sum = floatOf(0xfff0000000000000n);
    for (const item of all) sum = item > sum || (item === 0 && sum === 0 && numberIsSignNegative(+sum)) ? item : sum;
    x = sum;
  } else if (name === "min") {
    const all = numbers.all();
    let sum = floatOf(0x7ff0000000000000n);
    for (const item of all) sum = item < sum || (item === 0 && sum === 0 && numberIsSignNegative(+item)) ? item : sum;
    x = sum;
  } else if (name === "pow") {
    x = callsPow(base, exponent);
  } else if (name === "round") {
    const floor = Math.floor(+base);
    x = numberCopysign(+(base - floor >= 0.5 ? floor + 1 : floor), +base);
  } else if (name === "sign" && (base === 0 || !rawEquals(base, base))) {
    x = base;
  } else if (name === "sign") {
    x = numberCopysign(+1, +base);
  } else if (name === "sin") {
    x = Math.sin(+base);
  } else if (name === "sinh") {
    x = numberSinh(+base);
  } else if (name === "sqrt") {
    x = Math.sqrt(+base);
  } else if (name === "tan") {
    x = Math.tan(+base);
  } else if (name === "tanh") {
    x = numberTanh(+base);
  } else if (name === "trunc") {
    x = Math.trunc(+base);
  } else {
    return new ThrownStaticValueStop(Stop.Abort);
  }
  const result = callsNumber(x);
  if (result instanceof ThrownStaticValueStop) return result;
  return result;
}

function pushPercentEscape(text: Pinned<Buf>, byte: u8): void {
  "use inline";
  text.push(ch("%"));
  text.add(hexByteUpper(byte));
}

/**
 * `Encode`: `encodeURI` and `encodeURIComponent`, which don't escape letters, digits and
 * `unescaped`. It throws for a lone surrogate.
 */
function encodeUri(text: Bytes, unescaped: Bytes): StaticValue | ThrownStaticValueStop {
  if (!isUtf8(text)) return new ThrownStaticValueStop(Stop.Abort);
  const encoded = pinned(new Buf(text.length));
  for (const byte of text) {
    if (isAsciiAlphanumeric(byte) || containsChar(unescaped, byte)) encoded.push(byte);
    else pushPercentEscape(encoded, byte);
  }
  return staticValueString(encoded);
}

function hexValue(digits: Lasting<u16[]>): u32 | null {
  let sum: u32 | null = 0;
  for (const digit of digits) {
    if (sum === null) break;
    const f = (value: u32, given: u16): u32 | null => {
      const fromU322 = fromU32(given);
      if (fromU322 === null) return null;
      const digit = toDigit(fromU322, 16);
      if (digit === null) return null;
      return ((value << 4) | digit) >>> 0;
    };
    sum = f(sum, digit);
  }
  return sum;
}

function decodeUri(text: Bytes, preserved: Bytes): StaticValue | ThrownStaticValueStop {
  "use inline";
  const uri = utilsTextDecodeUri(text, preserved);
  if (uri === null) return new ThrownStaticValueStop(Stop.Abort);
  return staticValueString(uri);
}

function escape(text: Bytes): StaticValue {
  const escaped = pinned(new Buf(text.length));
  for (const unit of wtf8ToUtf16(text).all()) {
    if (unit <= 255 && (isAsciiAlphanumeric(unit) || containsChar(letters("@*_+-./"), unit))) {
      escaped.push(unit);
    } else if (unit <= 255) {
      pushPercentEscape(escaped, unit);
    } else {
      escaped.addShort(0x7525n, 2);
      const [high, low]: Bytes = reversed(bytesOf16(unit));
      escaped.add(hexByteUpper(high));
      escaped.add(hexByteUpper(low));
    }
  }
  return staticValueString(escaped);
}

function unescape(units: Lasting<u16[]>): Vec<u16> {
  const unescaped = pinned(roomy<u16>(units.length));
  let rest = units;
  while (rest.length >= 1) {
    const unit = rest[0];
    const after = subarray(rest, 1);
    let escape: [u32, usize] | null;
    if (unit !== 37) {
      escape = null;
    } else {
      done2: {
        if (after.length >= 1) {
          const u = after[0];
          const digits = subarray(after, 1);
          if (u === 117) {
            const x: u32 | null = 4 <= digits.length ? hexValue(subarray(digits, 0, 4)) : null;
            escape = x !== null ? [x, 5] : null;
            break done2;
          }
        }
        const x: u32 | null = 2 <= after.length ? hexValue(subarray(after, 0, 2)) : null;
        escape = x !== null ? [x, 2] : null;
      }
    }
    if (escape !== null) {
      const [value, len] = escape;
      unescaped.push(value & 0xffff);
      rest = subarray(after, len);
    } else {
      unescaped.push(unit);
      rest = after;
    }
  }
  return unescaped.moved();
}

/** `Object.assign(properties, value)` */
export function assign(properties: Pinned<Vec<[PropertyKey, StaticValue]>>, value: StaticValue): true | ThrownStaticValueStop {
  if (staticValueIsNullish(value)) return true;
  if (value.kind === StaticValueKind.Object) {
    const source = value.value;
    const all = source.all();
    for (const [key, value] of all) {
      const result = setProperty(properties, clonePropertyKey(key), cloneStaticValue(value));
      if (result instanceof ThrownStaticValueStop) return result;
    }
    return true;
  }
  const result = ownEnumerable(value);
  if (result instanceof ThrownStaticValueStop) return result;
  for (const item of result.all()) {
    const key = item[0];
    const property = setProperty(properties, { kind: PropertyKeyKind.String, value: key }, item[1]);
    if (property instanceof ThrownStaticValueStop) return property;
  }
  return true;
}
