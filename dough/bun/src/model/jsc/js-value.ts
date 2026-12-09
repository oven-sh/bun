"use on demand";
import type { Any, JSObject } from "../../../../bun/rust/script.ts";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { isPlainMatch } from "../../../rust/comparing.ts";
import { Ref } from "../../../rust/core.ts";
import { i32OfFloat } from "../../../rust/integers.ts";
import { identityOf } from "../../../rust/pointers.ts";
import {
  arrayOver,
  bigIntOf,
  bytesIn,
  bytesOrTextOf,
  callInternal,
  defineProperty,
  functionOf,
  hold,
  isBoolean,
  isCell,
  isEmpty,
  isInt32,
  isNull,
  isNumber,
  isTrue,
  isTruthy,
  isUndefined,
  isVerySame,
  item,
  listOf,
  nameOf,
  newObject,
  numberOf,
  stringified,
  typeOf,
} from "../../../rust/script.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { EMPTY, i64, u64, wrapU64 } from "dough";
import {
  ArrayBuffer,
  Blob,
  BuildMessage,
  ExpectAny,
  ExpectAnything,
  ExpectArrayContaining,
  ExpectCloseTo,
  ExpectCustomAsymmetricMatcher,
  ExpectObjectContaining,
  ExpectStringContaining,
  ExpectStringMatching,
  ResolveMessage,
  TestFixtures,
  jsValueGetNumber,
  jsValueIsObject,
  jsValueToJsString,
} from "../../ahead.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import { JSTYPE_JSPromise, JSTYPE_Map, type JSType, jsTypeIsArrayBufferLike } from "../../jsc/jstype.ts";
import type { SerializedFlags } from "../../jsc/jsvalue.ts";
import { type EncodedSlice, ofText, textOfSlice } from "../core/string.ts";
import { type CallFrame, called } from "./call-frame.ts";
import { type JSStringView, view } from "./js-string.ts";
import { callCheckSlow, callCheckSlow_UnitFn } from "./top-exception-scope.ts";
import { boolTaken, cellOrNull, modelOutsideStringGiven, stringTaken, unitTaken } from "../outside.ts";
import type { OneShotHasher } from "../../wyhash/index.ts";

export class JSValue implements Value {
  constructor(readonly value: Any) {}

  eq(other: JSValue): boolean {
    return this.eq2(other);
  }

  static default(): JSValue {
    return JSVALUE_ZERO;
  }

  eq2(other: JSValue): boolean {
    return isVerySame(this.value, other.value);
  }

  hash(state: Pinned<OneShotHasher>): void {
    state.writeUsize(identityOf(this.value));
  }

  asBoolean(): boolean {
    return isTrue(this.value);
  }

  isBoolean(): boolean {
    return isBoolean(this.value);
  }

  isCell(): boolean {
    return isCell(this.value);
  }

  isEmpty(): boolean {
    return isEmpty(this.value);
  }

  isInt32(): boolean {
    return isInt32(this.value);
  }

  isNull(): boolean {
    return isNull(this.value);
  }

  isNumber(): boolean {
    return isNumber(this.value);
  }

  isUndefined(): boolean {
    return isUndefined(this.value);
  }

  asMap(): JSObject | null {
    "use inline";
    return this.jsType() === JSTYPE_Map ? (this.value as JSObject) : null;
  }

  asPromise(): JSObject | null {
    "use inline";
    return this.jsType() === JSTYPE_JSPromise ? (this.value as JSObject) : null;
  }

  isUndefinedOrNull(): boolean {
    "use inline";
    return this.isUndefined() || this.isNull();
  }

  jsType(): JSType {
    return typeOf(this.value);
  }

  static fromCell<U>(cell: U): JSValue {
    return new JSValue(cell);
  }

  static jsNumberFromInt32(i: i32): JSValue {
    return new JSValue(i);
  }

  static jsDoubleNumber(n: number): JSValue {
    return new JSValue(n);
  }

  static jsNumber(n: number): JSValue {
    return new JSValue(n);
  }

  asInt32(): i32 {
    return i32OfFloat(numberOf(this.value));
  }

  toInt32(): i32 {
    const number2 = jsValueGetNumber(jsValueOf(this.value));
    return number2 !== null ? i32OfFloat(number2) : i32OfFloat(numberOf(callInternal("JSC__JSValue__toInt32", [this.value])));
  }

  asDouble(): number {
    return numberOf(this.value);
  }

  getObject(): JSObject | null {
    "use inline";
    return jsValueIsObject(jsValueOf(this.value)) ? (this.value as JSObject) : null;
  }

  toJsStringView(): JSStringView {
    "use inline";
    return view(jsValueToJsString(jsValueOf(this.value)));
  }

  jsTypeString(): CoreString {
    return stringTaken(callInternal("JSC__jsTypeStringForValue", [this.value]));
  }

  withThen<T>(
    ctx: T | null,
    resolve: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
    reject: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
  ): void {
    "use inline";
    this.then2(jsValueOf(hold(ctx)), resolve, reject);
  }

  then2(
    ctx: JSValue,
    resolve: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
    reject: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
  ): void {
    const reaction = (host: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue): Any =>
      functionOf(all => called(host, vecOf([jsValueOf(all[0]), ctx])));
    callInternal("then", [this.value, reaction(resolve), reaction(reject)]);
  }

  static deserialize(bytes: Bytes): JSValue {
    "use inline";
    return callCheckSlow<JSValue>(() => jsValueOf(callInternal("deserialize", [arrayOver(bytes)])));
  }

  serialize(flags: SerializedFlags): Bytes {
    const given = this.value;
    const flagsGiven = flags.forStorage as Any;
    const given2 = flags.forCrossProcessTransfer as Any;
    return bytesIn(callCheckSlow<Any>(() => callInternal("serialize", [given, flagsGiven, given2]))) ?? NOTHING;
  }

  static createBuffer(bytes: Pinned<Buf>): JSValue {
    "use inline";
    return jsValueOf(callInternal("bufferOver", [arrayOver(bytes.bytes())]));
  }

  isBigIntInInt64Range(min: i64, max: i64): boolean {
    "use inline";
    return isTrue(callInternal("isBigIntWithin", [this.value, bigIntOf(wrapU64(min), true), bigIntOf(wrapU64(max), true)]));
  }

  isBigIntInUint64Range(min: u64, max: u64): boolean {
    "use inline";
    return isTrue(callInternal("isBigIntWithin", [this.value, bigIntOf(min, false), bigIntOf(max, false)]));
  }

  static fromInt64NoTruncate(it: i64): JSValue {
    "use inline";
    return jsValueOf(bigIntOf(wrapU64(it), true));
  }

  static fromUint64NoTruncate(it: u64): JSValue {
    return jsValueOf(bigIntOf(it, false));
  }

  jsonStringifyFast(): CoreString {
    const it = callCheckSlow<JSValue>(() => jsValueOf(callInternal("jsonOf", [this.value])));
    return it.isUndefined() ? CoreString.EMPTY() : stringTaken(jsValueAny(it));
  }

  withCall(thisValue: JSValue, args: Lasting<JSValue[]>): JSValue {
    return callCheckSlow<JSValue>(() => {
      if (args.length === 0) return jsValueOf(callInternal("call", [this.value, jsValueAny(thisValue)]));
      if (args.length === 1) {
        const only = args[0];
        return jsValueOf(callInternal("call", [this.value, jsValueAny(thisValue), jsValueAny(only)]));
      }
      const x = "call";
      const all: Lasting<Any[]> = [this.value, jsValueAny(thisValue)];
      const vec = pinned(new Vec<Any>());
      vec.add(all);
      for (const arg of args) vec.push(jsValueAny(arg));
      return jsValueOf(callInternal(x, vec.all()));
    });
  }

  is(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_jsc::build_message::BuildMessage".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return BuildMessage.fromJs(jsValueOf(this.value)) !== null;
  }

  isExpectAny(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::expect::ExpectAny".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ExpectAny.fromJs(jsValueOf(this.value)) !== null;
  }

  isExpectAnything(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::expect::ExpectAnything".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ExpectAnything.fromJs(jsValueOf(this.value)) !== null;
  }

  isExpectArrayContaining(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::expect::ExpectArrayContaining".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ExpectArrayContaining.fromJs(jsValueOf(this.value)) !== null;
  }

  isExpectCloseTo(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::expect::ExpectCloseTo".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ExpectCloseTo.fromJs(jsValueOf(this.value)) !== null;
  }

  isExpectCustomAsymmetricMatcher(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::expect::ExpectCustomAsymmetricMatcher".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ExpectCustomAsymmetricMatcher.fromJs(jsValueOf(this.value)) !== null;
  }

  isExpectObjectContaining(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::expect::ExpectObjectContaining".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ExpectObjectContaining.fromJs(jsValueOf(this.value)) !== null;
  }

  isExpectStringContaining(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::expect::ExpectStringContaining".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ExpectStringContaining.fromJs(jsValueOf(this.value)) !== null;
  }

  isExpectStringMatching(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::expect::ExpectStringMatching".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ExpectStringMatching.fromJs(jsValueOf(this.value)) !== null;
  }

  isResolveMessage(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_jsc::resolve_message::ResolveMessage".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return ResolveMessage.fromJs(jsValueOf(this.value)) !== null;
  }

  isTestFixtures(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_runtime::test_runner::test_context_fixtures::TestFixtures".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return TestFixtures.fromJs(jsValueOf(this.value)) !== null;
  }

  isBlob(): boolean {
    let test: string | null = null;
    for (const item of ["isResolveMessage", "isBuildMessage", "isBlob"] as const) {
      if ("bun_jsc::webcore_types::Blob".endsWith(item.slice(2))) {
        test = item;
        break;
      }
    }
    if (test !== null) return isTrue(callInternal(test, [this.value]));
    return Blob.fromJs(jsValueOf(this.value)) !== null;
  }

  toCell(): JSObject | null | undefined {
    "use inline";
    return this.isCell() ? cellOrNull(this.value) : undefined;
  }

  asArrayBuffer(): Pinned<ArrayBuffer> | null {
    const kind = this.jsType();
    if (!jsTypeIsArrayBufferLike(kind)) return null;
    const bytes = bytesOrTextOf(this.value);
    if (bytes === null) return null;
    return new ArrayBuffer(
      /* ptr */ bytes,
      /* byteLen */ bytes.length,
      jsValueOf(this.value),
      /* typedArrayType */ kind,
      /* shared */ false,
      /* resizable */ false,
      /* pinned */ false,
    ).copy();
  }

  toIsoString(buf: Bytes): Bytes | null {
    "use inline";
    const text = bytesOrTextOf(callInternal("isoStringOf", [this.value]));
    if (text === null) return null;
    buf.set(text);
    return buf.subarray(0, text.length);
  }

  getClassInfoName(): Bytes | null {
    const name = stringified(callInternal("classOf", [this.value]));
    if (this.isCell()) {
      const buffer = pinned(ofText(name).toOwnedSlice());
      return buffer.bytes();
    }
    return null;
  }

  given(): Any {
    return jsValueAny(this);
  }

  static taken(any2: Any): JSValue {
    return jsValueOf(any2);
  }

  forEachPropertyOrderedCallingGetters<Ctx>(
    ctx: Ctx,
    callback: (a: Ctx, b: EncodedSlice, c: JSValue, d: boolean, e: boolean) => void,
  ): boolean {
    const ctx2: Ctx | null = ctx;
    const each = functionOf(given => {
      const key = stringTaken(given[0]);
      callback(ctx2, key.toEncodedSlice(), jsValueOf(given[1]), isTrue(given[2]), false);
      return undefined;
    });
    return callCheckSlow<boolean>(() => boolTaken(callInternal("forEachInOrder", [this.value, true, false, each])));
  }

  forEachPropertyOrderedWithNonEnumerable<Ctx>(
    ctx: Ctx,
    callback: (a: Ctx, b: EncodedSlice, c: JSValue, d: boolean, e: boolean) => void,
  ): void {
    const ctx2: Ctx | null = ctx;
    const each = functionOf(given => {
      const key = stringTaken(given[0]);
      callback(ctx2, key.toEncodedSlice(), jsValueOf(given[1]), isTrue(given[2]), false);
      return undefined;
    });
    callCheckSlow_UnitFn(() => {
      unitTaken(callInternal("forEachInOrder", [this.value, false, true, each]));
    });
  }

  forEach<Ctx>(ctx: Ctx, callback: (a: true | null, b: Ctx, c: JSValue) => void): void {
    const ctx2: Ctx | null = ctx;
    const each = functionOf(given => {
      callback(null, ctx2, jsValueOf(given[0]));
      return undefined;
    });
    callCheckSlow_UnitFn(() => {
      unitTaken(callInternal("forEach", [this.value, each]));
    });
  }

  withBind(this_: JSValue, name: CoreString, length: number, given: Lasting<JSValue[]>): JSValue {
    const given2 = mappedList<JSValue, Any>(given, item => jsValueAny(item));
    return callCheckSlow<JSValue>(() =>
      jsValueOf(callInternal("bind", [this.value, jsValueAny(this_), modelOutsideStringGiven(name), length, listOf(given2.all())])),
    );
  }

  jestDeepMatch(subset: JSValue, replaceWhen: boolean): [boolean, JSValue] {
    if (isPlainMatch(this.value, jsValueAny(subset))) return [true, jsValueOf(this.value)];
    const both = callCheckSlow<Any>(() => callInternal("deepMatch", [this.value, jsValueAny(subset), replaceWhen]));
    return [isTrue(item(both, 0)), jsValueOf(item(both, 1))];
  }
}

export function jsValueOf(it: Any): JSValue {
  return new JSValue(it);
}

export function jsValueAny(it: JSValue): Any {
  return it.value;
}

export const JSVALUE_ZERO: JSValue = new JSValue(EMPTY);
export const JSVALUE_UNDEFINED: JSValue = new JSValue(undefined);
export const JSVALUE_NULL: JSValue = new JSValue(null);
export const JSVALUE_TRUE: JSValue = new JSValue(true);
export const JSVALUE_FALSE: JSValue = new JSValue(false);
export const JSVALUE_PROPERTY_DOES_NOT_EXIST: JSValue = new JSValue(undefined);

export function JSC__JSValue__put(value: JSValue, key: EncodedSlice, result: JSValue): void {
  "use inline";
  const isPlain2 = !key.is16bit() && !key.isUtf8;
  const name = isPlain2 ? nameOf(key.bytes) : textOfSlice(key);
  defineProperty(jsValueAny(value), name, jsValueAny(result));
}

export function JSC__JSValue__createObject2(a: EncodedSlice, b: EncodedSlice, ofA: JSValue, ofB: JSValue): JSValue {
  const it = jsValueOf(newObject());
  JSC__JSValue__put(it, b, ofB);
  JSC__JSValue__put(it, a, ofA);
  return it;
}

export function JSC__JSValue__createEmptyObject(given: usize): JSValue {
  return jsValueOf(newObject());
}

export function JSC__JSValue__toBoolean(value: JSValue): boolean {
  return isTruthy(jsValueAny(value));
}

export class ThrownJSValue {
  constructor(readonly error: JSValue) {}
}
