"use dough";
// From V8{Value,String,Number,Integer,Object,Array,Map,Function,ArrayBuffer,TypedArray,External,Exception}.cpp
import { bitsOf, flat, floatOf, isArm64, latin1, Narrow, placeOf, u64, unitsOf, utf8Length, wrapU64 } from "dough";
import { callForeignWith, foreignView } from "dough/foreign";
import { viewOf } from "../../builtins/typed-array.ts";
import * as E from "../../index.ts";
import { BufferObject, BufferView, Elem, JSArray, JSBigInt, JSMap, JSObject, P, realm, TypedArray } from "../../index.ts";
import type { JS } from "../../index.ts";
import { bytesOf, newError } from "../system.ts";
import { decode, encodeInto, Encoding } from "../text.ts";
import { shareStore } from "./buffers.ts";
import { local } from "./env.ts";
import { at, C, libc, low, peek, peek32, poke, poke32, poke8, size, Word } from "./memory.ts";
import { currentLimit, cutBack, localOf, valueIn } from "./v8-handles.ts";
import { fallible, integer, just, listAt, misuse, objectIn, plain, textIn, thrower, truth } from "./v8-rows.ts";
import { flagsOf, V8Function } from "./v8-templates.ts";
import { External, toInt64 } from "./values.ts";

function test(names: string, holds: Own<(v: JS) => boolean>): void {
  plain(names, self => truth(holds(valueIn(self))));
}

const isWhole = (v: JS, from: number, to: number): boolean => typeof v === "number" && Number.isInteger(v) && v >= from && v <= to && !Object.is(v, -0);
const numberIn = (slot: u64): number => E.toNumber(valueIn(slot));

function defineTests(): void {
  test("_ZNK2v85Value11IsUndefinedEv _ZNK2v85Value16QuickIsUndefinedEv", v => v === undefined);
  test("_ZNK2v85Value6IsNullEv _ZNK2v85Value11QuickIsNullEv", v => v === null);
  test("_ZNK2v85Value17IsNullOrUndefinedEv _ZNK2v85Value22QuickIsNullOrUndefinedEv", v => v == null);
  test("_ZNK2v85Value6IsTrueEv _ZNK2v85Value10FullIsTrueEv _ZNK2v87Boolean5ValueEv", v => v === true);
  test("_ZNK2v85Value7IsFalseEv _ZNK2v85Value11FullIsFalseEv", v => v === false);
  test("_ZNK2v85Value9IsBooleanEv", v => typeof v === "boolean");
  test("_ZNK2v85Value8IsStringEv _ZNK2v85Value13QuickIsStringEv", v => typeof v === "string");
  test("_ZNK2v85Value8IsNumberEv", v => typeof v === "number");
  test("_ZNK2v85Value7IsInt32Ev", v => isWhole(v, -2147483648, 2147483647));
  test("_ZNK2v85Value8IsUint32Ev", v => isWhole(v, 0, 4294967295));
  test("_ZNK2v85Value8IsBigIntEv", v => v instanceof JSBigInt);
  test("_ZNK2v85Value8IsObjectEv", v => v instanceof JSObject);
  test("_ZNK2v85Value10IsFunctionEv", v => E.isCallable(v));
  test("_ZNK2v85Value5IsMapEv", v => v instanceof JSMap);
  test("_ZNK2v85Value7IsArrayEv", v => v instanceof JSArray);
  test("_ZNK2v85Value12IsUint8ArrayEv", v => v instanceof TypedArray && v.kind === Elem.U8);
  plain("_ZNK2v85Value12StrictEqualsENS_5LocalIS0_EE", (self, that) => truth(E.strictEquals(valueIn(self), valueIn(that))));
}

function defineNumbers(): void {
  fallible("_ZNK2v85Value8ToStringENS_5LocalINS_7ContextEEE", self => localOf(E.toStr(valueIn(self))));
  fallible("_ZNK2v85Value9ToIntegerENS_5LocalINS_7ContextEEE", self => localOf(E.toInteger(valueIn(self))));
  fallible("_ZNK2v85Value7ToInt32ENS_5LocalINS_7ContextEEE", self => localOf(E.toInt32(valueIn(self))));
  plain("_ZNK2v85Value11Uint32ValueENS_5LocalINS_7ContextEEE", self => {
    const v = valueIn(self);
    return typeof v === "number" && v >>> 0 === v ? 1n | (u64(v >>> 0) << 32n) : 0n;
  });
  plain("_ZN2v86Number3NewEPNS_7IsolateEd", (it, b, c, d, registers) => localOf(floatOf(peek(registers, Word.Float))));
  plain("_ZN2v86Number12NewFromInt32EPNS_7IsolateEi _ZN2v87Integer3NewEPNS_7IsolateEi", (it, value) => localOf(low(value) | 0));
  plain("_ZN2v86Number13NewFromUint32EPNS_7IsolateEj _ZN2v87Integer15NewFromUnsignedEPNS_7IsolateEj", (it, value) => localOf(low(value)));
  plain("_ZN2v86BigInt3NewEPNS_7IsolateEl", (it, value) => localOf(E.bigFromI64(value)));
  plain("_ZN2v87Boolean3NewEPNS_7IsolateEb", (it, value) => localOf((value & 255n) !== 0n));
  plain("_ZNK2v86Number5ValueEv", (self, b, c, d, registers) => (poke(registers, Word.Float, bitsOf(numberIn(self))), 0n));
  plain("_ZNK2v85Int325ValueEv", self => integer(E.toInt32(valueIn(self))));
  plain("_ZNK2v87Integer5ValueEv", self => toInt64(numberIn(self)));
}

function bytesAt(data: u64, length: u64): View<Uint8Array> {
  return foreignView(data, (low(length) | 0) < 0 ? size(libc(local.common, C.Length, data)) : low(length));
}

const encoder = new TextEncoder();
const TERMINATES = 1;

function writeUtf8(self: u64, it: u64, buffer: u64, length: u64, registers: u64): u64 {
  const [text, count] = [textIn(self), peek(registers, Word.Fifth)];
  const room = (low(length) | 0) >= 0 ? low(length) : 2147483647;
  let { read, written } = encoder.encodeInto(text, foreignView(buffer, Math.min(room, text.length * 3)));
  if (written < room && read === text.length) poke8(buffer, written++ >>> 0, 0);
  if (read < text.length && (text.charCodeAt(read) & 0xf800) === 0xd800 && written + 3 <= room) {
    const half = text.charCodeAt(read++);
    for (const byte of [0xe0 | (half >> 12), 0x80 | ((half >> 6) & 63), 0x80 | (half & 63)]) poke8(buffer, written++ >>> 0, byte & 255);
  }
  if (count !== 0n) poke32(count, 0, read >>> 0);
  return u64(written);
}

function writeUtf8V2(self: u64, it: u64, buffer: u64, capacity: u64, registers: u64): u64 {
  const [text, ends, count] = [textIn(self), peek32(registers, Word.Fifth) & TERMINATES, peek(registers, Word.Sixth)];
  if (capacity < u64(ends)) misuse("v8::String::WriteUtf8V2 has no room");
  const { read, written } = encoder.encodeInto(text, foreignView(buffer, Math.min(size(capacity) - ends, text.length * 3)));
  if (count !== 0n) poke(count, 0, u64(read));
  if (ends !== 0) poke8(buffer, written >>> 0, 0);
  return u64(written + ends);
}

function defineWriter(name: string, how: Encoding, width: Int<1, 2>): void {
  plain(name, (self, it, offset, length, registers) => {
    const [text, buffer, ends] = [textIn(self), peek(registers, Word.Fifth), peek32(registers, Word.Sixth) & TERMINATES];
    if (low(offset) + low(length) > text.length) misuse("v8::String::Write is out of bounds");
    encodeInto(text.slice(low(offset), low(offset) + low(length)), how, foreignView(buffer, low(length) * width));
    if (ends !== 0) foreignView(wrapU64(buffer + u64(low(length) * width)), width).fill(0);
    return 0n;
  });
}

function isLatin1(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 255) return false;
  return true;
}

function defineStrings(): void {
  plain("_ZN2v86String11NewFromUtf8EPNS_7IsolateEPKcNS_13NewStringTypeEi _ZN2v86String18NewFromUtf8LiteralEPNS_7IsolateEPKcNS_13NewStringTypeEi", (it, data, type, length) => {
    const bytes = bytesAt(data, length);
    return bytes.length > E.MAX_STRING_LENGTH ? 0n : localOf(decode(bytes, Encoding.Utf8));
  });
  plain("_ZN2v86String14NewFromOneByteEPNS_7IsolateEPKhNS_13NewStringTypeEi", (it, data, type, length) => {
    const bytes = bytesAt(data, length);
    return bytes.length > E.MAX_STRING_LENGTH ? 0n : localOf(latin1(bytes));
  });
  plain("_ZNK2v86String6LengthEv", self => u64(textIn(self).length));
  plain("_ZNK2v86String10Utf8LengthEPNS_7IsolateE", self => u64(Math.min(utf8Length(flat(textIn(self))), 2147483647)));
  plain("_ZNK2v86String12Utf8LengthV2EPNS_7IsolateE", self => u64(utf8Length(flat(textIn(self)))));
  plain("_ZNK2v86String9IsOneByteEv", self => truth(unitsOf(textIn(self)) instanceof Narrow));
  plain("_ZNK2v86String19ContainsOnlyOneByteEv", self => truth(isLatin1(textIn(self))));
  plain("_ZNK2v86String10IsExternalEv _ZNK2v86String17IsExternalOneByteEv _ZNK2v86String17IsExternalTwoByteEv", () => 0n);
  plain("_ZNK2v86String9WriteUtf8EPNS_7IsolateEPciPii", writeUtf8);
  plain("_ZNK2v86String11WriteUtf8V2EPNS_7IsolateEPcmiPm", writeUtf8V2);
  defineWriter("_ZNK2v86String14WriteOneByteV2EPNS_7IsolateEjjPhi", Encoding.Latin1, 1);
  defineWriter("_ZNK2v86String7WriteV2EPNS_7IsolateEjjPti", Encoding.Utf16, 2);
}

function put(o: JSObject, key: E.Key, value: u64): u64 {
  o.set(key, valueIn(value), o);
  return just(true);
}

function mapIn(slot: u64): JSMap {
  const v = valueIn(slot);
  return v instanceof JSMap ? v : misuse("v8::Map is not a Map");
}

function defineObjects(): void {
  plain("_ZN2v86Object3NewEPNS_7IsolateE", () => localOf(new E.PlainObject(realm.objectShape, 4)));
  fallible(
    "_ZN2v86Object3GetENS_5LocalINS_7ContextEEENS1_INS_5ValueEEE",
    (self, context, key) => localOf(objectIn(self).getProp(E.toKey(valueIn(key)))),
  );
  fallible("_ZN2v86Object3GetENS_5LocalINS_7ContextEEEj", (self, context, index) => localOf(objectIn(self).getProp(E.toKey(low(index)))));
  fallible(
    "_ZN2v86Object3SetENS_5LocalINS_7ContextEEENS1_INS_5ValueEEES5_",
    (self, context, key, value) => put(objectIn(self), E.toKey(valueIn(key)), value),
  );
  fallible(
    "_ZN2v86Object3SetENS_5LocalINS_7ContextEEEjNS1_INS_5ValueEEE",
    (self, context, index, value) => put(objectIn(self), E.toKey(low(index)), value),
  );
  fallible("_ZN2v86Object17DefineOwnPropertyENS_5LocalINS_7ContextEEENS1_INS_4NameEEENS1_INS_5ValueEEENS_17PropertyAttributeE", (self, context, key, value, registers) =>
    just(objectIn(self).define(E.toKey(valueIn(key)), E.dataDesc(valueIn(value), flagsOf(peek32(registers, Word.Fifth))))),
  );
  plain("_ZN2v86Object15GetIdentityHashEv", self => u64((placeOf(objectIn(self)) & 0x7fffffff) | 1));
  fallible(
    "_ZN2v83Map3SetENS_5LocalINS_7ContextEEENS1_INS_5ValueEEES5_",
    (self, context, key, value) => (mapIn(self).store(valueIn(key), valueIn(value)), localOf(valueIn(self))),
  );
  fallible("_ZN2v83Map6DeleteENS_5LocalINS_7ContextEEENS1_INS_5ValueEEE", (self, context, key) => just(mapIn(self).drop(valueIn(key))));
  plain("_ZN2v88External3NewEPNS_7IsolateEPv _ZN2v88External3NewEPNS_7IsolateEPvt", (it, value) => localOf(new External(value)));
  plain("_ZNK2v88External5ValueEt _ZNK2v88External5ValueEv", self => {
    const v = valueIn(self);
    return v instanceof External ? v.data : 0n;
  });
  plain("_ZN2v89Exception5ErrorENS_5LocalINS_6StringEEENS1_INS_5ValueEEE", message => localOf(newError(textIn(message))));
  plain("_ZN2v89Exception9TypeErrorENS_5LocalINS_6StringEEENS1_INS_5ValueEEE", message => localOf(newError(textIn(message), realm.typeErrorProto)));
}

function arrayIn(slot: u64): JSArray {
  const v = valueIn(slot);
  return v instanceof JSArray ? v : misuse("v8::Array is not an array");
}

const INVOKER = 24;

/** `next` is a `std::function`. */
function arrayFrom(context: u64, length: u64, next: u64): u64 {
  const [all, limit]: [JS[], u64] = [[], currentLimit()];
  for (let i = 0n; i < length; i++) {
    const slot = callForeignWith(peek(next, INVOKER), next, 0n, 0n, 0n);
    if (slot !== 0n) all.push(valueIn(slot));
    cutBack(limit);
    if (slot === 0n) return 0n;
  }
  return thrower().barred === 0 ? localOf(E.arrayOf(all)) : 0n;
}

const enum Verdict {
  Exception,
  Break,
}

function iterate(self: u64, context: u64, visit: u64, data: u64): u64 {
  const [array, limit] = [arrayIn(self), currentLimit()];
  try {
    for (let i = 0; i < array.length; i++) {
      const verdict = low(callForeignWith(visit, u64(i), localOf(array.getProp(E.toKey(i))), data, 0n));
      if (verdict === Verdict.Exception || thrower().hasPending) return 0n;
      if (verdict === Verdict.Break) break;
    }
    return 1n;
  } finally {
    cutBack(limit);
  }
}

function defineArrays(): void {
  plain("_ZN2v85Array3NewENS_5LocalINS_7ContextEEEmSt8functionIFNS_10MaybeLocalINS_5ValueEEEvEE", arrayFrom);
  plain("_ZN2v85Array3NewEPNS_7IsolateEPNS_5LocalINS_5ValueEEEm", (it, elements, length) => localOf(E.arrayOf(listAt(elements, low(length)))));
  plain("_ZN2v85Array3NewEPNS_7IsolateEi", (it, length) => localOf(E.newArrayOfLength(Math.max(low(length) | 0, 0), realm.arrayShape)));
  plain("_ZN2v85Array7IterateENS_5LocalINS_7ContextEEEPFNS0_14CallbackResultEjNS1_INS_5ValueEEEPvES7_", iterate);
  plain("_ZN2v85Array9CheckCastEPNS_5ValueE", value => (arrayIn(value), 0n));
  plain("_ZNK2v85Array6LengthEv", self => u64(arrayIn(self).length));
}

function bufferIn(slot: u64): BufferObject {
  const v = valueIn(slot);
  return v instanceof BufferObject ? v : misuse("v8::ArrayBuffer is not an ArrayBuffer");
}

function viewIn(slot: u64): BufferView {
  const v = valueIn(slot);
  return v instanceof BufferView ? v : misuse("v8::ArrayBufferView is not an ArrayBufferView");
}

function defineBuffers(): void {
  const maker = (name: string, kind: Elem): void =>
    plain(name, (buffer, offset, length) => localOf(viewOf(kind, realm.typedShapes[kind], bufferIn(buffer), Number(offset), Number(length))));
  maker("_ZN2v810Uint8Array3NewENS_5LocalINS_11ArrayBufferEEEmm", Elem.U8);
  maker("_ZN2v811Uint32Array3NewENS_5LocalINS_11ArrayBufferEEEmm", Elem.U32);
  plain(
    "_ZN2v811ArrayBuffer3NewEPNS_7IsolateEmNS_30BackingStoreInitializationModeE",
    (it, length) => localOf(new BufferObject(realm.bufferShape, E.newBlock(E.byteCount(Number(length))))),
  );
  plain("_ZN2v811ArrayBuffer15GetBackingStoreEv", (a, b, c, d, registers) =>
    isArm64() ? shareStore(peek(wrapU64(registers - 16n)), bufferIn(a).block) : shareStore(a, bufferIn(b).block),
  );
  plain("_ZN2v815ArrayBufferView10ByteLengthEv", self => u64(bytesOf(viewIn(self), "").length));
  plain("_ZN2v815ArrayBufferView10ByteOffsetEv", self => u64(viewIn(self).byteOffset));
  plain("_ZN2v815ArrayBufferView6BufferEv", self => localOf(viewIn(self).buffer));
}

function sourceOf(slot: u64): E.Location | null {
  const f = valueIn(slot);
  if (!(f instanceof E.Closure) || f.code.source.isNative || f.code.source.isInternal) return null;
  const { source, start, end, isArrow, isClass, role } = f.code;
  if (isArrow || role === -1) return E.placeOf(source, start);
  const text = source.slice(start, end);
  return E.placeOf(source, start + Math.max(text.indexOf("(", isClass ? Math.max(text.indexOf("constructor"), 0) : 0), 0));
}

/** `v8::ScriptOrigin` */
const enum Origin {
  Name = 0,
  Line = 8,
  Column = 12,
  Options = 16,
  Script = 20,
  SourceMap = 24,
  HostOptions = 32,
  Size = 40,
}

function originOf(result: u64, self: u64): u64 {
  const place = sourceOf(self);
  foreignView(result, Origin.Size).fill(0);
  poke32(result, Origin.Script, 0xffffffff);
  if (place === null) return result;
  poke(result, Origin.Name, localOf(place.path));
  poke(result, Origin.SourceMap, localOf(undefined));
  return result;
}

function constructed(self: u64, values: JS[]): u64 {
  const f = valueIn(self);
  return E.isConstructor(f) ? localOf(E.construct(f, values)) : E.throwType("v8::Function::NewInstance");
}

export function called(f: u64, self: u64, count: u64, values: u64, what: string): u64 {
  const callee = valueIn(f);
  return E.isCallable(callee) ? localOf(E.callWith(callee, valueIn(self), listAt(values, Math.max(low(count) | 0, 0)))) : E.throwType(what);
}

function defineFunctions(): void {
  fallible("_ZN2v88Function4CallENS_5LocalINS_7ContextEEENS1_INS_5ValueEEEiPS5_", (self, context, receiver, count, registers) =>
    called(self, receiver, count, peek(registers, Word.Fifth), "v8::Function::Call"),
  );
  fallible("_ZNK2v88Function11NewInstanceENS_5LocalINS_7ContextEEE", self => constructed(self, []));
  fallible(
    "_ZNK2v88Function11NewInstanceENS_5LocalINS_7ContextEEEiPNS1_INS_5ValueEEE",
    (self, context, count, values) => constructed(self, listAt(values, Math.max(low(count) | 0, 0))),
  );
  plain("_ZN2v88Function7SetNameENS_5LocalINS_6StringEEE", (self, name) => {
    const f = objectIn(self);
    if (f instanceof V8Function) f.name = textIn(name);
    f.define("name", E.dataDesc(textIn(name), P.Configurable));
    return 0n;
  });
  plain("_ZNK2v88Function7GetNameEv", self => {
    const f = objectIn(self);
    const name = f instanceof V8Function ? f.name : f.getOwn("name").value;
    return localOf(typeof name === "string" ? name : "");
  });
  plain("_ZNK2v88Function15GetScriptOriginEv", originOf);
  plain("_ZNK2v88Function19GetScriptLineNumberEv", self => integer(((sourceOf(self)?.line ?? 0) - 1) | 0));
  plain("_ZNK2v88Function21GetScriptColumnNumberEv", self => integer(((sourceOf(self)?.column ?? 0) - 1) | 0));
  const word = (name: string, offset: u32): void => plain(name, self => peek(self, offset));
  const half = (name: string, offset: u32): void => plain(name, self => u64(peek32(at(self, offset))));
  word("_ZNK2v812ScriptOrigin12ResourceNameEv", Origin.Name);
  word("_ZNK2v812ScriptOrigin12SourceMapUrlEv", Origin.SourceMap);
  word("_ZNK2v812ScriptOrigin21GetHostDefinedOptionsEv", Origin.HostOptions);
  half("_ZNK2v812ScriptOrigin10LineOffsetEv", Origin.Line);
  half("_ZNK2v812ScriptOrigin12ColumnOffsetEv", Origin.Column);
  half("_ZNK2v812ScriptOrigin7OptionsEv", Origin.Options);
  half("_ZNK2v812ScriptOrigin8ScriptIdEv", Origin.Script);
}

export function defineV8Values(): void {
  defineTests();
  defineNumbers();
  defineStrings();
  defineObjects();
  defineArrays();
  defineBuffers();
  defineFunctions();
}
