"use dough";
"use on demand";
import { flat, isInt32, Narrow, unitsOf } from "dough";
import { AsyncGenerator, Block, Elem, JSPromise, newArray, newBuffer, newPromise, realm, rootShape, Shape, State, Uint8Elements } from "./index.ts";
import { ArrayIterator, BufferObject, Collection, CollectionIterator, GeneratorObject, Gives, JSArray, JSSet, JSObject, Pattern, PlainObject, RegExpObject, resultObject, TypedArray } from "./index.ts";
import type { JS } from "./index.ts";
import { allIn, asFound, BLANK, BOOLEANS, contentsOf, Doubt, hasKnownNames, INTEGERS, keysOf, NONE, NOTHING, NUMBERS, one, PART, returnedBy, Samples, store, TEXT, TEXTS, traitsOf, UNKNOWN, WHOLE_NUMBERS } from "./foresee-samples.ts";

const results = new Map<string, Samples>();

function say(result: Samples, names: string): void {
  for (const name of names.split(" ")) results.set(name, result);
}

say(INTEGERS, "charCodeAt codePointAt indexOf lastIndexOf findIndex findLastIndex search push unshift floor ceil round trunc clz32 imul parseInt localeCompare sign");
say(NUMBERS, "random sqrt sin cos tan atan atan2 asin acos exp log log2 log10 cbrt hypot now fround parseFloat Number abs min max pow");
say(NUMBERS, "getFloat32 getFloat64 readFloatLE readFloatBE readDoubleLE readDoubleBE");
say(WHOLE_NUMBERS, "getUint32 readUInt32LE readUInt32BE");
say(INTEGERS, "getInt8 getUint8 getInt16 getUint16 getInt32 readInt8 readUInt8 readInt16LE readInt16BE readUInt16LE readUInt16BE readInt32LE readInt32BE byteLength");
say(INTEGERS, "writeInt8 writeUInt8 utf8Write ucs2Write utf16leWrite latin1Write asciiWrite base64Write base64urlWrite hexWrite");
for (const kind of "Int16 UInt16 Int32 UInt32 Float Double".split(" ")) say(INTEGERS, "write" + kind + "LE write" + kind + "BE");
say(TEXTS, "utf8Slice ucs2Slice utf16leSlice latin1Slice asciiSlice base64Slice base64urlSlice hexSlice");
say(BOOLEANS, "equals isBuffer isView");
say(TEXTS, "charAt substring substr toLowerCase toUpperCase trim trimStart trimEnd padStart padEnd repeat replace replaceAll toString toFixed join fromCharCode fromCodePoint String stringify normalize");
say(BOOLEANS, "has includes startsWith endsWith test some every isArray hasOwnProperty hasOwn isPrototypeOf propertyIsEnumerable isNaN isFinite isInteger isSafeInteger delete is Boolean");

/** The name says it all. */
export function resultOfUnknown(name: string): Samples {
  return results.get(name) ?? UNKNOWN;
}

export function resultFor(name: string, self: Samples): Samples {
  return ["write", "copy", "compare"].includes(name) && self.values.some(v => v instanceof TypedArray) ? INTEGERS : resultOfUnknown(name);
}

function someBytes(shape: Shape): Uint8Elements {
  return new Uint8Elements(shape, new Block(new Uint8Array(64), 64, -1), realm, 0, 64, Elem.U8);
}

/** What `Buffer[name]` makes of anything. */
export function someBuffer(name: string, maker: JS): JS {
  const slot = maker instanceof JSObject && (name === "from" || name === "concat" || name.startsWith("alloc")) ? maker.shape.find("prototype") : -1;
  const proto = slot >= 0 && maker instanceof JSObject ? maker.slot(slot) : undefined;
  return proto instanceof JSObject ? someBytes(rootShape(proto).special()) : BLANK;
}

function plausibleAccess(name: string, given: Samples[], self: Uint8Elements, put: (place: int, v: JS) => void): void {
  const at = name.startsWith("read") ? 1 : 2;
  if (self.length < 8) put(0, someBytes(self.shape));
  if (given.length > at && !(given[at].isExact && self.length >= 8)) put(at, 0);
  const isLarge = at === 2 && name.includes("Int") && given.at(1)?.values.some(v => typeof v === "number" && Math.abs(v) >= 2 ** 32) === true;
  if (isLarge) put(1, name.includes("UInt32") ? 2 ** 31 : 1);
}

let names: JSArray | null = null;

export function answerOfSystem(name: string, given: Samples[]): Samples {
  if (name === "readFile" && given.at(2)?.values.some(v => typeof v === "string" || v instanceof PlainObject) === true) return TEXTS;
  if (name === "realpath" || name === "readlink" || name === "mkdtemp") return TEXTS;
  if (name === "exists") return BOOLEANS;
  if (name === "open" || name === "read" || name === "write") return INTEGERS;
  if (name !== "readdir") return "write append mk rm un close ch access rename copy".split(" ").some(start => name.startsWith(start)) ? NOTHING : UNKNOWN;
  const all = (names ??= newArray([]));
  traitsOf(all).contents().add(TEXTS);
  traitsOf(all).isImagined = true;
  return one(all);
}

const examples = new Map<Pattern, Gc<string[]>>();

/** Gives a regular expression something that matches, as wide as what it has. False if there is none. */
export function provideMatch(name: string, self: JS, first: JS, isSparing: boolean, put: (place: int, v: JS) => void): boolean {
  const isAsked = self instanceof RegExpObject && (name === "exec" || name === "test");
  const re = isAsked ? self : typeof self === "string" ? first : undefined;
  if (!(re instanceof RegExpObject)) return false;
  if (!examples.has(re.pattern)) examples.set(re.pattern, [re.pattern.example(false), re.pattern.example(true)]);
  re.slots[0] = 0;
  const example = examples.get(re.pattern)![isSparing ? 1 : 0];
  const subject = isAsked ? first : self;
  put(isAsked ? 1 : 0, typeof subject === "string" && !(unitsOf(subject) instanceof Narrow) ? flat(("\u0100" + example).slice(1)) : example);
  return true;
}

export function plausibleArguments(name: string, given: Samples[], self: JS, put: (place: int, v: JS) => void): void {
  const goesByIndex = name === "charCodeAt" || name === "charAt" || name === "codePointAt" || name === "at";
  if (goesByIndex && given.length > 1 && !(given[0].isExact && given[1].isExact)) put(1, 0);
  if (goesByIndex && self === "") put(0, TEXT);
  if (self instanceof Uint8Elements && (name.startsWith("read") || (name.startsWith("write") && name !== "write"))) plausibleAccess(name, given, self, put);
  const takesPart = name === "subarray" || (name === "slice" && self instanceof TypedArray);
  if (!takesPart || given.slice(1).every(each => each.isConstant)) return;
  for (let i = 1; i < given.length; i++) put(i, i);
}

/** Of all the buffer if it starts at its start. */
export function plausibleView(given: Samples[], buffer: JS, put: (place: int, v: JS) => void): void {
  if (!(buffer instanceof BufferObject)) return;
  const { length } = buffer.block.bytes;
  const isMadeUp = traitsOf(buffer).isImagined || !given.slice(1).every(each => each.isConstant);
  const at = given.at(2)?.at(0), count = given.at(3)?.at(0);
  const needs = given.slice(2).every(each => each.isConstant) && isInt32(at) && isInt32(count) ? Math.min(Math.max(at + 8 * count, 64), 65536) : 64;
  if ((length < 16 || length % 8 !== 0 || (length < needs && needs > 64)) && isMadeUp) put(1, newBuffer(new Block(new Uint8Array(needs), needs, -1)));
  if (given.length > 2 && !given[2].isExact) put(2, 8);
  if (given.length > 3 && !(given[2].isExact && given[3].isExact)) put(3, undefined);
}

/** The text that has been parsed was made from samples, which have holes. */
export function closeGaps(v: JS): void {
  if (v instanceof JSArray && !v.sparse) v.elems = v.elems.filter(each => each !== null);
  if (v instanceof JSArray) for (const each of v.elems.slice()) closeGaps(each as JS);
  else if (v instanceof PlainObject) for (let i = 0; i < v.shape.count; i++) closeGaps(v.slot(i));
}

/** By what is stepped through. */
const steps = new Map<int, JSObject>();

function contentsOfAll(samples: Samples): Samples {
  return samples.values.reduce<Samples>((all, v) => (v instanceof JSObject ? all.or(contentsOf(v)) : all), NONE);
}

const NEED_NO_SELF = "floor ceil round trunc clz32 imul sign sqrt sin cos tan atan atan2 asin acos exp log log2 log10 cbrt hypot fround abs min max pow fromCharCode fromCodePoint isInteger isSafeInteger isNaN isFinite is".split(" ");

function isCertain(name: string, given: Samples[]): boolean {
  if (name === "isArray") return true;
  const from = name === "hasOwn" ? 1 : 0;
  if (name === "hasOwnProperty" || name === "hasOwn") return given.length > from + 1 && given[from + 1].isConstant && !given[from].isFull && given[from].values.every(v => v instanceof JSObject && hasKnownNames(v));
  if (name === "random" || name === "now" || given.length < 2) return false;
  return given.every((each, i) => each.isConstant && (!(each.values[0] instanceof JSObject) || (i === 0 && NEED_NO_SELF.includes(name))));
}

export function awaited(samples: Samples): Samples {
  const value = (p: JSPromise): Samples => (p.state === State.Fulfilled && (traitsOf(p).contents().samples.isUnknown || !traitsOf(p).isImagined) ? traitsOf(p).contents().samples.or(one(p.value)) : contentsOf(p));
  return samples.values.reduce<Samples>((all, v) => all.or(v instanceof JSPromise ? value(v) : samples.only(other => other === v)), samples.isUnknown ? samples : NONE);
}

const lists = new Map<JSPromise, JSArray>();

function promise(name: string, given: Samples, made: JSPromise): void {
  if (name === "resolve") traitsOf(made).contents().add(awaited(given));
  if (name === "race" || name === "any") traitsOf(made).contents().add(awaited(contentsOfAll(given)));
  if (name !== "all") return;
  if (!lists.has(made)) lists.set(made, newArray([]));
  const list = traitsOf(lists.get(made));
  list.isImagined = list.contents().grows = true;
  list.contents().add(awaited(contentsOfAll(given)));
  traitsOf(made).contents().add(one(lists.get(made)));
}

function keepPlaces(from: JS, to: JSArray): void {
  const known = traitsOf(from).contents().byIndex;
  if (known !== null) for (const [i, pool] of [...known]) traitsOf(to).contents().addAt(i, pool.samples);
}

/** `found` is what it has returned, if it has been called. */
export function resultOfBuiltin(name: string, given: Samples[], found: JS): Samples {
  const self = given[0];
  const isList = self.values.some(v => v instanceof JSArray);
  const keeps = self.values.some(v => v instanceof JSObject && !(v instanceof JSArray) && !(v instanceof TypedArray));
  if (isList && (name === "push" || name === "unshift" || name === "fill")) for (const v of self.values) for (const each of given.slice(1, name === "fill" ? 2 : given.length)) traitsOf(v).contents().add(each);
  if (isList && (name === "push" || name === "unshift")) for (const v of self.values) traitsOf(v).contents().grows = true;
  if (isList && name === "fill" && given.length === 2) for (const v of self.values) traitsOf(v).hadHoles = false;
  if (isList && name === "shift") for (const v of self.values) traitsOf(v).contents().isQueue = true;
  if (isList && (name === "pop" || name === "shift" || name === "at")) return contentsOfAll(self);
  if (isList && (name === "find" || name === "findLast")) return contentsOfAll(self).or(NOTHING);
  if (keeps && name === "set" && given.length > 2) for (const v of self.values) traitsOf(v).contents().add(given[2]);
  if (keeps && name === "get" && found != null && found !== BLANK && given.every(each => each.isConstant) && !traitsOf(self.values[0]).isImagined) return asFound(one(found));
  if (keeps && name === "get" && given.length === 2) return contentsOfAll(self).or(NOTHING);
  if (name === "next" && found === BLANK) {
    const of = self.isUnknown ? 0 : traitsOf(self.values[0]).contents().number;
    if (!steps.has(of)) steps.set(of, resultObject(undefined, false));
    const made = steps.get(of)!;
    store(made, "value", self.values.reduce<Samples>((all, v) => all.or(v instanceof GeneratorObject ? returnedBy(v) : NOTHING), contentsOfAll(self)), false);
    store(made, "done", BOOLEANS, false);
    if (!self.values.some(v => v instanceof AsyncGenerator)) return one(made);
    if (!steps.has(-1 - of)) steps.set(-1 - of, newPromise());
    traitsOf(steps.get(-1 - of)).contents().add(one(made));
    return one(steps.get(-1 - of));
  }
  if (found instanceof JSPromise && self.has(realm.promiseConstructor) && given.length > 1) promise(name, given[1], found);
  if (name === "exec" || name === "match") return one(found).or(one(null));
  if (isList && (name === "pop" || name === "shift" || name === "splice")) for (const v of self.values) traitsOf(v).contents().length = -1;
  if (found instanceof JSArray && !self.has(found) && given.some(each => !each.isConstant || traitsOf(each.values[0]).isImagined)) traitsOf(found).contents().length = -1;
  if (found instanceof JSArray && given.some(each => !each.isExact)) traitsOf(found).contents().add(contentsOf(found).vague());
  if (isList && found instanceof JSArray && (name === "slice" || name === "concat" || name === "splice") && self.values.length > 8) traitsOf(found).contents().add(contentsOfAll(self));
  if (isList && found instanceof JSArray && name === "concat") for (const each of given.slice(1)) if (each.values.length > 8) traitsOf(found).contents().add(contentsOfAll(each.only(v => v instanceof JSArray)).or(each.only(v => !(v instanceof JSArray))));
  if (isList && found instanceof JSArray && name === "flat") traitsOf(found).contents().add(contentsOfAll(contentsOfAll(self).only(v => v instanceof JSArray)).or(contentsOfAll(self).only(v => !(v instanceof JSArray))));
  if (isList && name === "splice") for (const v of self.values) for (const each of given.slice(3)) traitsOf(v).contents().add(each);
  if (isList && self.values.length > 8 && ["push", "shift", "unshift", "splice", "reverse"].includes(name)) for (const v of self.values) traitsOf(v).contents().scatter();
  if (found instanceof ArrayIterator) traitsOf(found).contents().add(found.gives === Gives.Keys ? INTEGERS : contentsOfAll(self));
  if (found instanceof CollectionIterator) for (const v of self.values) if (v instanceof Collection) traitsOf(found).contents().add(found.gives === Gives.Keys || v instanceof JSSet ? keysOf(v) : contentsOf(v));
  if (found instanceof CollectionIterator) for (const v of self.values) if (v instanceof Collection) traitsOf(found).contents().keys.add(keysOf(v));
  if (keeps && (name === "set" || name === "add") && given.length > 1) for (const v of self.values) traitsOf(v).contents().keys.add(given[1]);
  if (found !== found && given.some(each => each.has(undefined))) return UNKNOWN;
  if (found === BLANK || found !== found) return resultFor(name, self);
  if (found instanceof JSArray && given.some(each => each.isUnknown || each.values.some(v => v instanceof JSArray && traitsOf(v).contents().isLost))) traitsOf(found).contents().isLost = true;
  if (isList && name === "concat" && found instanceof JSArray && self.values.length === 1) keepPlaces(self.values[0], found);
  if (isList && (name === "indexOf" || name === "includes") && given.length === 2 && given[1].isConstant && self.values.every(v => allIn(v)?.has(given[1].values[0]) === false)) return one(name === "includes" ? false : -1);
  if (typeof found === "string" && found.length > 200) return name === "stringify" ? one(found).vague() : TEXTS;
  if (isCertain(name, given)) return one(found);
  if (typeof found === "boolean") return BOOLEANS;
  if (typeof found !== "number") return typeof found === "string" ? one(found).or(TEXTS) : one(found);
  const loses = (v: JS): boolean => typeof v === "number" && (name === "min" ? v >= 2 ** 31 : v <= -(2 ** 31));
  if ((name === "min" || name === "max") && given.slice(1).some(each => !each.values.some(loses))) given = given.map(each => each.only(v => !loses(v)));
  if (name === "abs" || name === "min" || name === "max") return given.slice(1).reduce<Samples>((all, each) => all.or(each.only(v => typeof v === "number")), NONE).vague().withDoubt(Doubt.None);
  if (name === "pow") return one(found);
  return results.get(name) ?? one(found).vague();
}
