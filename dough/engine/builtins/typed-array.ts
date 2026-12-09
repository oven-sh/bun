"use dough";
import { atom, EMPTY } from "dough";
import * as E from "../index.ts";
import { BufferObject, Elem, JSArray, JSObject, method, realm, Shape, throwRange, throwType, toIndex, TypedArray } from "../index.ts";
import type { JS } from "../index.ts";
import { installTypedArrayPrototype } from "./typed-array-proto.ts";
import { convertElements, putNumbers } from "./typed-array-raw.ts";

export const ELEMENT_NAMES = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64".split(" ");
export const TYPED_NAMES = ELEMENT_NAMES.map(it => atom(it + "Array"));

export const NOT_TYPED = "Argument needs to be a typed array.";
export const NO_VIEW = "species constructor did not return a TypedArray View";

/** `ValidateTypedArray` */
export function valid(v: JS): TypedArray {
  if (!(v instanceof TypedArray)) notAView(v);
  v.validLength();
  return v;
}

export function notAView(v: JS): never {
  "use cold";
  throwType("Receiver should be a typed array view" + (v instanceof JSObject ? "" : " but was not an object"));
}

export function validOr(complaint: string, v: JS): TypedArray {
  return valid(v instanceof TypedArray ? v : throwType(complaint));
}

export function writable(v: JS): TypedArray {
  if (v instanceof TypedArray && v.block.isImmutable) throwType("The buffer is immutable");
  return valid(v);
}

function isInteger(kind: Elem): boolean {
  return kind <= Elem.U32 || kind >= Elem.I64;
}

/** Converting an element leaves its bytes as they are. */
function hasSameBits(from: TypedArray, to: TypedArray): boolean {
  if (from.kind === to.kind) return true;
  return from.size === to.size && isInteger(from.kind) && isInteger(to.kind) && !(from.kind === Elem.I8 && to.kind === Elem.Clamped);
}

export function sameContent(a: TypedArray, b: TypedArray, which: string): void {
  if (a.holdsBigInts !== b.holdsBigInts) throwType("Content types of source and " + which + " are different");
}

/** All of `from` fits in `to` from `at` on, and both hold the same type of content. */
export function copyElements(to: TypedArray, at: int, from: TypedArray): void {
  if (hasSameBits(from, to)) return to.bytes().set(from.bytes(), at * to.size);
  if (from.block !== to.block) return convertElements(to, at, from.kind, from.bytes());
  E.byteCount(from.byteLength);
  convertElements(to, at, from.kind, from.bytes().slice());
}

export function viewOf(kind: Elem, shape: Shape, buffer: BufferObject, byteOffset: JS, length: JS): TypedArray {
  const size = E.sizeOfElem(kind);
  const block = buffer.block;
  const offset = toIndex(byteOffset, "byteOffset");
  if (offset % size !== 0) throwRange("byteOffset modulo TypedArray.BYTES_PER_ELEMENT must be 0");
  const wanted: number = length === undefined ? -1 : toIndex(length);
  if (block.isDetached) throwType("Buffer is already detached");
  const room = buffer.byteLength() - offset;
  const tracks = buffer.maxByteLength() >= 0;
  if (wanted < 0 && !tracks && room % size !== 0) throwRange("ArrayBuffer length minus the byteOffset is not a multiple of the element size");
  if (room < 0 || wanted * size > room) throwRange("Length out of range of buffer");
  return E.newView(kind, shape, block, buffer, offset, wanted >= 0 ? 0 + ((wanted * size) as int) : tracks ? -1 : room);
}

function listOf(it: E.Iter): JS[] {
  const list: JS[] = [];
  for (let v = it.step(); v !== EMPTY; v = it.step()) if (list.push(v) > E.MAX_LIST_LENGTH) throwRange("Out of memory");
  return list;
}

function construct(kind: Elem, args: E.Args, newTarget: JSObject | undefined): TypedArray {
  "use open";
  const first = args.at(0);
  const isPlain = newTarget === realm.typedConstructors[kind];
  if (isPlain && typeof first === "number" && (first & 1023) === first) return E.newTypedArray(kind, realm.typedShapes[kind], first & 1023);
  E.noteUnusual();
  return constructAny(kind, args, newTarget ?? E.needsNew(TYPED_NAMES[kind]));
}

function constructAny(kind: Elem, args: E.Args, newTarget: JSObject): TypedArray {
  "use noinline";
  const first = args.at(0);
  if (!(first instanceof JSObject)) {
    const length = toIndex(first);
    return E.newTypedArray(kind, shapeOf(kind, newTarget), length);
  }
  const shape = shapeOf(kind, newTarget);
  if (first instanceof BufferObject) return viewOf(kind, shape, first, args.at(1), args.at(2));
  if (first instanceof TypedArray) {
    if (first.kind === kind) return copyOfPart(first, shape, 0, first.validLength());
    const copy = E.newTypedArray(kind, shape, first.validLength());
    sameContent(first, copy, "new typed array");
    copyElements(copy, 0, first);
    return copy;
  }
  if (first instanceof JSArray && givesItsElements(first)) return ofArray(kind, shape, first);
  const iterator = E.methodOr("{} is not iterable", first, E.symIterator);
  if (iterator !== undefined) return ofList(kind, shape, listOf(E.iterFrom(first, iterator)));
  const n = E.lengthOf(first);
  const made = E.newTypedArray(kind, shape, n);
  for (let i = 0; i < n; i++) made.put(i, E.getIndex(first, i), true);
  return made;
}

function givesItsElements(a: JSArray): boolean {
  return E.isAllDoubles(a) ? E.isOfArrays(a.shape) && realm.arrayIterationIsPristine() : E.iteratesPlainly(a);
}

function ofList(kind: Elem, shape: Shape, values: JS[]): TypedArray {
  const made = E.newTypedArray(kind, shape, values.length);
  for (let i = 0; i < values.length; i++) made.put(i, values[i], true);
  return made;
}

function ofArray(kind: Elem, shape: Shape, from: JSArray): TypedArray {
  const made = E.newTypedArray(kind, shape, from.length);
  const done = putNumbers(made, 0, from);
  if (done === from.length) return made;
  const values = E.iterableToList(from);
  for (let i = done; i < values.length; i++) made.put(i, values[i], true);
  return made;
}

function shapeOf(kind: Elem, newTarget: JSObject): Shape {
  return newTarget === realm.typedConstructors[kind] ? realm.typedShapes[kind] : E.shapeFor(newTarget, r => r.typedShapes[kind]);
}

/** `TypedArrayCreateFromCtor` with a length. */
function createBy(c: JSObject, length: int, asker: string): TypedArray {
  const kind = length < 4096 ? realm.typedConstructors.indexOf(c) : -1;
  if (kind >= 0) return E.newTypedArray(kind as Elem, realm.typedShapes[kind], length);
  const made = writable(validOr(asker === "prototype.slice" ? NO_VIEW : asker === "of" ? NOT_TYPED : "Receiver should be a typed array view", E.construct(c, [length])));
  if (made.length < length) throwType("TypedArray." + asker + " constructed typed array of insufficient length");
  return made;
}

export function speciesOf(a: TypedArray): JSObject {
  const c = realm.typedConstructors[a.kind];
  if (a.shape === realm.typedShapes[a.kind] && realm.typedSpecies[a.kind].areIntact()) return c;
  return E.speciesConstructor(a, c, "constructor Property should not be null", "species is not a constructor");
}

/** `TypedArraySpeciesCreate` with a length. */
export function createLike(a: TypedArray, length: int): TypedArray {
  const c = speciesOf(a);
  if (c === realm.typedConstructors[a.kind]) return createSameType(a, length);
  const made = createBy(c, length, "prototype.slice");
  sameContent(a, made, "created typed arrays");
  return made;
}

export function copyOfPart(a: TypedArray, shape: Shape, start: int, end: int): TypedArray {
  const bytes = E.byteCount((end - start) * a.size);
  return E.newView(a.kind, shape, E.blockOf(a.bytes().slice(start * a.size, start * a.size + bytes)), realm, 0, bytes);
}

export function createSameType(a: TypedArray, length: int): TypedArray {
  return E.newTypedArray(a.kind, realm.typedShapes[a.kind], length);
}

function from(self: JS, source: JS, mapper: JS, receiver: JS): JS {
  const c = E.isConstructor(self) ? self : throwType("TypedArray.from requires |this| to be a constructor");
  if (mapper !== undefined) E.callableOr("TypedArray.from requires that the second argument, when provided, be a function", mapper);
  const kind = mapper === undefined ? realm.typedConstructors.indexOf(c) : -1;
  if (kind >= 0 && source instanceof TypedArray && source.iteratesPlainly()) {
    const copy = createBy(c, source.validLength(), "from");
    if (source.length === 0) return copy;
    sameContent(source, copy, "destination typed arrays");
    copyElements(copy, 0, source);
    return copy;
  }
  if (kind >= 0 && source instanceof JSArray && givesItsElements(source)) return ofArray(kind as Elem, realm.typedShapes[kind], source);
  const isPlain = source instanceof JSArray ? E.iteratesPlainly(source) : source instanceof TypedArray && source.iteratesPlainly();
  if (source == null) throwType("TypedArray.from requires an array-like object - not null or undefined");
  const complaint = "TypedArray.from requires that the property of the first argument, items[Symbol.iterator], when exists, be a function";
  const iterator = E.methodOr(complaint, source, E.symIterator);
  const all = (): JS[] => (isPlain ? E.iterableToList(source) : listOf(E.iterFrom(source, iterator)));
  const like = iterator === undefined ? E.toObject(source) : E.arrayOf(all());
  const n = E.lengthOf(like);
  const made = createBy(c, n, "from");
  for (let i = 0; i < n; i++) {
    const v = i <= 2147483647 && E.hasNoIndices(like) ? undefined : E.getIndex(like, i);
    made.put(i, mapper === undefined ? v : E.call2(mapper, receiver, v, i), true);
  }
  return made;
}

export function installTypedArrays(): void {
  const proto = E.newProto(realm.objectProto);
  const base = E.constructor("TypedArray", 0, proto, () => throwType("%TypedArray% should not be called directly"));
  method(base, "from", 1, (self, args) => from(self, args.at(0), args.at(1), args.at(2)));
  method(base, "of", 0, (self, args) => {
    const made = createBy(E.isConstructor(self) ? self : throwType("TypedArray.of requires |this| to be a constructor"), args.length, "of");
    for (let i = 0; i < args.length; i++) made.put(i, args.at(i), true);
    return made;
  });
  E.species(base);
  installTypedArrayPrototype(proto);
  define(Elem.I8, base, proto, (self, args, newTarget) => construct(Elem.I8, args, newTarget));
  define(Elem.U8, base, proto, (self, args, newTarget) => construct(Elem.U8, args, newTarget));
  define(Elem.Clamped, base, proto, (self, args, newTarget) => construct(Elem.Clamped, args, newTarget));
  define(Elem.I16, base, proto, (self, args, newTarget) => construct(Elem.I16, args, newTarget));
  define(Elem.U16, base, proto, (self, args, newTarget) => construct(Elem.U16, args, newTarget));
  define(Elem.I32, base, proto, (self, args, newTarget) => construct(Elem.I32, args, newTarget));
  define(Elem.U32, base, proto, (self, args, newTarget) => construct(Elem.U32, args, newTarget));
  define(Elem.F16, base, proto, (self, args, newTarget) => construct(Elem.F16, args, newTarget));
  define(Elem.F32, base, proto, (self, args, newTarget) => construct(Elem.F32, args, newTarget));
  define(Elem.F64, base, proto, (self, args, newTarget) => construct(Elem.F64, args, newTarget));
  define(Elem.I64, base, proto, (self, args, newTarget) => construct(Elem.I64, args, newTarget));
  define(Elem.U64, base, proto, (self, args, newTarget) => construct(Elem.U64, args, newTarget));
}

function define(kind: Elem, base: JSObject, proto: JSObject, body: Own<E.Native>): void {
  const name = TYPED_NAMES[kind];
  const own = E.newProto(proto);
  const c = E.constructor(name, 3, own, body);
  c.setProto(base);
  E.constant(c, "BYTES_PER_ELEMENT", E.sizeOfElem(kind));
  E.constant(own, "BYTES_PER_ELEMENT", E.sizeOfElem(kind));
  realm.global.append(E.keyOfString(name), c, E.P.Hidden);
  E.markAsProto(c);
  const species = new E.Originals();
  species.add(own, "constructor");
  species.addOwnLack(c, E.symSpecies);
  species.add(base, E.symSpecies);
  realm.typedSpecies.push(species);
  realm.typedConstructors.push(c);
  realm.typedShapes.push(E.rootShape(own).special());
}
