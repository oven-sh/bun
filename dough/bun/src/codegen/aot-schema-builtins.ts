"use on demand";
"use among threads";

const NAME_CLASS_WORDS: Lasting<string[]> = [
  "",
  "",
  "",
  "__proto__",
  "constructor",
  "hasOwnProperty isPrototypeOf propertyIsEnumerable toLocaleString toString valueOf __defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__",
  "length",
  "prototype",
  "call apply",
  "bind",
  "lastIndex",
  "then",
  "toJSON",
];

const NAME_CLASS_WORDS_AT_HAND: Inline<Lasting<string[]>, 13> = NAME_CLASS_WORDS.slice();

export const enum NameClass {
  Ordinary,
  Index,
  CanonicalNumericString,
  Proto,
  Constructor,
  ObjectPrototypeMember,
  Length,
  Prototype,
  CallOrApply,
  Bind,
  LastIndex,
  Then,
  ToJSON,
}

export const NAME_CLASS_COUNT: usize = 13;

export const NAME_CLASS_ALL: Lasting<NameClass[]> = [
  NameClass.Ordinary,
  NameClass.Index,
  NameClass.CanonicalNumericString,
  NameClass.Proto,
  NameClass.Constructor,
  NameClass.ObjectPrototypeMember,
  NameClass.Length,
  NameClass.Prototype,
  NameClass.CallOrApply,
  NameClass.Bind,
  NameClass.LastIndex,
  NameClass.Then,
  NameClass.ToJSON,
];

export function nameClassWords(self: NameClass): string {
  return NAME_CLASS_WORDS_AT_HAND[self];
}

export const enum WellKnownSymbol {
  AsyncDispose,
  AsyncIterator,
  Dispose,
  HasInstance,
  IsConcatSpreadable,
  Iterator,
  Match,
  MatchAll,
  Replace,
  Search,
  Species,
  Split,
  ToPrimitive,
  ToStringTag,
  Unscopables,
}
