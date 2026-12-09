"use dough";
// Built-in functions that plaits do in place.
import { atom } from "dough";
import { finalFor, isGivenUp, JSObject, NativeFunction, partOfAccessor, realm, Realm, Shape, shapeAtStage } from "../index.ts";
import type { JS } from "../index.ts";
import { Seen } from "./notes.ts";

export const enum Does {
  Something,
  Abs,
  Floor,
  Ceil,
  Trunc,
  Sqrt,
  Fround,
  Min,
  Max,
  Imul,
  Clz32,
  Pow,
  Atan2,
  Hypot,
  Random,
  /** In the order of `One` */
  Sin,
  CharCodeAt = Sin + 19,
  CharAt,
  CodePointAt,
  FromCharCode,
  Push,
  Pop,
  Shift,
  Array,
  Call,
  Apply,
  Bind,
  Construct,
  IsArray,
  /** `gives` is the `Sort`. */
  IsOfSort,
  Keys,
  Names,
  Symbols,
  Values,
  Entries,
  OwnKeys,
  FromEntries,
  Fill,
  FillTyped,
  SetTyped,
  CopyWithin,
  TypedOf,
  TypedAt,
  Join,
  TextOfNumber,
  ArrayOf,
  Order,
  HasOwnProperty,
  Create,
  Next,
  Is,
  Test,
  Step,
  Boolean,
  Replace,
  Exec,
  Match,
  Tag,
  Define,
  FromCodePoint,
  String,
  Object,
  GetContext,
  SetContext,
  Get,
  Has,
  HasOwn,
  ProtoOf,
  ProtoOfAny,
  ProtoOfThis,
  IsBuffer,
  Search,
  WeakLookUp,
  WeakMapHas,
  WeakSetHas,
  Resolve,
  AtomicLoad,
  AtomicStore,
  AtomicAdd,
  AtomicSub,
  AtomicExchange,
  Time,
  BytesInView,
  OffsetOfView,
  /** In the order of `OF_DATE`, then the same in UTC */
  PartOfDate,
  /** And the `Elem`, and what of `Among` applies */
  AmongBytes = PartOfDate + 16,
  /** It runs no script, and changes nothing that plaits keep track of. */
  Little = AmongBytes + 96,
  /** It makes an iterator. */
  Walks,
  ChangesWeak,
  /** Each of maps, then of sets */
  MapHas,
  MapPut = MapHas + 2,
  MapTake = MapPut + 2,
  MapSize = MapTake + 2,
  LookUp = MapSize + 2,
  IsOwnNaN,
  IsOwnFinite,
  IsInteger,
  IsSafeInteger,
  /** Unless it is given an object. */
  LittleWithText,
  /** In the order of `IN_TEXT` and of the cases */
  Slice,
  IndexInText = Slice + 3,
  EndsWith = IndexInText + 4,
  LowerCase,
  TrimEnd = LowerCase + 4,
  IsNaN,
  IsFinite,
  ParseInt,
  ParseFloat,
  Number,
  /** On an ordinary array, if what says where is no object. */
  ReadsArray,
  At,
  SearchesArray,
  ChangesArray,
  Splice,
  /** It makes a time of numbers, and may give it to a date. */
  MakesTime,
  /** `gives` is its place among the `foreigners`. */
  Foreign,
}

/** Where empty arrays are made */
/** The shapes that an object has on its way to the last */
export class Fitting {
  readonly steps: Gc<Shape[]> = [];
  readonly count: u16;
  /** 0 unless the steps lead there */
  readonly final: u16;

  constructor(last: Shape, born: u16) {
    for (let at: Shape | null = last; at !== null; at = at.parent) this.steps.unshift(at);
    const final = last.stage !== 0 && this.steps[0].stage !== 0 ? finalFor(this.steps[0], born) : 0;
    let on = shapeAtStage(final);
    while (on !== null && on.count > last.count) on = on.parent;
    this.count = last.count & 0xffff;
    this.final = on === last && !isGivenUp(final) ? final : 0;
  }
}

export class Nest {
  /** How often in a row nothing has been in it. It may have been taken out again. */
  idle: u8 = 0;
  /** For how many elements they get room */
  room: u32 = 0;
  least: u8 = 0;
  /** After how many more it is time to see what has become of one */
  due: i32 = 0;
  looks: u8 = 0;
  place: i32 = -1;

  constructor(readonly shape: Shape) {}
}

export const enum Passed {
  Otherwise,
  Int,
  Real,
  Nothing,
  /** All of a whole number, or the lowest word of a big one */
  Whole,
  /** The address of the elements, if it is a typed array */
  Place,
  WholeOrPlace,
}

/** A function of a library. It finds its arguments in `foreignWords`, and leaves its result in the first of them. */
export abstract class Foreigner {
  constructor(
    /** By argument */
    readonly places: Gc<u8[]>,
    readonly takes: Gc<Passed[]>,
    readonly gives: Passed,
  ) {}

  /** False if that takes more than a look at the value. */
  abstract put(i: u16, v: JS): boolean;
  abstract enter(): void;
  abstract result(): JS;
}

export abstract class Direct extends Foreigner {
  constructor(
    places: Gc<u8[]>,
    takes: Gc<Passed[]>,
    gives: Passed,
    /** It takes four words at most, and no floats. */
    readonly isBrief: boolean,
    /** Of the result, if it is an integer that has 32 at most. Below zero with a sign, and 1 for a truth value */
    readonly bits: i8,
  ) {
    super(places, takes, gives);
  }

  /** It can be called, and no foreign code has a way back to scripts. */
  isLeaf = false;

  /** With the first two words */
  abstract enterWith(a: u64, b: u64): u64;
  abstract resultOf(word: u64): JS;
  abstract enterLeaf(): void;
  abstract enterLeafWith(a: u64, b: u64): u64;

  /** It takes one double or two, and gives one. */
  isOfReals = false;

  abstract enterLeafWithReals(a: u64, b: u64): u64;
}

/** It reads what is at an address, which is the sum of its arguments. */
export abstract class Reading extends Foreigner {
  constructor(
    /** As in `Direct`, and 0 for what takes a float */
    readonly bits: i8,
  ) {
    super([], [], Passed.Otherwise);
  }

  abstract wordAt(address: u64): u64;
  abstract realAt(address: u64): number;

  put(i: u16, v: JS): boolean {
    return false;
  }

  enter(): void {}

  result(): JS {
    return undefined;
  }
}

export const foreignWords = new BigUint64Array(46);
export const foreigners: Foreigner[] = [];

let hasWayBack = false;

export function openWayBack(): void {
  if (hasWayBack) return;
  hasWayBack = true;
  for (const it of foreigners) if (it instanceof Direct) it.isLeaf = false;
}

/** It looks at what it is given, and calls nothing but what converts that. */
export function isBrief(does: Does): boolean {
  if (does === Does.Boolean || does === Does.String || does === Does.IsArray || does === Does.Is || (does >= Does.IsNaN && does <= Does.Number)) return true;
  return (does >= Does.Abs && does < Does.CharCodeAt) || (does >= Does.MapHas && does <= Does.IsSafeInteger);
}

export function markForeign(f: NativeFunction, it: Foreigner): void {
  if (foreigners.length === 4096) return;
  if (hasWayBack && it instanceof Direct) it.isLeaf = false;
  f.does = Does.Foreign;
  f.gives = (foreigners.push(it) - 1) & 4095;
}

export const enum Among {
  Writes = 16,
  Big = 32,
  /** The receiver is a `DataView`, and the last argument says whether it is `Big`. */
  View = 64,
}

function markAmongBytes(holder: JSObject, name: string, how: int): void {
  (holder.getProp(atom(name)) as NativeFunction).does = (Does.AmongBytes + how) & 255;
}

/** In the order of `Elem` */
const IN_VIEWS = "Int8 Uint8 - Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64".split(" ");
const IN_BUFFERS = "Int8 UInt8 - Int16 UInt16 Int32 UInt32 - Float Double BigInt64 BigUInt64".split(" ");

export function markBuffers(proto: JSObject): void {
  for (const [kind, name] of IN_BUFFERS.entries()) {
    for (const order of name === "-" ? [] : kind < 2 ? [""] : ["LE", "BE"]) {
      markAmongBytes(proto, "read" + name + order, kind + (order === "BE" ? Among.Big : 0));
      markAmongBytes(proto, "write" + name + order, kind + (order === "BE" ? Among.Big : 0) + Among.Writes);
    }
  }
}

export function markBufferTest(c: JSObject): void {
  realm.bufferConstructor = c;
  (c.getProp("isBuffer") as NativeFunction).does = Does.IsBuffer;
}

export function markSort(test: NativeFunction, sort: u16): NativeFunction {
  test.does = Does.IsOfSort;
  test.gives = sort;
  return test;
}

export function markLittle(test: NativeFunction): NativeFunction {
  test.does = Does.Little;
  return test;
}

export function markContext(holder: JSObject): void {
  (holder.getProp("asyncContext") as NativeFunction).does = Does.GetContext;
  (holder.getProp("setAsyncContext") as NativeFunction).does = Does.SetContext;
}

const OF_MATH = "abs floor ceil trunc sqrt fround min max imul clz32 pow atan2 hypot random sin cos tan asin acos atan exp log log2 log10 expm1 log1p cbrt sinh cosh tanh f16round round sign".split(" ");

const OF_TEXT = "at concat padEnd padStart repeat toWellFormed isWellFormed split replaceAll normalize".split(" ");
const CODERS = "decodeURI decodeURIComponent encodeURI encodeURIComponent escape unescape".split(" ");

const IN_TEXT = "slice substring substr indexOf includes startsWith lastIndexOf endsWith toLowerCase toUpperCase trim trimStart trimEnd".split(" ");

const OF_DATE = "FullYear Month Date Hours Minutes Seconds Milliseconds Day".split(" ");

const GIVE_TEXT = "concat padEnd padStart repeat slice substr substring toLowerCase toUpperCase trim trimEnd trimStart replace replaceAll toString normalize".split(" ");
const GIVE_ARRAYS = "concat filter flat flatMap map slice splice toSorted".split(" ");

/** Before a script has run. */
export function markNatives(realm: Realm): void {
  const mark = (holder: JSObject, name: string, does: u8): void => void ((holder.getProp(atom(name)) as NativeFunction).does = does);
  const gives = (holder: JSObject, names: string[], kinds: u16): void => {
    for (const name of names) (holder.getProp(atom(name)) as NativeFunction).gives = kinds;
  };
  gives(realm.stringProto, GIVE_TEXT, Seen.Text);
  gives(realm.stringProto, ["indexOf", "lastIndexOf"], Seen.Int);
  gives(realm.stringProto, ["split"], Seen.Array);
  gives(realm.stringProto, ["match"], Seen.Array | Seen.Null);
  gives(realm.regexp.shape.proto!, ["exec"], Seen.Array | Seen.Null);
  gives(realm.global, ["String", ...CODERS], Seen.Text);
  gives(realm.numberProto, ["toFixed", "toString"], Seen.Text);
  gives(realm.arrayProto, ["join"], Seen.Text);
  gives(realm.arrayProto, ["indexOf", "lastIndexOf", "unshift"], Seen.Int);
  gives(realm.arrayProto, GIVE_ARRAYS, Seen.Array);
  gives(realm.objectConstructor, ["entries", "keys", "values"], Seen.Array);
  gives(realm.typedShapes[0].proto!.shape.proto!, ["subarray", "slice", "map", "filter", "fill", "toSorted", "toReversed"], Seen.Typed);
  const math = realm.global.getProp("Math") as JSObject;
  for (const [i, name] of OF_MATH.entries()) mark(math, name, (Does.Abs + i) & 255);
  mark(realm.stringProto, "charCodeAt", Does.CharCodeAt);
  mark(realm.stringProto, "charAt", Does.CharAt);
  mark(realm.stringProto, "codePointAt", Does.CodePointAt);
  mark(realm.global.getProp("String") as JSObject, "fromCharCode", Does.FromCharCode);
  mark(realm.arrayProto, "push", Does.Push);
  mark(realm.arrayProto, "pop", Does.Pop);
  mark(realm.arrayProto, "shift", Does.Shift);
  mark(realm.arrayProto, "at", Does.At);
  mark(realm.arrayProto, "fill", Does.Fill);
  for (const [i, name] of ["fill", "set", "copyWithin"].entries()) mark(realm.typedShapes[0].proto!.shape.proto!, name, (Does.FillTyped + i) & 255);
  mark(realm.typedConstructors[0].shape.proto!, "of", Does.TypedOf);
  mark(realm.arrayProto, "join", Does.Join);
  mark(realm.arrayProto, "slice", Does.ReadsArray);
  for (const name of ["includes", "indexOf", "lastIndexOf"]) mark(realm.arrayProto, name, Does.SearchesArray);
  for (const name of ["reverse", "unshift"]) mark(realm.arrayProto, name, Does.ChangesArray);
  mark(realm.arrayProto, "splice", Does.Splice);
  mark(realm.global, "Array", Does.Array);
  mark(realm.functionProto, "call", Does.Call);
  mark(realm.functionProto, "apply", Does.Apply);
  mark(realm.functionProto, "bind", Does.Bind);
  mark(realm.arrayConstructor, "isArray", Does.IsArray);
  mark(realm.arrayConstructor, "of", Does.ArrayOf);
  mark(realm.objectProto, "hasOwnProperty", Does.HasOwnProperty);
  mark(realm.objectConstructor, "create", Does.Create);
  mark(realm.objectConstructor, "keys", Does.Keys);
  mark(realm.objectConstructor, "values", Does.Values);
  mark(realm.objectConstructor, "entries", Does.Entries);
  mark(realm.objectConstructor, "fromEntries", Does.FromEntries);
  mark(realm.objectConstructor, "getOwnPropertyNames", Does.Names);
  mark(realm.objectConstructor, "getOwnPropertySymbols", Does.Symbols);
  mark(realm.numberProto, "toString", Does.TextOfNumber);
  mark(realm.generatorProto, "next", Does.Next);
  for (const holder of [realm.arrayProto, realm.mapShape.proto!, realm.setShape.proto!]) for (const name of ["entries", "keys", "values"]) mark(holder, name, Does.Walks);
  mark(realm.arrayIteratorProto, "next", Does.Step);
  mark(realm.objectConstructor, "is", Does.Is);
  const views = realm.typedShapes[0].proto!.shape.proto!;
  for (const name of ["entries", "keys", "values"]) mark(views, name, Does.Walks);
  mark(views, "at", Does.TypedAt);
  for (const [i, name] of ["byteLength", "byteOffset"].entries()) (partOfAccessor(views.slot(views.shape.find(atom(name))), false) as NativeFunction).does = (Does.BytesInView + i) & 255;
  mark(realm.regexp.shape.proto!, "test", Does.Test);
  mark(realm.regexp.shape.proto!, "exec", Does.Exec);
  mark(realm.global, "Boolean", Does.Boolean);
  mark(realm.stringProto, "replace", Does.Replace);
  mark(realm.stringProto, "match", Does.Match);
  mark(realm.stringProto, "search", Does.Search);
  mark(realm.objectProto, "toString", Does.Tag);
  mark(realm.objectConstructor, "defineProperty", Does.Define);
  mark(realm.global.getProp("String") as JSObject, "fromCodePoint", Does.FromCodePoint);
  mark(realm.global, "String", Does.String);
  mark(realm.global, "Object", Does.Object);
  mark(realm.stringProto, "localeCompare", Does.Order);
  mark(realm.mapShape.proto!, "get", Does.LookUp);
  for (const [i, holder] of [realm.mapShape.proto!, realm.setShape.proto!].entries()) {
    mark(holder, "has", (Does.MapHas + i) & 255);
    mark(holder, i === 0 ? "set" : "add", (Does.MapPut + i) & 255);
    mark(holder, "delete", (Does.MapTake + i) & 255);
    (partOfAccessor(holder.slot(holder.shape.find("size")), false) as NativeFunction).does = (Does.MapSize + i) & 255;
  }
  const [atomics, dates] = [realm.global.getProp("Atomics") as JSObject, realm.intrinsic("Date.prototype")];
  for (const [i, name] of ["load", "store", "add", "sub", "exchange"].entries()) mark(atomics, name, (Does.AtomicLoad + i) & 255);
  const [reflect, weakMaps, weakSets] = [realm.intrinsic("Reflect"), realm.intrinsic("WeakMap.prototype"), realm.intrinsic("WeakSet.prototype")];
  mark(reflect, "get", Does.Get);
  mark(reflect, "has", Does.Has);
  mark(reflect, "ownKeys", Does.OwnKeys);
  mark(reflect, "construct", Does.Construct);
  mark(realm.objectConstructor, "hasOwn", Does.HasOwn);
  mark(reflect, "getPrototypeOf", Does.ProtoOf);
  mark(realm.objectConstructor, "getPrototypeOf", Does.ProtoOfAny);
  (partOfAccessor(realm.objectProto.slot(realm.objectProto.shape.find("__proto__")), false) as NativeFunction).does = Does.ProtoOfThis;
  mark(weakMaps, "get", Does.WeakLookUp);
  mark(weakMaps, "has", Does.WeakMapHas);
  mark(weakSets, "has", Does.WeakSetHas);
  for (const name of ["set", "delete"]) mark(weakMaps, name, Does.ChangesWeak);
  for (const name of ["add", "delete"]) mark(weakSets, name, Does.ChangesWeak);
  mark(realm.promiseConstructor, "resolve", Does.Resolve);
  for (const name of ["getTime", "valueOf"]) mark(dates, name, Does.Time);
  for (const [i, name] of [...OF_DATE, ...OF_DATE.map(it => "UTC" + it)].entries()) mark(dates, "get" + name, (Does.PartOfDate + i) & 255);
  for (const [kind, name] of IN_VIEWS.entries()) {
    if (name === "-") continue;
    markAmongBytes(realm.intrinsic("DataView.prototype"), "get" + name, kind + Among.View);
    markAmongBytes(realm.intrinsic("DataView.prototype"), "set" + name, kind + Among.View + Among.Writes);
  }
  for (const name of ["toISOString", "getTimezoneOffset"]) mark(dates, name, Does.Little);
  mark(realm.global.getProp("Date") as JSObject, "now", Does.Little);
  mark(realm.global.getProp("Date") as JSObject, "UTC", Does.MakesTime);
  for (const name of [...OF_DATE, ...OF_DATE.map(it => "UTC" + it)]) if (!name.endsWith("Day")) mark(dates, "set" + name, Does.MakesTime);
  mark(dates, "setTime", Does.MakesTime);
  for (const name of OF_TEXT) mark(realm.stringProto, name, Does.LittleWithText);
  for (const name of CODERS) mark(realm.global, name, Does.LittleWithText);
  for (const name of ["toFixed", "toPrecision", "toExponential"]) mark(realm.numberProto, name, Does.LittleWithText);
  for (const [i, name] of IN_TEXT.entries()) mark(realm.stringProto, name, (Does.Slice + i) & 255);
  for (const [i, name] of ["isNaN", "isFinite", "parseInt", "parseFloat", "Number"].entries()) mark(realm.global, name, (Does.IsNaN + i) & 255);
  for (const [i, name] of ["isNaN", "isFinite", "isInteger", "isSafeInteger"].entries()) mark(realm.global.getProp("Number") as JSObject, name, (Does.IsOwnNaN + i) & 255);
}
