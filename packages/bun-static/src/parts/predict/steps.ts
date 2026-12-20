// The language in which summarize.ts tells solve.ts what a function does with values.

/**
 * A "thing" stands for values, such as all objects that one literal makes. These are the types of things.
 * Up to Global there is one thing of each, which has the number of its type.
 */
export const enum Type {
  None,
  Nullish,
  Boolean,
  Number,
  String,
  BigInt,
  /** What comes from code that is not followed. */
  Unknown,
  /** Parsed JSON, or a part of it. */
  Data,
  /** Marks a set that had no room for some things, and all that is derived from it. */
  Many,
  /** Marks a set that was filled by how it is used, and all that is derived from it. */
  Guessed,
  View,
  Buffer,
  DataView,
  RegExp,
  Date,
  Error,
  Global,
  /** A string that is known, and may become a key. */
  Text,
  /** Any key of a certain thing. */
  KeyOf,
  Symbol,
  Literal,
  Instance,
  Prototype,
  /** The variables of a scope that has too many for cells. */
  Scope,
  /** Any other plain object. */
  Object,
  Array,
  /** An array whose first elements are told apart. */
  Tuple,
  /** The same for the arguments of a call. */
  Arguments,
  Map,
  Set,
  WeakMap,
  WeakSet,
  Iterator,
  Promise,
  Function,
  Bound,
  /** A built-in function. */
  Builtin,
  /** A built-in object, such as Math or a prototype. */
  Holder,
}

export const KINDS = {
  nullish: 1,
  boolean: 2,
  number: 4,
  string: 8,
  record: 16,
  array: 32,
  view: 64,
  function: 128,
  other: 256,
};
export const ALL_KINDS = 511;
/** By type. It is 0 for those that say nothing about a value. */
export const KIND_OF = new Uint16Array(Type.Holder + 1).fill(KINDS.record);
for (const [kind, ...types] of [
  [0, Type.None, Type.Unknown, Type.Data, Type.Many, Type.Guessed],
  [KINDS.nullish, Type.Nullish],
  [KINDS.boolean, Type.Boolean],
  [KINDS.number, Type.Number],
  [KINDS.string, Type.String, Type.Text, Type.KeyOf],
  [KINDS.array, Type.Array, Type.Tuple, Type.Arguments],
  [KINDS.view, Type.View, Type.Buffer],
  [KINDS.function, Type.Function, Type.Bound, Type.Builtin],
  [KINDS.other, Type.BigInt, Type.Symbol, Type.DataView],
])
  for (const type of types) KIND_OF[type] = kind;

/** A key is the hash of a name, or one of these. Two names with one hash only make a prediction worse. */
export const enum Key {
  /** The first indices are their own keys. */
  Indices = 8,
  /** What is under any other index or under an unknown key, in a collection, or in a promise. */
  Element = Indices,
  MapKey,
  Prototype,
  /** The things that inherit from it. */
  Heirs,
  /** Those from here on can only be read. These are the values of all properties. */
  Values,
  Names,
  /** What "for of" gets. */
  Each,
  Awaited,
  /** The elements of an array, and any other value itself. */
  Flat,
  /** Symbols are counted from here. */
  Named = 32,
  /** From here on are those of the listeners for each event. */
  Listeners = 1 << 30,
}
export function hashOfName(name: string) {
  let hash = name.length;
  for (let at = 0; at < name.length; at++) {
    hash = Math.imul(hash ^ name.charCodeAt(at), 0x5bd1e995);
    hash ^= hash >>> 15;
  }
  return hash | (1 << 31);
}
export const keyOfIndex = (index: number) => (index >= 0 && index < Key.Indices ? index | 0 : Key.Element);
export function keyOf(name: string) {
  const first = name.charCodeAt(0);
  return first >= 48 && first <= 57 && /^\d+$/.test(name) ? keyOfIndex(+name) : hashOfName(name);
}
/** The global object has what is provided as "a.b" under this key. */
export const keyOfMember = (holder: number, key: number) => (Math.imul(holder, 0x5bd1e995) ^ key) | (1 << 31);
export const keyOfPath = (path: string) => path.split(".").map(keyOf).reduce(keyOfMember);
export const isNamed = (key: number) => key < 0 || (key >= Key.Named && key < Key.Listeners);
export const keyOfEvent = (name: string) => (hashOfName(name) & (Key.Listeners - 1)) | Key.Listeners;

/** An operand is a local of the function, or the negated number of a thing up to Type.Global. The parameters follow these. */
export const enum Local {
  /** Never has a value. */
  Nothing,
  Result,
  This,
  Self,
  Target,
  /** The arrays of "arguments" and of a rest parameter. */
  Arguments,
  Rest,
  Parameters,
}

/** A summary starts with these words, and its steps follow. */
export const enum Header {
  Length,
  Id,
  Flags,
  Locals,
  Parameters,
  UsesThis,
  ReturnsThis,
  HasArguments,
  /** The position of the rest parameter, unless that is the first. */
  RestFrom,
  /** It gives properties to "this", or has another constructor do so. */
  Initializes,
  /** See Generic. */
  Generic,
  Steps,
}
/** How much is lost if the callers of a function are not told apart. */
export const enum Generic {
  No,
  /** It returns, calls or captures what it is given. */
  Passes,
  /** It gives properties or a prototype to what it is given. */
  Defines,
}

/** The first word of a step has one of these in its low byte, and the number of words above. Its operands are listed here. */
export const enum Step {
  /** to, key */
  Text,
  /** to, id: a function of which there is only one. */
  Function,
  /** to, id, ...captures */
  Closure,
  /** to, hash: the local is that global variable. */
  Variable,
  /** to, position: the local is that of the enclosing function. */
  Capture,
  /** to, cell or scope, offset: the local is that variable. */
  Cell,
  /** to, type, index of the instruction, weight, hash of its keys */
  New,
  /** to, constructor */
  Instance,
  /** to, from */
  Flow,
  /** to, from, kinds */
  Filter,
  /** to, from, key, key of the text that is under it */
  Tagged,
  /** to, from, constructor */
  InstanceOf,
  /** to, left, right */
  Add,
  /** to, object, key */
  Get,
  /** to, object, operand with the key */
  GetComputed,
  /** object, key, value, odds, Store */
  Set,
  /** object, operand with the key, value, odds, Store */
  SetComputed,
  /** object, source */
  Copy,
  /** to, Call, weight, callee, receiver or new.target, ...arguments */
  Call,
}
export const enum Store {
  Assign,
  /** An assignment of what may have been read from another object under the same key. */
  Transfer,
  /** A method of a class, which is not enumerable. */
  Method,
  Getter,
  Setter,
}
export const enum Call {
  Plain = 0,
  New = 1,
  /** The only argument is an array of them. */
  Spread = 2,
  /** The callee was read from the receiver. The key is then the last word of the step. */
  Method = 4,
  Super = 8,
}
/** Odds and weights are stored as multiples of its inverse. */
export const CERTAIN = 256;
